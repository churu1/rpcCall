package grpc

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/golang/protobuf/proto"
	"github.com/jhump/protoreflect/desc"
	"github.com/jhump/protoreflect/dynamic"
	"github.com/jhump/protoreflect/dynamic/grpcdynamic"
	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	"rpccall/internal/models"
)

type Caller struct {
	parser     *ProtoParser
	reflection *ReflectionClient
}

func NewCaller() *Caller {
	return &Caller{
		parser:     NewProtoParser(),
		reflection: NewReflectionClient(),
	}
}

func (c *Caller) SetParser(p *ProtoParser) {
	c.parser = p
}

func (c *Caller) SetReflection(r *ReflectionClient) {
	c.reflection = r
}

func (c *Caller) findMethodDescriptor(projectID, serviceName, methodName string) (*desc.MethodDescriptor, error) {
	if strings.TrimSpace(projectID) == "" {
		return nil, fmt.Errorf("projectId is required")
	}
	// Saved requests from older versions may contain an unqualified service.
	// Never let iteration order decide which package receives a request.
	var services []*desc.ServiceDescriptor
	for _, fd := range c.parser.GetAllFileDescriptorsByProject(projectID) {
		services = append(services, fd.GetServices()...)
	}
	if c.reflection != nil {
		services = append(services, c.reflection.GetAllServiceDescriptors(projectID)...)
	}
	var candidate *desc.MethodDescriptor
	ambiguous := false
	for _, svc := range services {
		if svc.GetFullyQualifiedName() != serviceName && svc.GetName() != serviceName {
			continue
		}
		method := svc.FindMethodByName(methodName)
		if method == nil {
			continue
		}
		if svc.GetFullyQualifiedName() == serviceName {
			return method, nil
		}
		if candidate == nil {
			candidate = method
		} else if candidate.GetFullyQualifiedName() != method.GetFullyQualifiedName() {
			ambiguous = true
		}
	}
	if ambiguous {
		return nil, fmt.Errorf("ambiguous service %s/%s in project %s: select a fully qualified service", serviceName, methodName, projectID)
	}
	if candidate != nil {
		return candidate, nil
	}
	return nil, fmt.Errorf("method %s/%s not found in project %s", serviceName, methodName, projectID)
}

func (c *Caller) dynamicCodec(projectID string, methodDesc *desc.MethodDescriptor) dynamicJSONCodec {
	files := collectProjectFiles(c.parser, projectID)
	seen := make(map[*desc.FileDescriptor]struct{}, len(files)+1)
	unique := make([]*desc.FileDescriptor, 0, len(files)+1)
	for _, fd := range files {
		unique = appendUniqueFile(unique, seen, fd)
	}
	if methodDesc != nil {
		unique = appendUniqueFile(unique, seen, methodDesc.GetFile())
	}
	if c.reflection != nil {
		for _, svc := range c.reflection.GetAllServiceDescriptors(projectID) {
			unique = appendUniqueFile(unique, seen, svc.GetFile())
		}
	}
	return newDynamicJSONCodec(unique)
}

func dialWithConfig(ctx context.Context, req models.GrpcRequest) (*grpc.ClientConn, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	address := strings.Join(strings.Fields(req.Address), "")
	tlsCfg := TLSConfig{
		UseTLS:   req.UseTLS,
		CertPath: req.CertPath,
		KeyPath:  req.KeyPath,
		CaPath:   req.CaPath,
	}
	opts, err := CreateDialOptions(tlsCfg)
	if err != nil {
		return nil, fmt.Errorf("TLS configuration error: %w", err)
	}
	conn, err := grpc.DialContext(ctx, address, opts...)
	if err != nil {
		return nil, fmt.Errorf("failed to connect to %s: %w", address, err)
	}
	return conn, nil
}

func getTimeout(req models.GrpcRequest) time.Duration {
	if req.TimeoutSec > 0 {
		return time.Duration(req.TimeoutSec) * time.Second
	}
	return 30 * time.Second
}

func buildOutgoingMetadata(entries []models.MetadataEntry) metadata.MD {
	md := metadata.MD{}
	for _, e := range entries {
		if e.Key != "" {
			md.Append(e.Key, e.Value)
		}
	}
	return md
}

func mdToEntries(md metadata.MD) []models.MetadataEntry {
	var entries []models.MetadataEntry
	for k, vals := range md {
		for _, v := range vals {
			entries = append(entries, models.MetadataEntry{Key: k, Value: v})
		}
	}
	return entries
}

func requestContext(parent context.Context, req models.GrpcRequest) (context.Context, context.CancelFunc) {
	if len(req.Metadata) > 0 {
		parent = metadata.NewOutgoingContext(parent, buildOutgoingMetadata(req.Metadata))
	}
	return context.WithTimeout(parent, getTimeout(req))
}

func (c *Caller) InvokeUnary(req models.GrpcRequest) (*models.GrpcResponse, error) {
	return c.InvokeUnaryContext(context.Background(), req)
}

