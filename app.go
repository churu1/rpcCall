package main

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jhump/protoreflect/desc"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"rpccall/internal/ai"
	grpclib "rpccall/internal/grpc"
	"rpccall/internal/history"
	"rpccall/internal/logger"
	"rpccall/internal/models"
	"rpccall/internal/report"
)

type App struct {
	callsMu         sync.Mutex
	calls           map[string]context.CancelFunc
	protoMu         sync.Mutex
	protoVersions   map[string]string
	storeError      string
	ctx             context.Context
	caller          *grpclib.Caller
	decoder         *grpclib.Decoder
	parser          *grpclib.ProtoParser
	reflection      *grpclib.ReflectionClient
	mockServer      *grpclib.MockServer
	history         *history.Store
	aiClient        *ai.Client
	benchmarkCancel context.CancelFunc
	benchmarkMu     sync.Mutex
	lastBenchResult *models.BenchmarkResult
}

type WorkspaceExport struct {
	Version          string                     `json:"version"`
	ExportedAt       string                     `json:"exportedAt"`
	Addresses        []history.SavedAddress     `json:"addresses"`
	Environments     []history.Environment      `json:"environments"`
	Collections      []CollectionExport         `json:"collections"`
	MetadataProfiles []history.MetadataProfile  `json:"metadataProfiles"`
	ProtoProjects    []history.ProtoProject     `json:"protoProjects"`
	ProtoSources     []history.SavedProtoSource `json:"protoSources"`
}

type CollectionExport struct {
	Name     string                 `json:"name"`
	Requests []history.SavedRequest `json:"requests"`
}

func NewApp() *App {
	parser := grpclib.NewProtoParser()
	reflection := grpclib.NewReflectionClient()
	caller := grpclib.NewCaller()
	caller.SetParser(parser)
	caller.SetReflection(reflection)
	mockServer := grpclib.NewMockServer()
	mockServer.SetParser(parser)

	var storeError string
	historyStore, err := history.NewStore()
	if err != nil {
		logger.Error("failed to init history store: %v", err)
		historyStore = nil
		storeError = err.Error()
	}

	aiClient, err := ai.NewClient()
	if err != nil {
		logger.Error("failed to init ai client: %v", err)
	}

	return &App{
		caller:     caller,
		decoder:    grpclib.NewDecoder(parser, reflection),
		parser:     parser,
		reflection: reflection,
		mockServer: mockServer,
		history:    historyStore,
		storeError: storeError,
		aiClient:   aiClient,
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

func (a *App) shutdown(ctx context.Context) {
	a.callsMu.Lock()
	for _, cancel := range a.calls {
		cancel()
	}
	a.callsMu.Unlock()
	_ = a.StopBenchmark()
	a.mockServer.Stop()
	if a.history != nil {
		a.history.Close()
	}
}

func (a *App) StartMockServer(port int, rules []grpclib.MockRule) error {
	a.mockServer.SetRules(rules)
	return a.mockServer.Start(port)
}

func (a *App) StopMockServer() {
	a.mockServer.Stop()
}

func (a *App) IsMockServerRunning() bool {
	return a.mockServer.IsRunning()
}

func (a *App) GetMockServerPort() int {
	return a.mockServer.GetPort()
}

func (a *App) OpenProtoFileDialog(projectID string) ([]models.ProtoFile, error) {
	logger.Info("OpenProtoFileDialog called")
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return nil, fmt.Errorf("projectId is required")
	}
	selection, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Select .proto files",
		Filters: []runtime.FileFilter{
			{DisplayName: "Proto Files (*.proto)", Pattern: "*.proto"},
		},
	})
	if err != nil {
		logger.Error("file dialog error: %v", err)
		return nil, fmt.Errorf("file dialog error: %w", err)
	}
	if selection == "" {
		logger.Info("file dialog cancelled")
		return nil, nil
	}
	logger.Info("selected proto file: %s", selection)
	dir := filepath.Dir(selection)
	importPaths := []string{dir}
	result, err := a.ParseProtoFiles(projectID, []string{selection}, importPaths)
	if err != nil {
		logger.Error("ParseProtoFiles failed: %v", err)
	} else {
		logger.Info("ParseProtoFiles success: %d files parsed", len(result))
		if a.history != nil {
			if _, err := a.history.SaveProtoSource(projectID, "file", selection, importPaths); err != nil {
				return nil, err
			}
			a.rememberSources(projectID)
		}
	}
	return result, err
}

func (a *App) OpenProtoDirDialog(projectID string) ([]models.ProtoFile, error) {
	logger.Info("OpenProtoDirDialog called")
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return nil, fmt.Errorf("projectId is required")
	}
	dir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Select directory containing .proto files",
	})
	if err != nil {
		logger.Error("directory dialog error: %v", err)
		return nil, fmt.Errorf("directory dialog error: %w", err)
	}
	if dir == "" {
		logger.Info("directory dialog cancelled")
		return nil, nil
	}
	logger.Info("selected proto dir: %s", dir)
	result, err := a.parser.ParseDirectoryWithProject(projectID, dir)
	if err != nil {
		logger.Error("ParseDirectory failed: %v", err)
	} else if a.history != nil {
		if _, err := a.history.SaveProtoSource(projectID, "directory", dir, nil); err != nil {
			return nil, err
		}
		a.rememberSources(projectID)
	}
	return result, err
}

func (a *App) ParseProtoFiles(projectID string, filePaths []string, importPaths []string) ([]models.ProtoFile, error) {
	return a.parser.ParseFilesWithProject(projectID, filePaths, importPaths)
}

func (a *App) ListServicesViaReflection(projectID, address string) ([]models.ServiceDefinition, error) {
	logger.Info("ListServicesViaReflection: %s", address)
	result, err := a.reflection.ListServices(projectID, address)
	if err != nil {
		logger.Error("reflection failed for %s: %v", address, err)
	} else {
		logger.Info("reflection success: %d services found", len(result))
	}
	return result, err
}

