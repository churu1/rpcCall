package grpc

import (
	"net"
	"strings"

	"rpccall/internal/models"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/reflection"
)

func startTestServer(t *testing.T, s *grpc.Server) string {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Stop)
	go s.Serve(lis)
	return lis.Addr().String()
}

func TestReflectionRemovalIsAddressScoped(t *testing.T) {
	start := func() string {
		server := grpc.NewServer()
		healthpb.RegisterHealthServer(server, health.NewServer())
		reflection.Register(server)
		return startTestServer(t, server)
	}
	a, b := start(), start()
	c := NewCaller()
	for _, source := range [][2]string{{"lab", a}, {"other", b}, {"lab", b}, {"lab", b}} {
		if _, err := c.reflection.ListServices(source[0], source[1]); err != nil {
			t.Fatal(err)
		}
	}
	c.reflection.RemoveAddress("lab", b)
	if _, err := c.MethodSchema("lab", "grpc.health.v1.Health", "Check"); err != nil {
		t.Fatalf("removed a service still present on another endpoint: %v", err)
	}
	c.reflection.RemoveAddress("lab", a)
	if _, err := c.MethodSchema("lab", "grpc.health.v1.Health", "Check"); err == nil {
		t.Fatal("schema still available after both sources were removed")
	}
	if c.reflection.GetServiceDescriptor("other", "grpc.health.v1.Health") == nil {
		t.Fatal("another project's reflection was removed")
	}
}

func TestReflectionIsProjectScoped(t *testing.T) {
	server := grpc.NewServer()
	healthpb.RegisterHealthServer(server, health.NewServer())
	reflection.Register(server)
	address := startTestServer(t, server)
	c := NewCaller()
	if _, err := c.reflection.ListServices("A", address); err != nil {
		t.Fatal(err)
	}
	if _, err := c.findMethodDescriptor("A", "grpc.health.v1.Health", "Check"); err != nil {
		t.Fatal(err)
	}
	if _, err := c.findMethodDescriptor("B", "Health", "Check"); err == nil {
		t.Error("reflection visible from a different project")
	}
	resp, err := c.InvokeUnary(models.GrpcRequest{Address: address, ProjectID: "A", ServiceName: "grpc.health.v1.Health", MethodName: "Check", Body: "{}"})
	if err != nil || !strings.Contains(resp.Body, "SERVING") {
		t.Fatalf("generated response cannot be decoded: %+v %v", resp, err)
	}
	c.reflection.ClearProject("A")
	if len(c.reflection.GetAllServiceDescriptors("A")) != 0 {
		t.Error("stale reflection after clear")
	}
}
