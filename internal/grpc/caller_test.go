package grpc

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/wrapperspb"

	"rpccall/internal/models"
)

// A StringValue has the same field-1 wire representation as lab.Data.text.
func localLab(t *testing.T, handler func(grpc.ServerStream) error) (*Caller, models.GrpcRequest) {
	t.Helper()
	s := grpc.NewServer(grpc.UnknownServiceHandler(func(_ any, stream grpc.ServerStream) error {
		return handler(stream)
	}))
	return streamingCaller(t), models.GrpcRequest{
		Address: startTestServer(t, s), ProjectID: "A", ServiceName: "lab.Lab",
		Body: `{"text":"start"}`, TimeoutSec: 10,
	}
}

func TestCancellationReachesAllRPCs(t *testing.T) {
	for _, method := range []string{"Echo", "Watch", "Upload", "Chat"} {
		t.Run(method, func(t *testing.T) {
			started, stopped := make(chan struct{}), make(chan struct{})
			caller, req := localLab(t, func(s grpc.ServerStream) error {
				defer close(stopped)
				if err := s.RecvMsg(&wrapperspb.StringValue{}); err != nil {
					return err
				}
				close(started)
				<-s.Context().Done()
				return s.Context().Err()
			})
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			req.MethodName = method
			done := make(chan models.GrpcResponse, 2)
			onDone := func(r models.GrpcResponse) { done <- r }
			go func() {
				var resp *models.GrpcResponse
				var err error
				switch method {
				case "Echo":
					resp, err = caller.InvokeUnaryContext(ctx, req)
				case "Upload":
					resp, err = caller.InvokeClientStreamContext(ctx, req)
				case "Watch":
					err = caller.InvokeServerStreamContext(ctx, req, func(string) {}, onDone)
				case "Chat":
					err = caller.InvokeBidiStreamContext(ctx, req, func(string) {}, onDone)
				}
				if err != nil {
					onDone(models.GrpcResponse{Error: err.Error()})
				} else if resp != nil {
					onDone(*resp)
				}
			}()
			select {
			case <-started:
			case r := <-done:
				t.Fatalf("unexpected response before cancellation: %+v", r)
			case <-time.After(3 * time.Second):
				t.Fatal("RPC did not arrive")
			}
			cancel()
			select {
			case r := <-done:
				if r.StatusCode != "Canceled" {
					t.Fatalf("unexpected status: %+v", r)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("caller stuck after cancellation")
			}
			select {
			case <-stopped:
			case <-time.After(3 * time.Second):
				t.Fatal("server did not see cancellation")
			}
		})
	}
}

func TestRequestTimeoutCoversHandshake(t *testing.T) {
	// Accept TCP but never complete HTTP/2 negotiation.
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer lis.Close()
	caller := streamingCaller(t)
	req := models.GrpcRequest{ProjectID: "A", Address: lis.Addr().String(), ServiceName: "lab.Lab", MethodName: "Echo", Body: "{}", TimeoutSec: 1}
	start := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	resp, err := caller.InvokeUnaryContext(ctx, req)
	if err != nil || resp.StatusCode != "DeadlineExceeded" || time.Since(start) > 3*time.Second {
		t.Fatalf("timeout was not enforced: %+v err=%v", resp, err)
	}
}

func TestClientAndDuplexStreaming(t *testing.T) {
	caller, req := localLab(t, func(s grpc.ServerStream) error {
		md, _ := metadata.FromIncomingContext(s.Context())
		if len(md.Get("x-test")) != 1 || md.Get("x-test")[0] != "" {
			return fmt.Errorf("missing empty metadata")
		}
		method, _ := grpc.MethodFromServerStream(s)
		var n int
		for {
			var msg wrapperspb.StringValue
			if err := s.RecvMsg(&msg); err == io.EOF {
				if method == "/lab.Lab/Upload" {
					return s.SendMsg(wrapperspb.String(fmt.Sprint(n)))
				}
				return nil
			} else if err != nil {
				return err
			}
			n++
			if method == "/lab.Lab/Chat" {
				if err := s.SendMsg(&msg); err != nil {
					return err
				}
			}
		}
	})
	req.Metadata = []models.MetadataEntry{{Key: "x-test", Value: ""}}
	req.MethodName, req.Body = "Upload", `[{"text":"first"},{"text":"second"}]`
	resp, err := caller.InvokeClientStream(req)
	if err != nil || resp.StatusCode != "OK" || !strings.Contains(resp.Body, `"2"`) {
		t.Fatalf("upload count: %+v err=%v", resp, err)
	}

	// More data than the stream window. Sending the whole array before
	// receiving any response causes a deadlock with a synchronous echo server.
	req.MethodName = "Chat"
	msg := `{"text":"` + strings.Repeat("a", 64<<10) + `"}`
	req.Body = "[" + strings.Repeat(msg+",", 15) + msg + "]"
	count := 0
	done := make(chan models.GrpcResponse, 1)
	err = caller.InvokeBidiStream(req, func(string) { count++ }, func(r models.GrpcResponse) { done <- r })
	if err != nil {
		t.Fatal(err)
	}
	select {
	case r := <-done:
		if r.StatusCode != "OK" || count != 16 || !json.Valid([]byte(strings.Split(r.Body, "\n---\n")[0])) {
			t.Fatalf("unexpected stream status=%s error=%s messages=%d", r.StatusCode, r.Error, count)
		}
	case <-time.After(6 * time.Second):
		t.Fatal("duplex stream blocked without reading")
	}
}

func TestBenchmarkWaitsForCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var arrived atomic.Int64
	caller, req := localLab(t, func(s grpc.ServerStream) error {
		if arrived.Add(1) == 3 {
			cancel()
		}
		<-s.Context().Done()
		return s.Context().Err()
	})
	req.MethodName = "Echo"
	cfg := models.BenchmarkConfig{Mode: "count", Concurrency: 3, TotalRequests: 3}
	var result models.BenchmarkResult
	if err := caller.RunBenchmark(ctx, req, cfg, func(models.BenchmarkProgress) {}, func(r models.BenchmarkResult) { result = r }); err != nil {
		t.Fatal(err)
	}
	if result.TotalSent != 3 || result.TotalError != 3 {
		t.Fatalf("incomplete result %+v", result)
	}
}