func (a *App) GetMethodTemplate(projectID, serviceName, methodName string) string {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return "{\n  \n}"
	}
	for _, fds := range a.parser.GetAllFileDescriptorsByProject(projectID) {
		for _, svc := range fds.GetServices() {
			if svc.GetFullyQualifiedName() == serviceName || svc.GetName() == serviceName {
				for _, md := range svc.GetMethods() {
					if md.GetName() == methodName {
						return grpclib.GenerateDefaultJSON(md.GetInputType())
					}
				}
			}
		}
	}
	if a.reflection != nil {
		if svcDesc := a.reflection.GetServiceDescriptor(projectID, serviceName); svcDesc != nil {
			for _, md := range svcDesc.GetMethods() {
				if md.GetName() == methodName {
					return grpclib.GenerateDefaultJSON(md.GetInputType())
				}
			}
		}
		for _, svcDesc := range a.reflection.GetAllServiceDescriptors(projectID) {
			if svcDesc.GetName() != serviceName && svcDesc.GetFullyQualifiedName() != serviceName {
				continue
			}
			for _, md := range svcDesc.GetMethods() {
				if md.GetName() == methodName {
					return grpclib.GenerateDefaultJSON(md.GetInputType())
				}
			}
		}
	}
	return "{\n  \n}"
}

func (a *App) SelectCertFile() (string, error) {
	selection, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Select certificate/key file",
		Filters: []runtime.FileFilter{
			{DisplayName: "PEM Files (*.pem, *.crt, *.key)", Pattern: "*.pem;*.crt;*.key;*.cert"},
			{DisplayName: "All Files", Pattern: "*"},
		},
	})
	if err != nil {
		return "", err
	}
	return selection, nil
}

func (a *App) SelectDecodeFile() (string, error) {
	selection, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Select payload file",
		Filters: []runtime.FileFilter{
			{DisplayName: "All Files", Pattern: "*"},
		},
	})
	if err != nil {
		return "", err
	}
	return selection, nil
}

// normalizeAddress removes whitespace characters from the address to avoid
// connection failures caused by accidentally pasted spaces (e.g. leading
// space in " localhost:50051"). Spaces inside a valid host:port are never
// legitimate, so trimming them is safe and helps debugging.
func normalizeAddress(address string) string {
	return strings.Join(strings.Fields(address), "")
}

func (a *App) ValidateRequestBody(req models.GrpcRequest) []models.RequestValidationError {
	return a.caller.ValidateRequestJSON(req)
}

func (a *App) InvokeChain(requestID string, steps []models.ChainStep) (*models.ChainResult, error) {
	if len(steps) == 0 {
		return nil, fmt.Errorf("no steps provided")
	}

	ctx, done, err := a.beginCall(requestID)
	if err != nil {
		return nil, err
	}
	defer done()
	env, err := a.GetActiveEnvironment()
	if err != nil {
		return nil, err
	}
	result := &models.ChainResult{}
	var prevResponse interface{}

	re := regexp.MustCompile(`\{\{prev\.([^}]+)\}\}`)

	for i, step := range steps {
		req := models.GrpcRequest{
			ProjectID:   step.ProjectID,
			TLSAddress:  step.TLSAddress,
			TimeoutSec:  step.TimeoutSec,
			MethodType:  models.MethodTypeUnary,
			Address:     step.Address,
			ServiceName: step.ServiceName,
			MethodName:  step.MethodName,
			Body:        step.Body,
			Metadata:    step.Metadata,
			UseTLS:      step.UseTLS,
			CertPath:    step.CertPath,
			KeyPath:     step.KeyPath,
			CaPath:      step.CaPath,
		}

		req, err = a.prepareRequest(req, env)
		if err != nil {
			return nil, fmt.Errorf("step %d: %w", i+1, err)
		}
		if i > 0 && prevResponse != nil {
			req.Body = re.ReplaceAllStringFunc(req.Body, func(match string) string {
				groups := re.FindStringSubmatch(match)
				if len(groups) < 2 {
					return match
				}
				fieldPath := groups[1]
				if val, ok := grpclib.ResolvePrevVar(prevResponse, fieldPath); ok {
					return val
				}
				return match
			})
		}

		resp, err := a.caller.InvokeUnaryContext(ctx, req)
		stepResult := models.ChainStepResult{Index: i}

		if err != nil {
			stepResult.Error = err.Error()
			stepResult.StatusCode = "ERROR"
			result.Steps = append(result.Steps, stepResult)
			runtime.EventsEmit(a.ctx, "chain:step:"+requestID, stepResult)
			return result, nil
		}

		if resp != nil {
			stepResult.StatusCode = resp.StatusCode
			stepResult.Body = resp.Body
			stepResult.ElapsedMs = resp.ElapsedMs
			if resp.Error != "" {
				stepResult.Error = resp.Error
			}
		}

		result.Steps = append(result.Steps, stepResult)
		runtime.EventsEmit(a.ctx, "chain:step:"+requestID, stepResult)

		// Parse response for next step
		prevResponse = nil
		if resp != nil && resp.Body != "" {
			var parsed interface{}
			if json.Unmarshal([]byte(resp.Body), &parsed) == nil {
				prevResponse = parsed
			}
		}

		// If error status, stop chain
		if resp != nil && resp.StatusCode != "OK" {
			return result, nil
		}
	}

	return result, nil
}

func (a *App) GetHistory(limit int) ([]history.HistoryEntry, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.List(limit)
}

func (a *App) GetHistoryDetail(id int64) (*history.HistoryDetail, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.GetDetail(id)
}

func (a *App) DeleteHistory(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.Delete(id)
}

func (a *App) ClearHistory() error {
	if a.history == nil {
		return nil
	}
	return a.history.ClearAll()
}

// --- Saved Addresses ---

func (a *App) SaveAddress(name, address string) (*history.SavedAddress, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.SaveAddress(name, address)
}

func (a *App) ListAddresses() ([]history.SavedAddress, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListAddresses()
}

func (a *App) UpdateAddress(id int64, name, address string) error {
	if a.history == nil {
		return nil
	}
	return a.history.UpdateAddress(id, name, address)
}

func (a *App) DeleteAddress(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteAddress(id)
}

func (a *App) GetDefaultAddress() (string, error) {
	if a.history == nil {
		return "", nil
	}
	return a.history.GetDefaultAddress()
}

