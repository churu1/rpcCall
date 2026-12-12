package grpc

import (
	"testing"

	"rpccall/internal/models"
)

func streamingCaller(t *testing.T) *Caller {
	t.Helper()
	file := writeTestProto(t, t.TempDir(), "lab.proto", `package lab;
	message Data { string text = 1; repeated int32 values = 2; bytes blob = 3; }
	service Lab {
		rpc Echo (Data) returns (Data);
		rpc Watch (Data) returns (stream Data);
		rpc Upload (stream Data) returns (Data);
		rpc Chat (stream Data) returns (stream Data);
	}`)
	c := NewCaller()
	if _, err := c.parser.ParseFilesWithProject("A", []string{file}, nil); err != nil {
		t.Fatal(err)
	}
	return c
}

func TestStreamValidation(t *testing.T) {
	c := streamingCaller(t)
	req := models.GrpcRequest{ProjectID: "A", ServiceName: "lab.Lab"}
	for _, method := range []string{"Upload", "Chat"} {
		req.MethodName = method
		for _, good := range []string{`{"text":"a"}`, `[{"text":"a"},{"text":"b"}]`} {
			req.Body = good
			if errs := c.ValidateRequestJSON(req); len(errs) > 0 {
				t.Errorf("%s: %s unexpected error %#v", method, good, errs)
			}
		}
		for _, tc := range []struct {
			body, path string
			line       int
		}{
			{"[]", "$", 1},
			{"[{},null]", "[1]", 1},
			{"[{},42]", "[1]", 1},
			{`[
				{"text":"ok"},
				{"text":17}
			]`, "[1].text", 3},
			{`[{},{"values":[2,"invalid"]}]`, "[1].values[1]", 1},
			{`[{},
				{"blob":"??"}]`, "[1]", 2},
		} {
			req.Body = tc.body
			errs := c.ValidateRequestJSON(req)
			if len(errs) != 1 || errs[0].Path != tc.path || errs[0].Line != tc.line {
				t.Errorf("%s: %s expected %s on line %d, got %#v", method, tc.body, tc.path, tc.line, errs)
			}
		}
	}
	for _, method := range []string{"Watch", "Echo"} {
		req.Body = "[{}]"
		req.MethodName = method
		if errs := c.ValidateRequestJSON(req); len(errs) == 0 || errs[0].Path != "$" {
			t.Errorf("%s array should fail validation at root, got %#v", method, errs)
		}
	}
}
