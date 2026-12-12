package grpc

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jhump/protoreflect/desc"
	"github.com/jhump/protoreflect/grpcreflect"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"rpccall/internal/models"
)

// Each endpoint owns its latest snapshot. When two endpoints expose the
// same service, removing the newer snapshot reveals the older definition.
type reflectionSource struct {
	address  string
	services map[string]*desc.ServiceDescriptor
}

type ReflectionClient struct {
	mu      sync.RWMutex
	sources map[string][]reflectionSource
}

func NewReflectionClient() *ReflectionClient {
	return &ReflectionClient{sources: make(map[string][]reflectionSource)}
}

func (r *ReflectionClient) ListServices(projectID, address string) ([]models.ServiceDefinition, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	conn, err := grpc.DialContext(ctx, address,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithBlock(),
	)
	if err != nil {
		return nil, fmt.Errorf("failed to connect to %s: %w", address, err)
	}
	defer conn.Close()

	refClient := grpcreflect.NewClientAuto(ctx, conn)
	defer refClient.Reset()

	serviceNames, err := refClient.ListServices()
	if err != nil {
		return nil, fmt.Errorf("failed to list services: %w", err)
	}

	resolved := make(map[string]*desc.ServiceDescriptor)
	var services []models.ServiceDefinition
	for _, svcName := range serviceNames {
		if strings.HasPrefix(svcName, "grpc.reflection") {
			continue
		}

		svcDesc, err := refClient.ResolveService(svcName)
		if err != nil {
			continue
		}

		resolved[svcName] = svcDesc

		sd := models.ServiceDefinition{
			Name:     svcDesc.GetName(),
			FullName: svcDesc.GetFullyQualifiedName(),
		}
		for _, method := range svcDesc.GetMethods() {
			mt := models.MethodTypeUnary
			if method.IsClientStreaming() && method.IsServerStreaming() {
				mt = models.MethodTypeBidiStreaming
			} else if method.IsServerStreaming() {
				mt = models.MethodTypeServerStreaming
			} else if method.IsClientStreaming() {
				mt = models.MethodTypeClientStreaming
			}
			sd.Methods = append(sd.Methods, models.ServiceMethod{
				ServiceName:    svcDesc.GetFullyQualifiedName(),
				MethodName:     method.GetName(),
				FullName:       method.GetFullyQualifiedName(),
				MethodType:     mt,
				InputTypeName:  method.GetInputType().GetFullyQualifiedName(),
				OutputTypeName: method.GetOutputType().GetFullyQualifiedName(),
			})
		}
		services = append(services, sd)
	}

	if len(resolved) > 0 {
		projectID = projectKey(projectID)
		r.mu.Lock()
		r.removeAddressLocked(projectID, address)
		r.sources[projectID] = append(r.sources[projectID], reflectionSource{address: address, services: resolved})
		r.mu.Unlock()
	}
	return services, nil
}

func (r *ReflectionClient) removeAddressLocked(projectID, address string) {
	r.sources[projectID] = slices.DeleteFunc(r.sources[projectID], func(source reflectionSource) bool {
		return source.address == address
	})
	if len(r.sources[projectID]) == 0 {
		delete(r.sources, projectID)
	}
}

func (r *ReflectionClient) RemoveAddress(projectID, address string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.removeAddressLocked(projectKey(projectID), address)
}

func (r *ReflectionClient) ClearProject(projectID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.sources, projectKey(projectID))
}

func (r *ReflectionClient) GetServiceDescriptor(projectID, fullName string) *desc.ServiceDescriptor {
	r.mu.RLock()
	defer r.mu.RUnlock()
	for _, source := range slices.Backward(r.sources[projectKey(projectID)]) {
		if svc := source.services[fullName]; svc != nil {
			return svc
		}
	}
	return nil
}

func (r *ReflectionClient) GetAllServiceDescriptors(projectID string) []*desc.ServiceDescriptor {
	r.mu.RLock()
	defer r.mu.RUnlock()
	sources := r.sources[projectKey(projectID)]
	if len(sources) == 0 {
		return nil
	}
	services := make(map[string]*desc.ServiceDescriptor)
	for _, source := range sources {
		maps.Copy(services, source.services)
	}
	out := make([]*desc.ServiceDescriptor, 0, len(services))
	for _, key := range slices.Sorted(maps.Keys(services)) {
		out = append(out, services[key])
	}
	return out
}