func (a *App) SetDefaultAddress(address string) error {
	if a.history == nil {
		return nil
	}
	address = strings.TrimSpace(address)
	if address == "" {
		return fmt.Errorf("address cannot be empty")
	}
	return a.history.SetDefaultAddress(address)
}

func (a *App) ClearDefaultAddress() error {
	if a.history == nil {
		return nil
	}
	return a.history.ClearDefaultAddress()
}

func (a *App) GetAddressTLSSettings(address string) (*history.AddressTLSSettings, error) {
	address = strings.TrimSpace(address)
	if address == "" {
		return nil, fmt.Errorf("address cannot be empty")
	}
	if a.history != nil {
		settings, err := a.history.GetAddressTLSSettings(address)
		if err != nil || settings != nil {
			return settings, err
		}
	}
	return &history.AddressTLSSettings{
		Address: address,
		UseTLS:  grpclib.DefaultUseTLSForAddress(address),
	}, nil
}

func (a *App) SaveAddressTLSSettings(settings history.AddressTLSSettings) (*history.AddressTLSSettings, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.SaveAddressTLSSettings(settings)
}

// --- Saved Proto Sources ---

func (a *App) ListProtoProjects() ([]history.ProtoProject, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListProtoProjects()
}

func (a *App) CreateProtoProject(name string) (*history.ProtoProject, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.CreateProtoProject(name)
}

func (a *App) RenameProtoProject(projectID, name string) (*history.ProtoProject, error) {
	if a.history == nil {
		return nil, fmt.Errorf("project storage is unavailable")
	}
	return a.history.RenameProtoProject(projectID, name)
}

func (a *App) DeleteProtoProject(projectID string) error {
	if a.history == nil {
		return nil
	}
	a.reflection.ClearProject(projectID)
	a.parser.ClearProject(projectID)
	a.protoMu.Lock()
	delete(a.protoVersions, projectID)
	a.protoMu.Unlock()
	return a.history.DeleteProtoProject(projectID)
}

func (a *App) ListProtoSources(projectID string) ([]history.SavedProtoSource, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListProtoSources(projectID)
}

func (a *App) LoadSavedProtos(projectID string) ([]models.ProtoFile, error) {
	if a.history == nil {
		return nil, nil
	}
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return nil, fmt.Errorf("projectId is required")
	}
	sources, err := a.history.ListProtoSources(projectID)
	if err != nil {
		return nil, err
	}
	projects, _ := a.history.ListProtoProjects()
	projectNames := map[string]string{}
	for _, p := range projects {
		projectNames[p.ID] = p.Name
	}

	next := grpclib.NewProtoParser()
	var allFiles []models.ProtoFile
	for _, src := range sources {
		var files []models.ProtoFile
		var parseErr error
		switch src.SourceType {
		case "file":
			if _, statErr := os.Stat(src.Path); os.IsNotExist(statErr) {
				logger.Info("saved proto file no longer exists, skipping: %s", src.Path)
				continue
			}
			files, parseErr = next.ParseFilesWithProject(projectID, []string{src.Path}, src.ImportPaths)
		case "directory":
			if _, statErr := os.Stat(src.Path); os.IsNotExist(statErr) {
				logger.Info("saved proto dir no longer exists, skipping: %s", src.Path)
				continue
			}
			files, parseErr = next.ParseDirectoryWithProject(projectID, src.Path)
		}
		if parseErr != nil {
			if src.SourceType == "directory" && strings.HasPrefix(parseErr.Error(), "no .proto files found") {
				continue
			}
			return nil, fmt.Errorf("%s: %w", src.Path, parseErr)
		}
		for i := range files {
			files[i].ProjectID = projectID
			files[i].ProjectName = projectNames[projectID]
		}
		allFiles = append(allFiles, files...)
	}
	a.parser.ReplaceProject(projectID, next)
	a.rememberSources(projectID)
	logger.Info("loaded %d proto files from %d saved sources", len(allFiles), len(sources))
	return allFiles, nil
}

func (a *App) DeleteProtoSource(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteProtoSource(id)
}

func (a *App) ClearProtoSources(projectID string) error {
	if a.history == nil {
		return nil
	}
	a.reflection.ClearProject(projectID)
	a.parser.ClearProject(projectID)
	a.protoMu.Lock()
	delete(a.protoVersions, projectID)
	a.protoMu.Unlock()
	return a.history.ClearProtoSources(projectID)
}

// --- Environments ---

func (a *App) SaveEnvironment(name string, variables map[string]string) (*history.Environment, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.SaveEnvironment(name, variables)
}

func (a *App) ListEnvironments() ([]history.Environment, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListEnvironments()
}

func (a *App) UpdateEnvironment(id int64, name string, variables map[string]string) error {
	if a.history == nil {
		return nil
	}
	return a.history.UpdateEnvironment(id, name, variables)
}

func (a *App) DeleteEnvironment(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteEnvironment(id)
}

func (a *App) SetActiveEnvironment(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.SetActiveEnvironment(id)
}

func (a *App) GetActiveEnvironment() (*history.Environment, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.GetActiveEnvironment()
}

// --- Collections ---

func (a *App) SaveCollection(name string) (*history.Collection, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.SaveCollection(name)
}

func (a *App) ListCollections() ([]history.Collection, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListCollections()
}

func (a *App) UpdateCollection(id int64, name string) error {
	if a.history == nil {
		return nil
	}
	return a.history.UpdateCollection(id, name)
}

func (a *App) DeleteCollection(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteCollection(id)
}

func (a *App) DeleteCollections(reviewed []history.Collection) error {
	if a.history == nil {
		return fmt.Errorf("collection storage is unavailable")
	}
	return a.history.DeleteCollections(reviewed)
}

func (a *App) SaveRequestToCollection(req history.SavedRequest) (*history.SavedRequest, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.SaveRequest(req)
}

func (a *App) ListCollectionRequests(collectionID int64) ([]history.SavedRequest, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListRequests(collectionID)
}

func (a *App) DeleteSavedRequest(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteRequest(id)
}

// --- Address Metadata Profiles ---

func (a *App) SaveMetadataProfile(profile history.MetadataProfile) (*history.MetadataProfile, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.SaveMetadataProfile(profile)
}

func (a *App) GetMetadataProfile(address string) (*history.MetadataProfile, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.GetMetadataProfile(address)
}