func (c *Caller) InvokeUnaryContext(parent context.Context, req models.GrpcRequest) (*models.GrpcResponse, error) {
	ctx, cancel := requestContext(parent, req)
	defer cancel()
	methodDesc, err := c.findMethodDescriptor(req.ProjectID, req.ServiceName, req.MethodName)
	if err != nil {
		return nil, err
	}

	t0 := time.Now()
	conn, err := dialWithConfig(ctx, req)
	tConnect := time.Since(t0)
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	tSerStart := time.Now()
	codec := c.dynamicCodec(req.ProjectID, methodDesc)
	reqMsg := codec.newMessage(methodDesc.GetInputType())
	if err := codec.unmarshal(reqMsg, []byte(req.Body)); err != nil {
		return nil, fmt.Errorf("invalid request JSON: %w", err)
	}
	tSerialize := time.Since(tSerStart)

	stub := grpcdynamic.NewStubWithMessageFactory(conn, codec.factory)

	var respHeaders, respTrailers metadata.MD
	tRpcStart := time.Now()
	resp, err := stub.InvokeRpc(ctx, methodDesc, reqMsg,
		grpc.Header(&respHeaders),
		grpc.Trailer(&respTrailers),
	)
	tRPC := time.Since(tRpcStart)
	totalElapsed := time.Since(t0)
	elapsed := totalElapsed.Milliseconds()

	timing := &models.TimingDetail{
		ConnectMs:   float64(tConnect.Microseconds()) / 1000,
		SerializeMs: float64(tSerialize.Microseconds()) / 1000,
		RpcMs:       float64(tRPC.Microseconds()) / 1000,
		TotalMs:     float64(totalElapsed.Microseconds()) / 1000,
	}

	if err != nil {
		st, _ := status.FromError(err)
		return &models.GrpcResponse{
			Body:       "",
			Headers:    mdToEntries(respHeaders),
			Trailers:   mdToEntries(respTrailers),
			StatusCode: st.Code().String(),
			ElapsedMs:  elapsed,
			Error:      st.Message(),
			Timing:     timing,
		}, nil
	}

	respJSON, marshalErr := codec.marshal(resp)
	if marshalErr != nil {
		return nil, fmt.Errorf("failed to marshal response: %w", marshalErr)
	}

	return &models.GrpcResponse{
		Body:       string(respJSON),
		Headers:    mdToEntries(respHeaders),
		Trailers:   mdToEntries(respTrailers),
		StatusCode: "OK",
		ElapsedMs:  elapsed,
		Timing:     timing,
	}, nil
}

// Parse the complete batch first. A malformed item must not silently disappear
// or allow earlier messages to reach a server before reporting the error.
func streamMessages(ctx context.Context, codec dynamicJSONCodec, md *desc.MethodDescriptor, body string) ([]*dynamic.Message, error) {
	raw := bytes.TrimSpace([]byte(body))
	var items []json.RawMessage
	if md.IsClientStreaming() && len(raw) > 0 && raw[0] == '[' {
		if err := json.Unmarshal(raw, &items); err != nil {
			return nil, fmt.Errorf("invalid stream JSON: %w", err)
		}
		if len(items) == 0 {
			return nil, fmt.Errorf("stream requires at least one message")
		}
	} else {
		items = []json.RawMessage{raw}
	}
	messages := make([]*dynamic.Message, len(items))
	for i, data := range items {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if md.IsClientStreaming() && bytes.Equal(data, []byte("null")) {
			return nil, fmt.Errorf("invalid message [%d]: null", i)
		}
		messages[i] = codec.newMessage(md.GetInputType())
		if err := codec.unmarshal(messages[i], data); err != nil {
			return nil, fmt.Errorf("invalid message [%d]: %w", i, err)
		}
	}
	return messages, nil
}

func streamResult(start time.Time, err error) models.GrpcResponse {
	r := models.GrpcResponse{StatusCode: "OK", ElapsedMs: time.Since(start).Milliseconds()}
	if err != nil {
		st := status.Convert(err)
		if err == context.Canceled || err == context.DeadlineExceeded {
			st = status.FromContextError(err)
		}
		r.StatusCode, r.Error = st.Code().String(), st.Message()
	}
	return r
}

func (c *Caller) InvokeClientStream(req models.GrpcRequest) (*models.GrpcResponse, error) {
	return c.InvokeClientStreamContext(context.Background(), req)
}

