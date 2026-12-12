package grpc

import (
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"

	"github.com/jhump/protoreflect/desc"
	"rpccall/internal/logger"
	"rpccall/internal/models"
)

const defaultProjectID = "legacy"

type ProtoParser struct {
	mu              sync.RWMutex
	fileDescriptors map[string]map[string]*desc.FileDescriptor // project ID -> file path -> descriptor
	warnings        map[string][]string
}

func NewProtoParser() *ProtoParser {
	return &ProtoParser{
		fileDescriptors: make(map[string]map[string]*desc.FileDescriptor),
		warnings:        make(map[string][]string),
	}
}

func projectKey(projectID string) string {
	if id := strings.TrimSpace(projectID); id != "" {
		return id
	}
	return defaultProjectID
}

func (p *ProtoParser) projectIDs() []string {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return slices.Sorted(maps.Keys(p.fileDescriptors))
}

func (p *ProtoParser) Warnings(projectID string) []string {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return slices.Clone(p.warnings[projectKey(projectID)])
}

// ReplaceProject publishes a staged reload in one operation. In-flight calls
// keep their immutable descriptors, even when the new source removed files.
func (p *ProtoParser) ReplaceProject(projectID string, source *ProtoParser) {
	projectID = projectKey(projectID)
	source.mu.RLock()
	files := maps.Clone(source.fileDescriptors[projectID])
	warnings := slices.Clone(source.warnings[projectID])
	source.mu.RUnlock()
	p.mu.Lock()
	defer p.mu.Unlock()
	p.fileDescriptors[projectID] = files
	p.warnings[projectID] = warnings
}

func (p *ProtoParser) ParseFiles(filePaths []string, importPaths []string) ([]models.ProtoFile, error) {
	return p.ParseFilesWithProject(defaultProjectID, filePaths, importPaths)
}

func (p *ProtoParser) ParseDirectory(dir string) ([]models.ProtoFile, error) {
	return p.ParseDirectoryWithProject(defaultProjectID, dir)
}

func (p *ProtoParser) ParseFilesWithProject(projectID string, filePaths []string, importPaths []string) ([]models.ProtoFile, error) {
	return p.parseFiles(projectKey(projectID), filePaths, importPaths, false)
}