func (a *App) ListMetadataProfiles() ([]history.MetadataProfile, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListMetadataProfiles()
}

func (a *App) ListMetadataProfilesByAddress(address string) ([]history.MetadataProfile, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListMetadataProfilesByAddress(address)
}

func (a *App) SetMetadataProfileEnabled(address string, enabled bool) error {
	if a.history == nil {
		return nil
	}
	return a.history.SetMetadataProfileEnabled(address, enabled)
}

func (a *App) SetMetadataProfileEnabledByID(id int64, enabled bool) error {
	if a.history == nil {
		return nil
	}
	return a.history.SetMetadataProfileEnabledByID(id, enabled)
}

func (a *App) DeleteMetadataProfile(address string) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteMetadataProfile(address)
}

func (a *App) DeleteMetadataProfileByID(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteMetadataProfileByID(id)
}

func (a *App) RefreshMetadataProfile(address string) (*history.MetadataProfile, error) {
	if a.history == nil {
		return nil, nil
	}
	profile, err := a.history.GetMetadataProfile(address)
	if err != nil || profile == nil {
		return profile, err
	}
	source := profile.SourceRequest
	req := models.GrpcRequest{
		ProjectID:   source.ProjectID,
		Address:     source.Address,
		ServiceName: source.ServiceName,
		MethodName:  source.MethodName,
		Body:        source.Body,
		Metadata:    source.Metadata,
		UseTLS:      source.UseTLS,
		CertPath:    source.CertPath,
		KeyPath:     source.KeyPath,
		CaPath:      source.CaPath,
		TimeoutSec:  source.TimeoutSec,
	}
	env, err := a.GetActiveEnvironment()
	if err != nil {
		return nil, err
	}
	resolveVariables(&req, env)

	var resp *models.GrpcResponse
	switch source.MethodType {
	case models.MethodTypeClientStreaming:
		resp, err = a.caller.InvokeClientStream(req)
	case models.MethodTypeServerStreaming, models.MethodTypeBidiStreaming:
		return nil, fmt.Errorf("refresh supports unary and client streaming metadata sources only")
	default:
		resp, err = a.caller.InvokeUnary(req)
	}
	if err != nil {
		return nil, err
	}
	if resp == nil || resp.StatusCode != "OK" {
		if resp != nil && resp.Error != "" {
			return nil, fmt.Errorf("metadata source returned %s: %s", resp.StatusCode, resp.Error)
		}
		return nil, fmt.Errorf("metadata source returned %s", resp.StatusCode)
	}

	metadata, err := applyMetadataMappingsFromBody(resp.Body, profile.Mappings)
	if err != nil {
		return nil, err
	}
	profile.Metadata = metadata
	profile.Enabled = true
	return a.history.SaveMetadataProfile(*profile)
}

func (a *App) RefreshMetadataProfileByID(id int64) (*history.MetadataProfile, error) {
	if a.history == nil {
		return nil, nil
	}
	profile, err := a.history.GetMetadataProfileByID(id)
	if err != nil || profile == nil {
		return profile, err
	}
	source := profile.SourceRequest
	req := models.GrpcRequest{
		ProjectID:   source.ProjectID,
		Address:     source.Address,
		ServiceName: source.ServiceName,
		MethodName:  source.MethodName,
		Body:        source.Body,
		Metadata:    source.Metadata,
		UseTLS:      source.UseTLS,
		CertPath:    source.CertPath,
		KeyPath:     source.KeyPath,
		CaPath:      source.CaPath,
		TimeoutSec:  source.TimeoutSec,
	}
	env, err := a.GetActiveEnvironment()
	if err != nil {
		return nil, err
	}
	resolveVariables(&req, env)

	var resp *models.GrpcResponse
	switch source.MethodType {
	case models.MethodTypeClientStreaming:
		resp, err = a.caller.InvokeClientStream(req)
	case models.MethodTypeServerStreaming, models.MethodTypeBidiStreaming:
		return nil, fmt.Errorf("refresh supports unary and client streaming metadata sources only")
	default:
		resp, err = a.caller.InvokeUnary(req)
	}
	if err != nil {
		return nil, err
	}
	if resp == nil || resp.StatusCode != "OK" {
		if resp != nil && resp.Error != "" {
			return nil, fmt.Errorf("metadata source returned %s: %s", resp.StatusCode, resp.Error)
		}
		return nil, fmt.Errorf("metadata source returned %s", resp.StatusCode)
	}

	metadata, err := applyMetadataMappingsFromBody(resp.Body, profile.Mappings)
	if err != nil {
		return nil, err
	}
	profile.Metadata = metadata
	return a.history.SaveMetadataProfile(*profile)
}

func applyMetadataMappingsFromBody(body string, mappings []models.MetadataMapping) ([]models.MetadataEntry, error) {
	var payload interface{}
	if err := json.Unmarshal([]byte(body), &payload); err != nil {
		return nil, fmt.Errorf("response body is not valid JSON: %w", err)
	}
	var metadata []models.MetadataEntry
	for _, mapping := range mappings {
		if !mapping.Enabled || strings.TrimSpace(mapping.Key) == "" || strings.TrimSpace(mapping.Path) == "" {
			continue
		}
		value, ok := jsonPathString(payload, mapping.Path)
		if !ok || value == "" {
			continue
		}
		template := mapping.Template
		if template == "" {
			template = "{{value}}"
		}
		metadata = append(metadata, models.MetadataEntry{
			Key:   strings.TrimSpace(mapping.Key),
			Value: strings.ReplaceAll(template, "{{value}}", value),
		})
	}
	if len(metadata) == 0 {
		return nil, fmt.Errorf("no metadata values extracted from response")
	}
	return metadata, nil
}

func jsonPathString(payload interface{}, path string) (string, bool) {
	current := payload
	for _, part := range strings.Split(path, ".") {
		switch value := current.(type) {
		case map[string]interface{}:
			next, ok := value[part]
			if !ok {
				return "", false
			}
			current = next
		case []interface{}:
			var index int
			if _, err := fmt.Sscanf(part, "%d", &index); err != nil || index < 0 || index >= len(value) {
				return "", false
			}
			current = value[index]
		default:
			return "", false
		}
	}
	switch value := current.(type) {
	case string:
		return value, true
	case nil:
		return "", false
	default:
		b, err := json.Marshal(value)
		if err != nil {
			return "", false
		}
		return string(b), true
	}
}

