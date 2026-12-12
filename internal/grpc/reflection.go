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

type ReflectionClient struct {
	mu                 sync.RWMutex
	serviceDescriptors map[string]map[string]*desc.ServiceDescriptor
}

func NewReflectionClient() *ReflectionClient {
	return &ReflectionClient{
		serviceDescriptors: make(map[string]map[string]*desc.ServiceDescriptor),
	}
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

	projectID = projectKey(projectID)
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.serviceDescriptors[projectID] == nil {
		r.serviceDescriptors[projectID] = make(map[string]*desc.ServiceDescriptor)
	}
	maps.Copy(r.serviceDescriptors[projectID], resolved)
	return services, nil
}

func (r *ReflectionClient) ClearProject(projectID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.serviceDescriptors, projectKey(projectID))
}

func (r *ReflectionClient) GetServiceDescriptor(projectID, fullName string) *desc.ServiceDescriptor {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.serviceDescriptors[projectKey(projectID)][fullName]
}

func (r *ReflectionClient) GetAllServiceDescriptors(projectID string) []*desc.ServiceDescriptor {
	r.mu.RLock()
	defer r.mu.RUnlock()
	services := r.serviceDescriptors[projectKey(projectID)]
	out := make([]*desc.ServiceDescriptor, 0, len(services))
	for _, key := range slices.Sorted(maps.Keys(services)) {
		out = append(out, services[key])
	}
	return out
}