func TestBenchmarkHonorsRequestTimeout(t *testing.T) {
	caller, req := localLab(t, func(s grpc.ServerStream) error {
		deadline, ok := s.Context().Deadline()
		if !ok || time.Until(deadline) > 2*time.Second {
			return fmt.Errorf("unexpected deadline %v", deadline)
		}
		if err := s.RecvMsg(&wrapperspb.StringValue{}); err != nil {
			return err
		}
		return s.SendMsg(wrapperspb.String("ok"))
	})
	req.MethodName, req.TimeoutSec = "Echo", 1
	cfg := models.BenchmarkConfig{Mode: "count", Concurrency: 1, TotalRequests: 1}
	var result models.BenchmarkResult
	if err := caller.RunBenchmark(context.Background(), req, cfg, func(models.BenchmarkProgress) {}, func(r models.BenchmarkResult) { result = r }); err != nil {
		t.Fatal(err)
	}
	if result.TotalSuccess != 1 {
		t.Fatalf("benchmark ignored request timeout %+v", result)
	}
}

func TestBenchmarkConcurrency(t *testing.T) {
	for _, tc := range []struct {
		mode                   string
		concurrency, qps, want int
	}{
		{"count", 0, 50, 1}, {"duration", 8, 50, 8}, {"qps", 10, 500, 500}, {"qps", 20, 1, 20}, {"qps", 1, 5000, 2000},
	} {
		if got := BenchmarkConcurrency(models.BenchmarkConfig{Mode: tc.mode, Concurrency: tc.concurrency, TargetQPS: tc.qps}); got != tc.want {
			t.Errorf("%+v got %d workers", tc, got)
		}
	}
}