// --- Benchmark ---

func (a *App) StartBenchmark(req models.GrpcRequest, cfg models.BenchmarkConfig) error {
	env, err := a.GetActiveEnvironment()
	if err != nil {
		return err
	}
	if (env == nil && req.EnvironmentID != 0) || (env != nil && (env.ID != req.EnvironmentID || env.IsProduction != req.IsProduction)) {
		return fmt.Errorf("environment changed, please retry")
	}
	if env != nil && env.IsProduction {
		load := fmt.Sprintf("总请求数 / Requests %d", cfg.TotalRequests)
		if cfg.Mode != "count" {
			load = fmt.Sprintf("持续时间 / Duration %d s", cfg.DurationSec)
		}
		if cfg.Mode == "qps" {
			load += fmt.Sprintf(" · %d QPS", cfg.TargetQPS)
		}
		answer, err := runtime.MessageDialog(a.ctx, runtime.MessageDialogOptions{
			Type: runtime.WarningDialog, Title: "生产环境压测 / Production benchmark",
			Message: fmt.Sprintf("%s • %s\n%s/%s\n并发 / Concurrency %d · %s", env.Name, req.Address, req.ServiceName, req.MethodName, grpclib.BenchmarkConcurrency(cfg), load),
			Buttons: []string{"取消 / Cancel", "开始压测 / Run"}, DefaultButton: "取消 / Cancel", CancelButton: "取消 / Cancel",
		})
		if err != nil {
			return err
		}
		if answer != "开始压测 / Run" {
			return fmt.Errorf("已取消压测 / Benchmark cancelled")
		}
	}
	a.benchmarkMu.Lock()
	if a.benchmarkCancel != nil {
		a.benchmarkMu.Unlock()
		return fmt.Errorf("benchmark already running")
	}
	ctx, cancel := context.WithCancel(context.Background())
	a.benchmarkCancel = cancel
	a.benchmarkMu.Unlock()

	logger.Info("StartBenchmark: %s %s/%s concurrency=%d mode=%s",
		req.Address, req.ServiceName, req.MethodName, cfg.Concurrency, cfg.Mode)

	go func() {
		defer func() {
			a.benchmarkMu.Lock()
			a.benchmarkCancel = nil
			a.benchmarkMu.Unlock()
		}()

		err := a.caller.RunBenchmark(ctx, req, cfg,
			func(p models.BenchmarkProgress) {
				runtime.EventsEmit(a.ctx, "benchmark:progress", p)
			},
			func(r models.BenchmarkResult) {
				a.benchmarkMu.Lock()
				a.lastBenchResult = &r
				a.benchmarkMu.Unlock()
				runtime.EventsEmit(a.ctx, "benchmark:done", r)
				if a.history != nil {
					_ = a.history.SaveBenchmarkHistory(req.Address, req.ServiceName, req.MethodName, cfg, r)
				}
			},
		)
		if err != nil {
			logger.Error("benchmark error: %v", err)
			runtime.EventsEmit(a.ctx, "benchmark:error", err.Error())
		}
	}()

	return nil
}

func (a *App) StopBenchmark() error {
	a.benchmarkMu.Lock()
	defer a.benchmarkMu.Unlock()
	if a.benchmarkCancel != nil {
		a.benchmarkCancel()
		logger.Info("benchmark stopped by user")
		return nil
	}
	return fmt.Errorf("no benchmark running")
}

func (a *App) ExportBenchmarkResult(result models.BenchmarkResult, format string) (string, error) {
	savePath, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "Export Benchmark Result",
		DefaultFilename: "benchmark_result." + format,
	})
	if err != nil {
		return "", err
	}
	if savePath == "" {
		return "", nil
	}

	switch format {
	case "csv":
		return savePath, exportBenchmarkCSV(savePath, result)
	default:
		return savePath, exportBenchmarkJSON(savePath, result)
	}
}

func exportBenchmarkJSON(path string, result models.BenchmarkResult) error {
	data, err := json.MarshalIndent(result, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0644)
}

func exportBenchmarkCSV(path string, result models.BenchmarkResult) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()

	w := csv.NewWriter(f)
	defer w.Flush()

	w.Write([]string{"Metric", "Value"})
	w.Write([]string{"Total Sent", fmt.Sprintf("%d", result.TotalSent)})
	w.Write([]string{"Total Success", fmt.Sprintf("%d", result.TotalSuccess)})
	w.Write([]string{"Total Error", fmt.Sprintf("%d", result.TotalError)})
	w.Write([]string{"Duration (ms)", fmt.Sprintf("%d", result.DurationMs)})
	w.Write([]string{"QPS", fmt.Sprintf("%.2f", result.CurrentQPS)})
	w.Write([]string{"Avg Latency (ms)", fmt.Sprintf("%.2f", result.AvgLatencyMs)})
	w.Write([]string{"P50 (ms)", fmt.Sprintf("%.2f", result.P50Ms)})
	w.Write([]string{"P90 (ms)", fmt.Sprintf("%.2f", result.P90Ms)})
	w.Write([]string{"P99 (ms)", fmt.Sprintf("%.2f", result.P99Ms)})
	w.Write([]string{"Min Latency (ms)", fmt.Sprintf("%.2f", result.MinLatencyMs)})
	w.Write([]string{"Max Latency (ms)", fmt.Sprintf("%.2f", result.MaxLatencyMs)})
	w.Write([]string{"Concurrency", fmt.Sprintf("%d", result.Concurrency)})

	if len(result.ErrorCodes) > 0 {
		w.Write([]string{"", ""})
		w.Write([]string{"Error Code", "Count"})
		for code, count := range result.ErrorCodes {
			w.Write([]string{code, fmt.Sprintf("%d", count)})
		}
	}

	if len(result.LatencyBuckets) > 0 {
		w.Write([]string{"", ""})
		w.Write([]string{"Latency Bucket", "Count"})
		for _, b := range result.LatencyBuckets {
			w.Write([]string{b.LabelMs, fmt.Sprintf("%d", b.Count)})
		}
	}

	return nil
}