func (c *Caller) InvokeClientStreamContext(parent context.Context, req models.GrpcRequest) (*models.GrpcResponse, error) {
	start := time.Now()
	ctx, cancel := requestContext(parent, req)
	defer cancel()
	md, err := c.findMethodDescriptor(req.ProjectID, req.ServiceName, req.MethodName)
	if err != nil {
		return nil, err
	}
	codec := c.dynamicCodec(req.ProjectID, md)
	messages, err := streamMessages(ctx, codec, md, req.Body)
	if err != nil {
		return nil, err
	}
	conn, err := dialWithConfig(ctx, req)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	stub := grpcdynamic.NewStubWithMessageFactory(conn, codec.factory)
	stream, err := stub.InvokeRpcClientStream(ctx, md)
	if err != nil {
		r := streamResult(start, err)
		return &r, nil
	}

	for _, msg := range messages {
		if err := stream.SendMsg(msg); err == io.EOF {
			// CloseAndReceive returns the actual server status.
			break
		} else if err != nil {
			r := streamResult(start, err)
			return &r, nil
		}
	}
	resp, err := stream.CloseAndReceive()
	r := streamResult(start, err)
	headers, _ := stream.Header()
	r.Headers, r.Trailers = mdToEntries(headers), mdToEntries(stream.Trailer())
	if err == nil {
		data, err := codec.marshal(resp)
		if err != nil {
			return nil, fmt.Errorf("failed to marshal response: %w", err)
		}
		r.Body = string(data)
	}
	return &r, nil
}

func (c *Caller) InvokeServerStream(req models.GrpcRequest, onMessage func(string), onDone func(models.GrpcResponse)) error {
	return c.InvokeServerStreamContext(context.Background(), req, onMessage, onDone)
}

func (c *Caller) InvokeServerStreamContext(ctx context.Context, req models.GrpcRequest, onMessage func(string), onDone func(models.GrpcResponse)) error {
	return c.invokeStream(ctx, req, false, onMessage, onDone)
}

func (c *Caller) InvokeBidiStream(req models.GrpcRequest, onMessage func(string), onDone func(models.GrpcResponse)) error {
	return c.InvokeBidiStreamContext(context.Background(), req, onMessage, onDone)
}

func (c *Caller) InvokeBidiStreamContext(ctx context.Context, req models.GrpcRequest, onMessage func(string), onDone func(models.GrpcResponse)) error {
	return c.invokeStream(ctx, req, true, onMessage, onDone)
}

type responseStream interface {
	RecvMsg() (proto.Message, error)
	Header() (metadata.MD, error)
	Trailer() metadata.MD
}

func (c *Caller) invokeStream(parent context.Context, req models.GrpcRequest, bidi bool, onMessage func(string), onDone func(models.GrpcResponse)) error {
	start := time.Now()
	md, err := c.findMethodDescriptor(req.ProjectID, req.ServiceName, req.MethodName)
	if err != nil {
		return err
	}
	ctx, cancel := requestContext(parent, req)
	codec := c.dynamicCodec(req.ProjectID, md)
	messages, err := streamMessages(ctx, codec, md, req.Body)
	if err != nil {
		cancel()
		return err
	}
	conn, err := dialWithConfig(ctx, req)
	if err != nil {
		cancel()
		return err
	}
	stub := grpcdynamic.NewStubWithMessageFactory(conn, codec.factory)
	go func() {
		defer conn.Close()
		defer cancel()
		if !bidi {
			stream, err := stub.InvokeRpcServerStream(ctx, md, messages[0])
			if err != nil {
				onDone(streamResult(start, err))
				return
			}
			onDone(receiveStream(start, codec, stream, onMessage))
			return
		}

		stream, err := stub.InvokeRpcBidiStream(ctx, md)
		if err != nil {
			onDone(streamResult(start, err))
			return
		}
		// Read while writing, otherwise both peers can exhaust their HTTP/2
		// flow-control windows. Cancel and join the sender on any receive exit.
		sent := make(chan error, 1)
		go func() {
			for _, msg := range messages {
				if err := stream.SendMsg(msg); err != nil {
					sent <- err
					if err != io.EOF {
						cancel()
					}
					return
				}
			}
			sent <- stream.CloseSend()
		}()
		r := receiveStream(start, codec, stream, onMessage)
		cancel()
		if err := <-sent; err != nil && err != io.EOF && r.StatusCode == "Canceled" && parent.Err() == nil {
			sendFailure := streamResult(start, err)
			r.StatusCode, r.Error = sendFailure.StatusCode, sendFailure.Error
		}
		onDone(r)
	}()
	return nil
}

func receiveStream(start time.Time, codec dynamicJSONCodec, stream responseStream, onMessage func(string)) models.GrpcResponse {
	var body strings.Builder
	var err error
	for {
		var msg proto.Message
		msg, err = stream.RecvMsg()
		if err != nil {
			if err == io.EOF {
				err = nil
			}
			break
		}
		var data []byte
		data, err = codec.marshal(msg)
		if err != nil {
			break
		}
		if body.Len() > 0 {
			body.WriteString("\n---\n")
		}
		body.Write(data)
		onMessage(string(data))
	}
	r := streamResult(start, err)
	headers, _ := stream.Header()
	r.Body, r.Headers, r.Trailers = body.String(), mdToEntries(headers), mdToEntries(stream.Trailer())
	return r
}