func (p *ProtoParser) parseFiles(projectID string, filePaths, importPaths []string, allowPartial bool) ([]models.ProtoFile, error) {
	if len(filePaths) == 0 {
		return nil, fmt.Errorf("no proto files specified")
	}
	src, err := newProtoSources(filePaths, importPaths)
	if err != nil {
		return nil, err
	}
	parser := src.parser()
	fds, err := parser.ParseFiles(src.names...)
	if err != nil {
		if !allowPartial {
			return nil, fmt.Errorf("proto parse error: %w", err)
		}
		logger.Info("project=%s batch parse failed (%v), retrying individual files", projectID, err)
		fds = make([]*desc.FileDescriptor, len(src.names))
		for i, name := range src.names {
			one, parseErr := parser.ParseFiles(name)
			if parseErr != nil {
				src.warn(fmt.Sprintf("%s: %v", src.paths[i], parseErr))
				continue
			}
			fds[i] = one[0]
		}
	}

	var result []models.ProtoFile
	for i, fd := range fds {
		if fd != nil {
			result = append(result, models.ProtoFile{
				Path: src.paths[i], ProjectID: projectID, Services: extractServices(fd),
			})
		}
	}
	if len(result) == 0 {
		return nil, fmt.Errorf("all %d proto files failed to parse: %w", len(filePaths), err)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.fileDescriptors[projectID] == nil {
		p.fileDescriptors[projectID] = make(map[string]*desc.FileDescriptor)
	}
	for i, fd := range fds {
		if fd != nil {
			p.fileDescriptors[projectID][src.paths[i]] = fd
		}
	}
	if len(src.warnings) > 0 {
		warnings := append(p.warnings[projectID], src.warnings...)
		sort.Strings(warnings)
		p.warnings[projectID] = slices.Compact(warnings)
	}
	return result, nil
}

func (p *ProtoParser) ParseDirectoryWithProject(projectID, dir string) ([]models.ProtoFile, error) {
	var protoFiles []string
	err := filepath.WalkDir(dir, func(path string, info os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !info.IsDir() && filepath.Ext(path) == ".proto" {
			protoFiles = append(protoFiles, path)
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("failed to walk directory: %w", err)
	}
	if len(protoFiles) == 0 {
		return nil, fmt.Errorf("no .proto files found in %s", dir)
	}
	return p.parseFiles(projectKey(projectID), protoFiles, []string{dir}, true)
}

func (p *ProtoParser) GetFileDescriptors(path string) []*desc.FileDescriptor {
	return p.GetFileDescriptorsByProject(defaultProjectID, path)
}

func (p *ProtoParser) GetFileDescriptorsByProject(projectID, path string) []*desc.FileDescriptor {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if fd := p.fileDescriptors[projectKey(projectID)][path]; fd != nil {
		return []*desc.FileDescriptor{fd}
	}
	return nil
}

func (p *ProtoParser) GetAllFileDescriptors() []*desc.FileDescriptor {
	return p.GetAllFileDescriptorsByProject(defaultProjectID)
}

func (p *ProtoParser) GetAllFileDescriptorsByProject(projectID string) []*desc.FileDescriptor {
	refs := p.ListFileDescriptorRefs(projectID)
	all := make([]*desc.FileDescriptor, 0, len(refs))
	for _, ref := range refs {
		all = append(all, ref.FD)
	}
	return all
}

type FileDescriptorRef struct {
	Path string
	FD   *desc.FileDescriptor
}

func (p *ProtoParser) ListFileDescriptorRefs(projectID string) []FileDescriptorRef {
	p.mu.RLock()
	defer p.mu.RUnlock()
	byPath := p.fileDescriptors[projectKey(projectID)]
	refs := make([]FileDescriptorRef, 0, len(byPath))
	for _, path := range slices.Sorted(maps.Keys(byPath)) {
		refs = append(refs, FileDescriptorRef{Path: path, FD: byPath[path]})
	}
	return refs
}

func findMessageDescriptorInFile(fd *desc.FileDescriptor, messageType string) *desc.MessageDescriptor {
	if fd == nil {
		return nil
	}
	for _, md := range fd.GetMessageTypes() {
		if hit := findMessageDescriptorRecursive(md, messageType); hit != nil {
			return hit
		}
	}
	return nil
}

func findMessageDescriptorRecursive(md *desc.MessageDescriptor, messageType string) *desc.MessageDescriptor {
	if md == nil {
		return nil
	}
	if md.GetFullyQualifiedName() == messageType || md.GetName() == messageType {
		return md
	}
	for _, nested := range md.GetNestedMessageTypes() {
		if hit := findMessageDescriptorRecursive(nested, messageType); hit != nil {
			return hit
		}
	}
	return nil
}

func (p *ProtoParser) FindMessageDescriptor(projectID, messageType, protoPath string) *desc.MessageDescriptor {
	messageType = strings.TrimSpace(messageType)
	if messageType == "" {
		return nil
	}
	protoPath = strings.TrimSpace(protoPath)
	for _, ref := range p.ListFileDescriptorRefs(projectID) {
		if protoPath != "" && ref.Path != protoPath {
			continue
		}
		if md := findMessageDescriptorInFile(ref.FD, messageType); md != nil {
			return md
		}
	}
	return nil
}

func messageDescriptorStats(md *desc.MessageDescriptor) (fieldCount int, maxFieldNumber int32) {
	fields := md.GetFields()
	fieldCount = len(fields)
	for _, f := range fields {
		if n := f.GetNumber(); n > maxFieldNumber {
			maxFieldNumber = n
		}
	}
	return fieldCount, maxFieldNumber
}

func (p *ProtoParser) ListMessageTypeOptions(projectID string) []models.MessageTypeOption {
	seen := make(map[string]struct{})
	var opts []models.MessageTypeOption
	for _, ref := range p.ListFileDescriptorRefs(projectID) {
		var walk func(*desc.MessageDescriptor)
		walk = func(md *desc.MessageDescriptor) {
			if md == nil {
				return
			}
			key := md.GetFullyQualifiedName() + "\x00" + ref.Path
			if _, dup := seen[key]; dup {
				return
			}
			seen[key] = struct{}{}
			fieldCount, maxFieldNumber := messageDescriptorStats(md)
			opts = append(opts, models.MessageTypeOption{
				MessageType:    md.GetFullyQualifiedName(),
				ProtoPath:      ref.Path,
				FieldCount:     fieldCount,
				MaxFieldNumber: maxFieldNumber,
			})
			for _, nested := range md.GetNestedMessageTypes() {
				walk(nested)
			}
		}
		for _, md := range ref.FD.GetMessageTypes() {
			walk(md)
		}
	}
	sort.Slice(opts, func(i, j int) bool {
		if opts[i].MessageType != opts[j].MessageType {
			return opts[i].MessageType < opts[j].MessageType
		}
		return opts[i].ProtoPath < opts[j].ProtoPath
	})
	return opts
}

func (p *ProtoParser) FindMethodInputMessage(projectID, serviceName, methodName string) *models.MessageTypeOption {
	serviceName = strings.TrimSpace(serviceName)
	methodName = strings.TrimSpace(methodName)
	if serviceName == "" || methodName == "" {
		return nil
	}
	for _, ref := range p.ListFileDescriptorRefs(projectID) {
		for _, svc := range ref.FD.GetServices() {
			if svc.GetFullyQualifiedName() != serviceName && svc.GetName() != serviceName {
				continue
			}
			for _, md := range svc.GetMethods() {
				if md.GetName() != methodName {
					continue
				}
				input := md.GetInputType()
				if input == nil {
					return nil
				}
				fieldCount, maxFieldNumber := messageDescriptorStats(input)
				return &models.MessageTypeOption{
					MessageType:    input.GetFullyQualifiedName(),
					ProtoPath:      ref.Path,
					FieldCount:     fieldCount,
					MaxFieldNumber: maxFieldNumber,
				}
			}
		}
	}
	return nil
}

func (p *ProtoParser) ClearProject(projectID string) {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	delete(p.fileDescriptors, projectID)
	delete(p.warnings, projectID)
}

func extractServices(fd *desc.FileDescriptor) []models.ServiceDefinition {
	var services []models.ServiceDefinition
	for _, svc := range fd.GetServices() {
		sd := models.ServiceDefinition{
			Name:     svc.GetName(),
			FullName: svc.GetFullyQualifiedName(),
		}
		for _, method := range svc.GetMethods() {
			mt := models.MethodTypeUnary
			if method.IsClientStreaming() && method.IsServerStreaming() {
				mt = models.MethodTypeBidiStreaming
			} else if method.IsServerStreaming() {
				mt = models.MethodTypeServerStreaming
			} else if method.IsClientStreaming() {
				mt = models.MethodTypeClientStreaming
			}
			sd.Methods = append(sd.Methods, models.ServiceMethod{
				ServiceName:    svc.GetFullyQualifiedName(),
				MethodName:     method.GetName(),
				FullName:       method.GetFullyQualifiedName(),
				MethodType:     mt,
				InputTypeName:  method.GetInputType().GetFullyQualifiedName(),
				OutputTypeName: method.GetOutputType().GetFullyQualifiedName(),
			})
		}
		services = append(services, sd)
	}
	return services
}

func GenerateDefaultJSON(msgDesc *desc.MessageDescriptor) string {
	return generateJSONForMessage(msgDesc, 0, make(map[string]bool))
}

func indentForDepth(depth int) string {
	indent := ""
	for i := 0; i < depth; i++ {
		indent += "  "
	}
	return indent
}

func generateJSONForMessage(md *desc.MessageDescriptor, depth int, visited map[string]bool) string {
	if depth > 5 || visited[md.GetFullyQualifiedName()] {
		return "{}"
	}
	visited[md.GetFullyQualifiedName()] = true
	defer delete(visited, md.GetFullyQualifiedName())

	fields := md.GetFields()
	if len(fields) == 0 {
		return "{}"
	}

	result := "{\n"
	for i, f := range fields {
		indent := indentForDepth(depth + 1)
		result += indent + `"` + f.GetJSONName() + `": `

		val := defaultValueForField(f, depth, visited)
		if f.IsRepeated() && !f.IsMap() {
			val = "[" + val + "]"
		}
		result += val
		if i < len(fields)-1 {
			result += ","
		}
		result += "\n"
	}
	result += indentForDepth(depth) + "}"
	return result
}

func (p *ProtoParser) GetMessageFields(projectID, serviceName, methodName string) []models.FieldInfo {
	for _, fd := range p.GetAllFileDescriptorsByProject(projectID) {
		for _, svc := range fd.GetServices() {
			if svc.GetFullyQualifiedName() == serviceName || svc.GetName() == serviceName {
				for _, md := range svc.GetMethods() {
					if md.GetName() == methodName {
						return extractFields(md.GetInputType())
					}
				}
			}
		}
	}
	return nil
}

func ExtractFieldsFromDesc(msgDesc *desc.MessageDescriptor) []models.FieldInfo {
	return extractFields(msgDesc)
}

func extractFields(msgDesc *desc.MessageDescriptor) []models.FieldInfo {
	if msgDesc == nil {
		return nil
	}
	var fields []models.FieldInfo
	for _, f := range msgDesc.GetFields() {
		fi := models.FieldInfo{
			FieldNumber: int32(f.GetNumber()),
			Name:        f.GetName(),
			TypeName:    f.GetType().String(),
			Repeated:    f.IsRepeated(),
			MapEntry:    f.IsMap(),
		}
		if f.GetMessageType() != nil {
			fi.TypeName = f.GetMessageType().GetFullyQualifiedName()
		}
		if f.GetEnumType() != nil {
			fi.TypeName = f.GetEnumType().GetFullyQualifiedName()
		}
		fields = append(fields, fi)
	}
	return fields
}

func defaultValueForField(f *desc.FieldDescriptor, depth int, visited map[string]bool) string {
	switch f.GetType().String() {
	case "TYPE_STRING":
		return `""`
	case "TYPE_BOOL":
		return "false"
	case "TYPE_INT32", "TYPE_INT64", "TYPE_UINT32", "TYPE_UINT64",
		"TYPE_SINT32", "TYPE_SINT64", "TYPE_FIXED32", "TYPE_FIXED64",
		"TYPE_SFIXED32", "TYPE_SFIXED64":
		return "0"
	case "TYPE_FLOAT", "TYPE_DOUBLE":
		return "0.0"
	case "TYPE_BYTES":
		return `""`
	case "TYPE_ENUM":
		vals := f.GetEnumType().GetValues()
		if len(vals) > 0 {
			return `"` + vals[0].GetName() + `"`
		}
		return `""`
	case "TYPE_MESSAGE":
		if f.IsMap() {
			return "{}"
		}
		if f.GetMessageType() != nil && f.GetMessageType().GetFullyQualifiedName() == "google.protobuf.Any" {
			return defaultAnyValueForField(f, depth, visited)
		}
		return generateJSONForMessage(f.GetMessageType(), depth+1, visited)
	default:
		return `""`
	}
}

func defaultAnyValueForField(f *desc.FieldDescriptor, depth int, visited map[string]bool) string {
	candidate := inferAnyMessageType(f)
	fieldIndent := indentForDepth(depth + 1)
	innerIndent := indentForDepth(depth + 2)
	if candidate == nil || visited[candidate.GetFullyQualifiedName()] {
		return "{\n" + innerIndent + `"@type": ""` + "\n" + fieldIndent + "}"
	}

	visited[candidate.GetFullyQualifiedName()] = true
	defer delete(visited, candidate.GetFullyQualifiedName())

	result := "{\n"
	result += innerIndent + `"@type": "type.googleapis.com/` + candidate.GetFullyQualifiedName() + `"`
	fields := candidate.GetFields()
	if len(fields) > 0 {
		result += ",\n"
		for i, child := range fields {
			result += innerIndent + `"` + child.GetJSONName() + `": ` + defaultValueForField(child, depth+1, visited)
			if i < len(fields)-1 {
				result += ","
			}
			result += "\n"
		}
	} else {
		result += "\n"
	}
	result += fieldIndent + "}"
	return result
}

func inferAnyMessageType(f *desc.FieldDescriptor) *desc.MessageDescriptor {
	if f == nil || f.GetFile() == nil {
		return nil
	}
	fieldNorm := normalizeTypeHint(f.GetJSONName())
	if fieldNorm == "" {
		fieldNorm = normalizeTypeHint(f.GetName())
	}
	files := []*desc.FileDescriptor{f.GetFile()}
	files = append(files, f.GetFile().GetDependencies()...)

	var best *desc.MessageDescriptor
	bestScore := -1
	for _, fd := range files {
		for _, md := range collectMessagesInFile(fd) {
			name := normalizeTypeHint(md.GetName())
			score := anyMessageMatchScore(name, fieldNorm)
			if score > bestScore {
				best = md
				bestScore = score
			}
		}
	}
	if bestScore <= 0 {
		return nil
	}
	return best
}

func collectMessagesInFile(fd *desc.FileDescriptor) []*desc.MessageDescriptor {
	if fd == nil {
		return nil
	}
	var out []*desc.MessageDescriptor
	var walk func(messages []*desc.MessageDescriptor)
	walk = func(messages []*desc.MessageDescriptor) {
		for _, md := range messages {
			if md.GetFullyQualifiedName() != "google.protobuf.Any" {
				out = append(out, md)
			}
			walk(md.GetNestedMessageTypes())
		}
	}
	walk(fd.GetMessageTypes())
	return out
}

func anyMessageMatchScore(messageName, fieldName string) int {
	if messageName == "" || fieldName == "" {
		return 0
	}
	if messageName == fieldName {
		return 1000
	}
	if strings.HasSuffix(messageName, fieldName) {
		return 800 - len(messageName)
	}
	if strings.Contains(messageName, fieldName) {
		return 400 - len(messageName)
	}
	return 0
}

func normalizeTypeHint(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= 'A' && r <= 'Z' {
			r = r - 'A' + 'a'
		}
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}