func (a *App) SaveBenchmarkHistory(address, serviceName, methodName string, config models.BenchmarkConfig, result models.BenchmarkResult) error {
	if a.history == nil {
		return nil
	}
	return a.history.SaveBenchmarkHistory(address, serviceName, methodName, config, result)
}

func (a *App) ListBenchmarkHistory(limit int) ([]history.BenchmarkHistoryEntry, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListBenchmarkHistory(limit)
}

func (a *App) DeleteBenchmarkHistory(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteBenchmarkHistory(id)
}

func (a *App) ClearBenchmarkHistory() error {
	if a.history == nil {
		return nil
	}
	return a.history.ClearBenchmarkHistory()
}

// --- Chain Templates ---

func (a *App) SaveChainTemplate(name string, stepsJSON string) (*history.ChainTemplate, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.SaveChainTemplate(name, stepsJSON)
}

func (a *App) ListChainTemplates() ([]history.ChainTemplate, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListChainTemplates()
}

func (a *App) UpdateChainTemplate(id int64, name string, stepsJSON string) error {
	if a.history == nil {
		return nil
	}
	return a.history.UpdateChainTemplate(id, name, stepsJSON)
}

func (a *App) DeleteChainTemplate(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteChainTemplate(id)
}

func (a *App) ExportBenchmarkHTML(result models.BenchmarkResult) (string, error) {
	html, err := report.GenerateHTMLReport(result)
	if err != nil {
		return "", err
	}
	savePath, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "Export Benchmark Report",
		DefaultFilename: "benchmark_report.html",
		Filters: []runtime.FileFilter{
			{DisplayName: "HTML Files (*.html)", Pattern: "*.html"},
			{DisplayName: "All Files", Pattern: "*"},
		},
	})
	if err != nil {
		return "", err
	}
	if savePath == "" {
		return "", nil
	}
	if err := os.WriteFile(savePath, []byte(html), 0644); err != nil {
		return "", err
	}
	return savePath, nil
}

func (a *App) GetMessageFields(projectID, serviceName, methodName string) []models.FieldInfo {
	if strings.TrimSpace(projectID) == "" {
		return nil
	}
	fields := a.parser.GetMessageFields(projectID, serviceName, methodName)
	if fields != nil {
		return fields
	}
	if a.reflection != nil {
		if svcDesc := a.reflection.GetServiceDescriptor(projectID, serviceName); svcDesc != nil {
			for _, md := range svcDesc.GetMethods() {
				if md.GetName() == methodName {
					return grpclib.ExtractFieldsFromDesc(md.GetInputType())
				}
			}
		}
		for _, svcDesc := range a.reflection.GetAllServiceDescriptors(projectID) {
			if svcDesc.GetName() != serviceName && svcDesc.GetFullyQualifiedName() != serviceName {
				continue
			}
			for _, md := range svcDesc.GetMethods() {
				if md.GetName() == methodName {
					return grpclib.ExtractFieldsFromDesc(md.GetInputType())
				}
			}
		}
	}
	return fields
}

func (a *App) GetMessageTypeFields(projectID, messageType, protoPath string) []models.FieldInfo {
	if strings.TrimSpace(projectID) == "" {
		return nil
	}
	mt := strings.TrimSpace(messageType)
	if mt == "" {
		return nil
	}

	if md := a.parser.FindMessageDescriptor(projectID, mt, protoPath); md != nil {
		return grpclib.ExtractFieldsFromDesc(md)
	}
	return nil
}

func (a *App) ListMessageTypeOptions(projectID string) []models.MessageTypeOption {
	if strings.TrimSpace(projectID) == "" {
		return nil
	}
	return a.parser.ListMessageTypeOptions(projectID)
}

func (a *App) ResolveMethodInputMessage(projectID, serviceName, methodName string) *models.MessageTypeOption {
	if strings.TrimSpace(projectID) == "" {
		return nil
	}
	return a.parser.FindMethodInputMessage(projectID, serviceName, methodName)
}

