package grpc

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func writeTestProto(t *testing.T, dir, name, source string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("syntax = \"proto3\";\n"+source), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestExplicitProtoWinsOverSiblingAndImportPath(t *testing.T) {
	root := t.TempDir()
	a := writeTestProto(t, root, "a/lab.proto", "package first; service Lab {}")
	b := writeTestProto(t, root, "b/nested/lab.proto", "package second; service Other {}")
	parser := NewProtoParser()
	for _, tc := range []struct{ file, alternate, project, service string }{
		{a, b, "A", "first.Lab"}, {b, a, "B", "second.Other"},
	} {
		files, err := parser.ParseFilesWithProject(tc.project, []string{tc.file}, []string{filepath.Dir(tc.alternate)})
		if err != nil {
			t.Fatal(err)
		}
		if len(files) != 1 || files[0].Path != tc.file || len(files[0].Services) != 1 || files[0].Services[0].FullName != tc.service {
			t.Errorf("%s has wrong descriptor: %#v", tc.file, files)
		}
	}
	if _, err := parser.ParseFilesWithProject("C", []string{filepath.Join(root, "c/lab.proto")}, []string{filepath.Dir(a)}); err == nil {
		t.Error("missing explicit file unexpectedly replaced by a sibling")
	}
}

func TestDirectoryDoesNotShadowFilesWithSameBasename(t *testing.T) {
	root := t.TempDir()
	writeTestProto(t, root, "one/lab.proto", "package alpha; service A {}")
	writeTestProto(t, root, "two/lab.proto", "package beta; service B {}")
	files, err := NewProtoParser().ParseDirectoryWithProject("A", root)
	if err != nil || len(files) != 2 || files[0].Services[0].FullName != "alpha.A" || files[1].Services[0].FullName != "beta.B" {
		t.Fatalf("unexpected parsed files %#v, err=%v", files, err)
	}
}

func TestProtoImportsRespectOrderAndRelativeSuffix(t *testing.T) {
	root := t.TempDir()
	main := writeTestProto(t, root, "client/service.proto", `package local;
		import "contract.proto";
		import "v2/value.proto";
		service Service { rpc Send (chosen.Request) returns (correct.Response); }`)
	first := writeTestProto(t, root, "first/contract.proto", "package chosen; message Request {}")
	second := writeTestProto(t, root, "second/nested/contract.proto", "package other; message Request {}")
	writeTestProto(t, root, "first/vendor/v1/value.proto", "package wrong; message Response {}")
	writeTestProto(t, root, "first/vendor/v2/value.proto", "package correct; message Response {}")
	p := NewProtoParser()
	if _, err := p.ParseFilesWithProject("A", []string{main}, []string{filepath.Dir(first), filepath.Dir(second)}); err != nil {
		t.Fatalf("import did not honor order and suffix: %v", err)
	}
}

func TestParserConcurrentReadAndRefresh(t *testing.T) {
	root := t.TempDir()
	file := writeTestProto(t, root, "a/lab.proto", "package alpha; service Lab {}")
	p := NewProtoParser()
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 4; i++ {
				if _, err := p.ParseFilesWithProject("A", []string{file}, nil); err != nil {
					t.Error(err)
				}
				_ = p.ListFileDescriptorRefs("A")
				_ = collectAllParserFiles(p)
				_ = p.GetFileDescriptorsByProject("A", file)
				p.ClearProject("A")
			}
		}()
	}
	wg.Wait()
}

func TestProjectReplacementAndImportWarning(t *testing.T) {
	root := t.TempDir()
	a := writeTestProto(t, root, "a/lab.proto", "package a; service Old {}")
	b := writeTestProto(t, root, "b/lab.proto", `package b; import "common.proto";
		service Lab { rpc Echo (shared.Request) returns (shared.Request); }`)
	writeTestProto(t, root, "b/x/common.proto", "package shared; message Request {}")
	writeTestProto(t, root, "b/y/common.proto", "package unrelated; message Other {}")
	active, staged := NewProtoParser(), NewProtoParser()
	if _, err := active.ParseFilesWithProject("A", []string{a}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := staged.ParseFilesWithProject("A", []string{b}, nil); err != nil {
		t.Fatal(err)
	}
	active.ReplaceProject("A", staged)
	staged.ClearProject("A")
	refs := active.ListFileDescriptorRefs("A")
	if len(refs) != 1 || refs[0].Path != b || len(active.Warnings("A")) != 1 || len(active.Warnings("B")) != 0 {
		t.Errorf("unexpected project state %#v warnings %v", refs, active.Warnings("A"))
	}
	active.ClearProject("A")
	if len(active.Warnings("A")) != 0 {
		t.Error("stale warnings after clear")
	}
}

func TestSiblingSourceIsolation(t *testing.T) {
	root := t.TempDir()
	parser := NewProtoParser()
	for _, name := range []string{"alpha", "beta"} {
		writeTestProto(t, root, name+"/lab.proto", "package "+name+"; service Lab {}")
	}
	for i := 0; i < 100; i++ {
		name := []string{"alpha", "beta"}[i%2]
		dir := filepath.Join(root, name)
		files, err := parser.ParseFilesWithProject(name, []string{filepath.Join(dir, "lab.proto")}, []string{dir})
		if err != nil || len(files) != 1 || len(files[0].Services) != 1 || files[0].Services[0].FullName != name+".Lab" {
			t.Fatalf("iteration %d: %v %v", i, files, err)
		}
	}
}

func TestWarnOnConflictingImplicitDirectories(t *testing.T) {
	root := t.TempDir()
	writeTestProto(t, root, "api/lab.proto", `package lab; import "common.proto";
	service Test { rpc Echo (x.Request) returns (x.Request); }`)
	writeTestProto(t, root, "x/common.proto", "package x; message Request {}")
	writeTestProto(t, root, "y/common.proto", "package y; message Request {}")
	parser := NewProtoParser()
	files, err := parser.ParseDirectoryWithProject("A", root)
	if err != nil || len(files) != 3 || len(parser.Warnings("A")) == 0 {
		t.Fatalf("missing conflict warning or files: %v err=%v warnings=%v", files, err, parser.Warnings("A"))
	}
}
