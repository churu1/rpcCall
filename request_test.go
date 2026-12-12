package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	grpclib "rpccall/internal/grpc"
	"rpccall/internal/history"
	"rpccall/internal/models"
)

func testApp(t *testing.T) *App {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	db, err := history.NewStore()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return &App{ctx: context.Background(), history: db}
}

func TestPrepareRequestUsesEffectiveAddress(t *testing.T) {
	a := testApp(t)
	const host = "127.0.0.1:61402"
	e, err := a.history.SaveEnvironment("one", map[string]string{"host": host, "key": "a$1", "var": "{{host}}"})
	if err != nil {
		t.Fatal(err)
	}
	if err = a.history.SetActiveEnvironment(e.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = a.history.SaveMetadataProfile(history.MetadataProfile{Address: host, Enabled: true, Metadata: []models.MetadataEntry{{Key: "x-lab", Value: "{{key}}"}, {Key: "x-extra", Value: "default"}}}); err != nil {
		t.Fatal(err)
	}
	if _, err = a.history.SaveAddressTLSSettings(history.AddressTLSSettings{Address: host, UseTLS: true, CaPath: "ca-A"}); err != nil {
		t.Fatal(err)
	}
	original := models.GrpcRequest{Address: " {{host}} ", Body: "{{var}}", TimeoutSec: 7, Metadata: []models.MetadataEntry{{Key: " X-Extra ", Value: "{{key}}"}}}
	got, err := a.PrepareRequest(original)
	if err != nil || got.Address != host || got.Body != "{{host}}" || len(got.Metadata) != 2 || got.Metadata[0].Value != "a$1" || got.Metadata[1].Value != "a$1" || !got.UseTLS || got.CaPath != "ca-A" || got.TimeoutSec != 7 {
		t.Fatalf("%+v, %v", got, err)
	}
	if original.Metadata[0].Value != "{{key}}" {
		t.Fatal("mutated caller")
	}
	if err = a.history.UpdateEnvironment(e.ID, "two", map[string]string{"host": "127.0.0.1:61403"}); err != nil {
		t.Fatal(err)
	}
	other, err := a.PrepareRequest(original)
	if err != nil || other.Address == host || other.UseTLS || len(other.Metadata) != 1 || other.CaPath != "" {
		t.Fatalf("leaked config %+v %v", other, err)
	}
	if _, err = a.PrepareRequest(models.GrpcRequest{Address: "{{missing}}"}); err == nil {
		t.Fatal("accepted unresolved host")
	}
}

func TestCancelIsolatedAndReusable(t *testing.T) {
	a := &App{ctx: context.Background()}
	first, done, err := a.beginCall("a")
	if err != nil {
		t.Fatal(err)
	}
	second, finish, err := a.beginCall("b")
	if err != nil {
		t.Fatal(err)
	}
	defer finish()
	if _, _, err = a.beginCall("a"); err == nil {
		t.Fatal("duplicate id accepted")
	}
	a.CancelRequest("a")
	if first.Err() != context.Canceled || second.Err() != nil {
		t.Fatal("incorrect cancellation")
	}
	done()
	_, free, err := a.beginCall("a")
	if err != nil {
		t.Fatal(err)
	}
	free()
}

func TestProtoSnapshot(t *testing.T) {
	d := t.TempDir()
	sources := []history.SavedProtoSource{{SourceType: "directory", Path: d}}
	empty, err := protoFingerprint(sources)
	if err != nil {
		t.Fatal(err)
	}
	f := filepath.Join(d, "a.proto")
	if err := os.WriteFile(f, []byte("syntax"), 0600); err != nil {
		t.Fatal(err)
	}
	added, _ := protoFingerprint(sources)
	if err := os.WriteFile(f, []byte("longer content"), 0600); err != nil {
		t.Fatal(err)
	}
	changed, _ := protoFingerprint(sources)
	if err := os.Remove(f); err != nil {
		t.Fatal(err)
	}
	removed, _ := protoFingerprint(sources)
	if empty == added || added == changed || removed != empty {
		t.Fatal("proto changes missed")
	}
}

func TestReloadPublishesOnlyParsedProject(t *testing.T) {
	a := testApp(t)
	a.parser = grpclib.NewProtoParser()
	d := t.TempDir()
	const data = `syntax="proto3"; package test; message Msg{} service Service{rpc Echo(Msg)returns(Msg);}`
	file := filepath.Join(d, "one.proto")
	if err := os.WriteFile(file, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	p, err := a.history.CreateProtoProject("test")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.history.SaveProtoSource(p.ID, "directory", d, nil); err != nil {
		t.Fatal(err)
	}
	files, err := a.LoadSavedProtos(p.ID)
	if err != nil || len(files) != 1 {
		t.Fatalf("initial load: %v %v", files, err)
	}
	if err := os.WriteFile(file, []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = a.LoadSavedProtos(p.ID); err == nil {
		t.Fatal("broken project accepted")
	}
	if len(a.parser.GetAllFileDescriptorsByProject(p.ID)) != 1 {
		t.Fatal("failed reload dropped old project")
	}
	if state, err := a.CheckProtoChanges(p.ID); err != nil || !state.Changed {
		t.Fatalf("lost notice: %+v %v", state, err)
	}
	if err = os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if _, err = a.LoadSavedProtos(p.ID); err != nil {
		t.Fatal(err)
	}
	if len(a.parser.GetAllFileDescriptorsByProject(p.ID)) != 0 {
		t.Fatal("deleted service still cached")
	}
	if state, err := a.CheckProtoChanges(p.ID); err != nil || state.Changed {
		t.Fatalf("stale notice: %+v %v", state, err)
	}
}

func TestBenchmarkRejectsChangedEnvironment(t *testing.T) {
	a := testApp(t)
	req, err := a.PrepareRequest(models.GrpcRequest{Address: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	env, err := a.history.SaveEnvironmentSettings(0, "loopback", nil, "", true)
	if err != nil {
		t.Fatal(err)
	}
	if err = a.history.SetActiveEnvironment(env.ID); err != nil {
		t.Fatal(err)
	}
	if err = a.StartBenchmark(req, models.BenchmarkConfig{}); err == nil || a.benchmarkCancel != nil {
		t.Fatal("stale preview should be rejected before scheduling")
	}
}