func (a *App) GetAllMessageTypes(projectID string) []string {
	if strings.TrimSpace(projectID) == "" {
		return nil
	}
	allMessages := make(map[string]struct{})

	addMessage := func(name string) {
		if name == "" {
			return
		}
		allMessages[name] = struct{}{}
	}

	var walkDesc func(md *desc.MessageDescriptor)
	walkDesc = func(md *desc.MessageDescriptor) {
		if md == nil {
			return
		}
		addMessage(md.GetFullyQualifiedName())
		for _, nested := range md.GetNestedMessageTypes() {
			walkDesc(nested)
		}
	}

	for _, fd := range a.parser.GetAllFileDescriptorsByProject(projectID) {
		for _, md := range fd.GetMessageTypes() {
			walkDesc(md)
		}
	}

	out := make([]string, 0, len(allMessages))
	for k := range allMessages {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func (a *App) DecodePayload(req models.DecodeRequest) (*models.DecodeResponse, error) {
	if a.decoder == nil {
		return nil, fmt.Errorf("decoder not initialized")
	}
	req.ProjectID = strings.TrimSpace(req.ProjectID)
	if req.ProjectID == "" {
		return nil, fmt.Errorf("projectId is required")
	}
	if req.Target == "" {
		req.Target = models.DecodeTargetInput
	}
	if req.Encoding == "" {
		req.Encoding = models.DecodeEncodingAuto
	}
	resp := a.decoder.DecodePayload(req)
	if a.history != nil {
		_ = a.history.SaveDecodeHistory(req, resp)
	}
	return resp, nil
}

func (a *App) DecodeBatch(req models.DecodeBatchRequest) (*models.DecodeBatchResponse, error) {
	if a.decoder == nil {
		return nil, fmt.Errorf("decoder not initialized")
	}
	req.Common.ProjectID = strings.TrimSpace(req.Common.ProjectID)
	if req.Common.ProjectID == "" {
		return nil, fmt.Errorf("projectId is required")
	}
	if req.Common.Target == "" {
		req.Common.Target = models.DecodeTargetInput
	}
	if req.Common.Encoding == "" {
		req.Common.Encoding = models.DecodeEncodingAuto
	}
	resp := a.decoder.DecodeBatch(req)
	if a.history != nil {
		for i, item := range resp.Results {
			itemReq := req.Common
			if i < len(req.Items) {
				itemReq.Payload = req.Items[i]
			}
			itemResp := &models.DecodeResponse{
				OK:               item.OK,
				DetectedEncoding: item.DetectedEncoding,
				JSON:             item.JSON,
				Warnings:         item.Warnings,
				ElapsedMs:        item.ElapsedMs,
				NestedHits:       item.NestedHits,
				ErrorCode:        item.ErrorCode,
				Error:            item.Error,
			}
			_ = a.history.SaveDecodeHistory(itemReq, itemResp)
		}
	}
	return resp, nil
}

func (a *App) DecodeJSONProtobufFields(jsonBody string) string {
	return grpclib.DecodeJSONProtobufFields(jsonBody)
}

func (a *App) GetDecodeHistory(limit int) ([]history.DecodeHistoryEntry, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.ListDecodeHistory(limit)
}

func (a *App) GetDecodeHistoryDetail(id int64) (*history.DecodeHistoryDetail, error) {
	if a.history == nil {
		return nil, nil
	}
	return a.history.GetDecodeHistoryDetail(id)
}

func (a *App) DeleteDecodeHistory(id int64) error {
	if a.history == nil {
		return nil
	}
	return a.history.DeleteDecodeHistory(id)
}

func (a *App) ClearDecodeHistory() error {
	if a.history == nil {
		return nil
	}
	return a.history.ClearDecodeHistory()
}

func (a *App) SaveDecodeTemplate(
	projectID string,
	name string,
	messageType string,
	protoPath string,
	encoding models.DecodeEncoding,
	batchMode bool,
	payloadText string,
	nestedRules []models.NestedDecodeRule,
) (*history.DecodeTemplate, error) {
	if a.history == nil {
		return nil, nil
	}
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return nil, fmt.Errorf("projectId is required")
	}
	item, err := a.history.SaveDecodeTemplate(
		projectID,
		name,
		messageType,
		protoPath,
		string(encoding),
		batchMode,
		payloadText,
		nestedRules,
	)
	if err != nil {
		logger.Error("save decode template failed: %v", err)
		return nil, err
	}
	logger.Info("decode template saved: project=%s name=%s message=%s", projectID, item.Name, item.MessageType)
	return item, nil
}

func (a *App) ListDecodeTemplates(projectID string, limit int) ([]history.DecodeTemplate, error) {
	if a.history == nil {
		return nil, nil
	}
	projectID = strings.TrimSpace(projectID)
	items, err := a.history.ListDecodeTemplates(projectID, limit)
	if err != nil {
		logger.Error("list decode templates failed: %v", err)
		return nil, err
	}
	return items, nil
}

func (a *App) DeleteDecodeTemplate(id int64) error {
	if a.history == nil {
		return nil
	}
	if err := a.history.DeleteDecodeTemplate(id); err != nil {
		logger.Error("delete decode template failed: id=%d err=%v", id, err)
		return err
	}
	return nil
}

func (a *App) ExportWorkspace() (string, error) {
	if a.history == nil {
		return "", fmt.Errorf("history store not available")
	}
	savePath, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "Export Workspace",
		DefaultFilename: "rpccall_workspace.json",
		Filters: []runtime.FileFilter{
			{DisplayName: "JSON Files (*.json)", Pattern: "*.json"},
			{DisplayName: "All Files", Pattern: "*"},
		},
	})
	if err != nil {
		return "", fmt.Errorf("file dialog error: %w", err)
	}
	if savePath == "" {
		return "", nil
	}

	addresses, err := a.history.ListAddresses()
	if err != nil {
		return "", fmt.Errorf("list addresses: %w", err)
	}
	environments, err := a.history.ListEnvironments()
	if err != nil {
		return "", fmt.Errorf("list environments: %w", err)
	}
	protoProjects, err := a.history.ListProtoProjects()
	if err != nil {
		return "", fmt.Errorf("list proto projects: %w", err)
	}
	protoSources, err := a.history.ListAllProtoSources()
	if err != nil {
		return "", fmt.Errorf("list proto sources: %w", err)
	}

	collections, err := a.history.ListCollections()
	if err != nil {
		return "", fmt.Errorf("list collections: %w", err)
	}
	var collectionExports []CollectionExport
	for _, col := range collections {
		reqs, err := a.history.ListRequests(col.ID)
		if err != nil {
			return "", fmt.Errorf("list requests for collection %s: %w", col.Name, err)
		}
		collectionExports = append(collectionExports, CollectionExport{
			Name:     col.Name,
			Requests: reqs,
		})
	}
	metadataProfiles, err := a.history.ListMetadataProfiles()
	if err != nil {
		return "", fmt.Errorf("list metadata profiles: %w", err)
	}

	exp := WorkspaceExport{
		Version:          "1",
		ExportedAt:       time.Now().Format(time.RFC3339),
		Addresses:        addresses,
		Environments:     environments,
		Collections:      collectionExports,
		MetadataProfiles: metadataProfiles,
		ProtoProjects:    protoProjects,
		ProtoSources:     protoSources,
	}
	data, err := json.MarshalIndent(exp, "", "  ")
	if err != nil {
		return "", fmt.Errorf("marshal export: %w", err)
	}
	if err := os.WriteFile(savePath, data, 0600); err != nil {
		return "", fmt.Errorf("write file: %w", err)
	}
	return savePath, nil
}

func (a *App) ImportWorkspace() error {
	if a.history == nil {
		return fmt.Errorf("history store not available")
	}
	openPath, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Import Workspace",
		Filters: []runtime.FileFilter{
			{DisplayName: "JSON Files (*.json)", Pattern: "*.json"},
			{DisplayName: "All Files", Pattern: "*"},
		},
	})
	if err != nil {
		return fmt.Errorf("file dialog error: %w", err)
	}
	if openPath == "" {
		return nil
	}

	data, err := os.ReadFile(openPath)
	if err != nil {
		return fmt.Errorf("read file: %w", err)
	}
	var exp WorkspaceExport
	if err := json.Unmarshal(data, &exp); err != nil {
		return fmt.Errorf("parse JSON: %w", err)
	}

	for _, addr := range exp.Addresses {
		if _, err := a.history.SaveAddress(addr.Name, addr.Address); err != nil {
			logger.Error("import address %s: %v", addr.Name, err)
		}
	}
	for _, env := range exp.Environments {
		created, err := a.history.SaveEnvironmentSettings(0, env.Name, env.Variables, env.Color, env.IsProduction)
		if err != nil {
			logger.Error("import environment %s: %v", env.Name, err)
			continue
		}
		if env.IsActive && created != nil {
			_ = a.history.SetActiveEnvironment(created.ID)
		}
	}
	for _, profile := range exp.MetadataProfiles {
		if _, err := a.history.SaveMetadataProfile(profile); err != nil {
			logger.Error("import metadata profile %s: %v", profile.Address, err)
		}
	}
	projectIDMap := make(map[string]string, len(exp.ProtoProjects))
	for _, p := range exp.ProtoProjects {
		exportedID := strings.TrimSpace(p.ID)
		projectName := strings.TrimSpace(p.Name)
		created, createErr := a.history.UpsertProtoProject(exportedID, projectName)
		if createErr != nil {
			logger.Error("import proto project %s(%s): %v", projectName, exportedID, createErr)
			continue
		}
		if exportedID != "" {
			projectIDMap[exportedID] = created.ID
		}
	}
	for _, col := range exp.Collections {
		created, err := a.history.SaveCollection(col.Name)
		if err != nil {
			logger.Error("import collection %s: %v", col.Name, err)
			continue
		}
		for _, req := range col.Requests {
			req.ID = 0
			if pid := projectIDMap[req.ProjectID]; pid != "" {
				req.ProjectID = pid
			}
			req.CollectionID = created.ID
			if _, err := a.history.SaveRequest(req); err != nil {
				logger.Error("import request %s: %v", req.Name, err)
			}
		}
	}
	for _, src := range exp.ProtoSources {
		pid := strings.TrimSpace(src.ProjectID)
		if pid == "" {
			pid = "legacy"
		}
		if mappedID, ok := projectIDMap[pid]; ok && mappedID != "" {
			pid = mappedID
		}
		if _, err := a.history.UpsertProtoProject(pid, pid); err != nil {
			logger.Error("ensure proto project %s for source %s: %v", pid, src.Path, err)
			continue
		}
		if _, err := a.history.SaveProtoSource(pid, src.SourceType, src.Path, src.ImportPaths); err != nil {
			logger.Error("import proto source %s: %v", src.Path, err)
		}
	}
	return nil
}

func (a *App) GetLogPath() string {
	execPath, err := os.Executable()
	if err != nil {
		return ""
	}
	projectDir := filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(execPath))))
	if _, err := os.Stat(filepath.Join(projectDir, "go.mod")); err != nil {
		projectDir, _ = os.Getwd()
	}
	return filepath.Join(projectDir, "logs", "rpccall.log")
}

// --- AI ---

type AIConfig struct {
	Endpoint string `json:"endpoint"`
	APIKey   string `json:"apiKey"`
	Model    string `json:"model"`
}

func (a *App) GetAIConfig() AIConfig {
	if a.aiClient == nil {
		return AIConfig{}
	}
	cfg := a.aiClient.GetConfig()
	return AIConfig{Endpoint: cfg.Endpoint, APIKey: cfg.APIKey, Model: cfg.Model}
}

func (a *App) SaveAIConfig(cfg AIConfig) error {
	if a.aiClient == nil {
		return fmt.Errorf("AI client not initialized")
	}
	return a.aiClient.SaveConfig(ai.Config{
		Endpoint: cfg.Endpoint,
		APIKey:   cfg.APIKey,
		Model:    cfg.Model,
	})
}

func (a *App) AIGenerateBody(projectID, serviceName, methodName string) (string, error) {
	if a.aiClient == nil {
		return "", fmt.Errorf("AI client not initialized")
	}
	if !a.aiClient.IsConfigured() {
		return "", fmt.Errorf("AI not configured. Please set API Key and Endpoint in settings.")
	}
	fields := a.GetMessageFields(projectID, serviceName, methodName)
	logger.Info("AI generate: %s/%s, fields=%d", serviceName, methodName, len(fields))
	result, err := a.aiClient.GenerateRequestBody(serviceName, methodName, fields)
	if err != nil {
		logger.Error("AI generate failed: %v", err)
		return "", err
	}
	logger.Info("AI generate success, len=%d", len(result))
	return result, nil
}

func (a *App) AIAnalyzeResponse(serviceName, methodName, responseBody, statusCode string) (string, error) {
	if a.aiClient == nil {
		return "", fmt.Errorf("AI client not initialized")
	}
	if !a.aiClient.IsConfigured() {
		return "", fmt.Errorf("AI not configured. Please set API Key and Endpoint in settings.")
	}
	logger.Info("AI analyze: %s/%s, status=%s, bodyLen=%d", serviceName, methodName, statusCode, len(responseBody))
	result, err := a.aiClient.AnalyzeResponse(serviceName, methodName, responseBody, statusCode)
	if err != nil {
		logger.Error("AI analyze failed: %v", err)
		return "", err
	}
	logger.Info("AI analyze success, len=%d", len(result))
	return result, nil
}

type TrailerEntry struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

func (a *App) AIDiagnoseError(serviceName, methodName, statusCode, errorMessage string, trailers []TrailerEntry) (string, error) {
	if a.aiClient == nil {
		return "", fmt.Errorf("AI client not initialized")
	}
	if !a.aiClient.IsConfigured() {
		return "", fmt.Errorf("AI not configured. Please set API Key and Endpoint in settings.")
	}
	mTrailers := make([]models.MetadataEntry, len(trailers))
	for i, t := range trailers {
		mTrailers[i] = models.MetadataEntry{Key: t.Key, Value: t.Value}
	}
	logger.Info("AI diagnose: %s/%s, status=%s, err=%s", serviceName, methodName, statusCode, errorMessage)
	result, err := a.aiClient.DiagnoseError(serviceName, methodName, statusCode, errorMessage, mTrailers)
	if err != nil {
		logger.Error("AI diagnose failed: %v", err)
		return "", err
	}
	logger.Info("AI diagnose success, len=%d", len(result))
	return result, nil
}
