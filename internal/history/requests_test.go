package history

import (
	"reflect"
	"testing"

	"rpccall/internal/models"
)

func TestRenameProtoProjectPreservesReferences(t *testing.T) {
	s := newTestStore(t)
	project, err := s.CreateProtoProject("Original")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateProtoProject("Other"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveProtoSource(project.ID, "file", "/sample.proto", nil); err != nil {
		t.Fatal(err)
	}
	c, err := s.SaveCollection("Saved")
	if err != nil {
		t.Fatal(err)
	}
	saved := saveTestRequest(t, s, SavedRequest{CollectionID: c.ID, Name: "Echo", ProjectID: project.ID})
	if err := s.Save(models.GrpcRequest{ProjectID: project.ID}, models.GrpcResponse{}); err != nil {
		t.Fatal(err)
	}
	want := *project
	want.Name = "新名字"
	for _, name := range []string{"  新名字  ", "新名字"} {
		got, err := s.RenameProtoProject(project.ID, name)
		if err != nil || got == nil || *got != want {
			t.Fatalf("rename = %+v, %v, want %+v", got, err, want)
		}
	}
	for _, tc := range [][2]string{{project.ID, " "}, {project.ID, " Other "}, {" ", "Name"}, {"missing", "Name"}} {
		if _, err := s.RenameProtoProject(tc[0], tc[1]); err == nil {
			t.Fatalf("accepted invalid rename %q", tc)
		}
	}
	projects, err := s.ListProtoProjects()
	if err != nil || len(projects) != 2 || (projects[0] != want && projects[1] != want) {
		t.Fatalf("stored projects = %+v, %v", projects, err)
	}
	if next, err := s.CreateProtoProject("Original"); err != nil || next == nil || next.ID == project.ID {
		t.Fatalf("reusing the old name must allocate another ID: %+v, %v", next, err)
	}
	if sources, err := s.ListProtoSources(project.ID); err != nil || len(sources) != 1 || sources[0].Path != "/sample.proto" {
		t.Fatalf("sources = %+v, %v", sources, err)
	}
	if rows, err := s.ListRequests(c.ID); err != nil || len(rows) != 1 || rows[0] != saved {
		t.Fatalf("saved requests = %+v, %v", rows, err)
	}
	if detail, err := s.GetDetail(1); err != nil || detail == nil || detail.ProjectID != project.ID {
		t.Fatalf("history = %+v, %v", detail, err)
	}
}

func TestDeleteCollectionsRequiresReviewedMembershipAndRollsBack(t *testing.T) {
	s := newTestStore(t)
	for _, name := range []string{"Empty", "Samples", "Keep"} {
		if _, err := s.SaveCollection(name); err != nil {
			t.Fatal(err)
		}
	}
	list := func() []Collection {
		rows, err := s.ListCollections()
		if err != nil {
			t.Fatal(err)
		}
		return rows
	}
	empty := list()
	removed := saveTestRequest(t, s, SavedRequest{CollectionID: empty[1].ID, Name: "First"})
	kept := saveTestRequest(t, s, SavedRequest{CollectionID: empty[2].ID, Name: "Safe"})
	old := list()
	if err := s.DeleteRequest(removed.ID); err != nil {
		t.Fatal(err)
	}
	replaced := saveTestRequest(t, s, SavedRequest{CollectionID: empty[1].ID, Name: "Replaced"})
	current := list()
	renamed := current[1]
	renamed.Name = "Old name"
	for _, selection := range [][]Collection{
		nil, {current[0], current[0]}, {current[0], {ID: 999}},
		empty[:2], old[:2], {current[0], renamed},
	} {
		if err := s.DeleteCollections(selection); err == nil {
			t.Fatalf("accepted stale or invalid selection: %+v", selection)
		}
		if !reflect.DeepEqual(current, list()) {
			t.Fatal("partially removed a selection")
		}
	}
	if rows, err := s.ListRequests(current[1].ID); err != nil || len(rows) != 1 || rows[0].ID != replaced.ID {
		t.Fatalf("changed request lost: %+v %v", rows, err)
	}
	if err := s.DeleteCollections(current[:2]); err != nil {
		t.Fatal(err)
	}
	if got := list(); !reflect.DeepEqual(got, current[2:]) {
		t.Fatalf("wrong survivors: %+v", got)
	}
	if got, err := s.ListRequests(current[1].ID); err != nil || len(got) != 0 {
		t.Fatalf("orphan: %+v %v", got, err)
	}
	if got, err := s.ListRequests(current[2].ID); err != nil || !reflect.DeepEqual(got, []SavedRequest{kept}) {
		t.Fatalf("unrelated request changed: %+v %v", got, err)
	}
}

func TestHistoryPreservesRequestContext(t *testing.T) {
	s := newTestStore(t)
	request := models.GrpcRequest{
		ProjectID: "lab-a", Address: "127.0.0.1:11001", ServiceName: "Lab", MethodName: "Echo",
		MethodType: models.MethodTypeServerStreaming, TimeoutSec: 7, UseTLS: true, CertPath: "lab.crt",
		Body: "{}", Metadata: []models.MetadataEntry{{Key: "x-profile", Value: "a"}},
	}
	if err := s.Save(request, models.GrpcResponse{StatusCode: "Canceled", Error: "stopped"}); err != nil {
		t.Fatal(err)
	}
	d, err := s.GetDetail(1)
	if err != nil {
		t.Fatal(err)
	}
	if d.MethodType != "server_streaming" || d.TimeoutSec != 7 || d.ProjectID != "lab-a" || d.Address != request.Address ||
		!d.UseTLS || d.CertPath != "lab.crt" || !reflect.DeepEqual(d.RequestMetadata, request.Metadata) || d.StatusCode != "Canceled" {
		t.Fatalf("incomplete history replay: %+v", d)
	}
}

func TestEnvironmentSettingsAndActiveSelection(t *testing.T) {
	s := newTestStore(t)
	vars := map[string]string{"host": "127.0.0.1:11001"}
	e, err := s.SaveEnvironmentSettings(0, "local", vars, "#ff0000", true)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SetActiveEnvironment(e.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateEnvironment(e.ID, "Local", map[string]string{"a": "b"}); err != nil {
		t.Fatal(err)
	}
	current, err := s.GetActiveEnvironment()
	if err != nil || current == nil || current.Name != "Local" || !current.IsProduction || current.Color != "#ff0000" || current.Variables["a"] != "b" {
		t.Fatalf("old API dropped settings: %+v, %v", current, err)
	}
	if err := s.SetActiveEnvironment(e.ID + 1); err == nil {
		t.Fatal("selected unknown environment")
	}
	changed, err := s.SaveEnvironmentSettings(e.ID, "edited", vars, "#abcdef", false)
	if err != nil || changed == nil || !changed.IsActive || changed.CreatedAt != e.CreatedAt {
		t.Fatalf("active state lost: %+v, %v", changed, err)
	}
	envs, err := s.ListEnvironments()
	if err != nil || len(envs) != 1 || !reflect.DeepEqual(envs[0], *changed) || envs[0].Color != "#abcdef" || envs[0].IsProduction {
		t.Fatalf("updated environment = %+v, %v", envs, err)
	}
	if err := s.SetActiveEnvironment(0); err != nil {
		t.Fatal(err)
	}
	if current, err = s.GetActiveEnvironment(); err != nil || current != nil {
		t.Fatalf("deactivate = %+v, %v", current, err)
	}
}

func saveTestRequest(t *testing.T, s *Store, req SavedRequest) SavedRequest {
	t.Helper()
	saved, err := s.SaveRequest(req)
	if err != nil {
		t.Fatal(err)
	}
	return *saved
}

func TestCollectionUpdateSearchMoveAndCopy(t *testing.T) {
	s := newTestStore(t)
	a, err := s.SaveCollection("First")
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.SaveCollection("Second")
	if err != nil {
		t.Fatal(err)
	}
	r := saveTestRequest(t, s, SavedRequest{
		CollectionID: a.ID, Name: "测试_%", ServiceName: "test.Lab", MethodName: "Echo",
		MethodType: "server_streaming", ProjectID: "lab-a", TimeoutSec: 7, Address: "{{host}}",
		UseTLS: true, CertPath: "lab.crt", KeyPath: "private.key", CaPath: "ca.crt", TLSAddress: "127.0.0.1:11001",
		RequestBody: "{}", Metadata: `[{"key":"x-lab","value":"a"}]`, Assertions: `[{"kind":"status","value":"OK"}]`,
	})
	extra := saveTestRequest(t, s, SavedRequest{CollectionID: b.ID, Name: "additional"})
	for _, q := range []string{"测试", "_%", "LAB", "eCho", "lab/echo", "first"} {
		got, err := s.SearchRequests(q)
		if err != nil || len(got) != 1 || got[0] != r {
			t.Fatalf("search %q = %+v, %v", q, got, err)
		}
	}
	r.Name = "revised"
	r.TimeoutSec = 10
	r.CollectionID = b.ID
	before := r
	r.CreatedAt = "ignored"
	updated := saveTestRequest(t, s, r)
	if updated != before {
		t.Fatalf("update returned %+v, want %+v", updated, before)
	}
	stale := updated
	stale.ID = 100
	if _, err := s.SaveRequest(stale); err == nil {
		t.Fatal("stale request recreated")
	}
	stale = updated
	stale.CollectionID = 100
	if _, err := s.SaveRequest(stale); err == nil {
		t.Fatal("move to deleted collection succeeded")
	}
	r.ID = 0
	copy := saveTestRequest(t, s, r)
	if copy.ID == updated.ID {
		t.Fatal("copy overwrote original")
	}
	cols, err := s.ListCollections()
	if err != nil || len(cols) != 2 || cols[0].RequestCount != 0 || cols[1].RequestCount != 3 {
		t.Fatalf("counts %+v, %v", cols, err)
	}
	reqs, err := s.ListRequests(b.ID)
	if err != nil || !reflect.DeepEqual(reqs, []SavedRequest{extra, updated, copy}) {
		t.Fatalf("requests %+v, %v", reqs, err)
	}
}

func TestReorderIsAtomicAndScoped(t *testing.T) {
	s := newTestStore(t)
	a, err := s.SaveCollection("first")
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.SaveCollection("second")
	if err != nil {
		t.Fatal(err)
	}
	x := saveTestRequest(t, s, SavedRequest{CollectionID: a.ID, Name: "x"})
	y := saveTestRequest(t, s, SavedRequest{CollectionID: a.ID, Name: "y"})
	z := saveTestRequest(t, s, SavedRequest{CollectionID: b.ID, Name: "z"})
	if err := s.ReorderCollections([]int64{b.ID, a.ID}); err != nil {
		t.Fatal(err)
	}
	if err := s.ReorderRequests(a.ID, []int64{y.ID, x.ID}); err != nil {
		t.Fatal(err)
	}
	if err := s.ReorderCollections([]int64{a.ID, a.ID}); err == nil {
		t.Fatal("duplicate collection accepted")
	}
	for _, ids := range [][]int64{{x.ID}, {x.ID, x.ID}, {x.ID, z.ID}, {x.ID, 999}} {
		if err := s.ReorderRequests(a.ID, ids); err == nil {
			t.Fatalf("invalid reorder accepted: %v", ids)
		}
	}
	if _, err := s.SaveCollection("third"); err != nil {
		t.Fatal(err)
	}
	w := saveTestRequest(t, s, SavedRequest{CollectionID: a.ID, Name: "w"})
	cols, err := s.ListCollections()
	if err != nil || len(cols) != 3 || cols[0].ID != b.ID || cols[1].ID != a.ID {
		t.Fatalf("collections %+v, %v", cols, err)
	}
	x.Name = "X"
	x = saveTestRequest(t, s, x)
	reqs, err := s.ListRequests(a.ID)
	if err != nil || !reflect.DeepEqual(reqs, []SavedRequest{y, x, w}) {
		t.Fatalf("requests %+v, %v", reqs, err)
	}
	if err := s.DeleteCollection(a.ID); err != nil {
		t.Fatal(err)
	}
	checkInt(t, s.db, "SELECT COUNT(*) FROM saved_requests", 1)
}

func TestDeleteProtoSourcesIsAtomicWithinProject(t *testing.T) {
	s := newTestStore(t)
	first, err := s.SaveProtoSource("sample", "directory", "/lab", nil)
	if err != nil {
		t.Fatal(err)
	}
	other, err := s.SaveProtoSource("other", "directory", "/lab", nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, targets := range [][]SavedProtoSource{nil, {*first, *other}, {*first, *first}, {{ID: first.ID, ProjectID: "sample", SourceType: "directory", Path: "/stale"}}} {
		if err := s.DeleteProtoSources("sample", targets); err == nil {
			t.Fatal("incorrect removal", targets)
		}
	}
	if err := s.DeleteProtoSources("sample", []SavedProtoSource{*first}); err != nil {
		t.Fatal(err)
	}
	if rows, err := s.ListProtoSources("sample"); err != nil || len(rows) != 0 {
		t.Fatal(rows, err)
	}
	if rows, err := s.ListProtoSources("other"); err != nil || len(rows) != 1 {
		t.Fatal(rows, err)
	}
}

func TestHistoryReviewKeepsLaterEntriesAndOtherProjects(t *testing.T) {
	s := newTestStore(t)
	save := func(project string) {
		t.Helper()
		if err := s.Save(models.GrpcRequest{ProjectID: project, ServiceName: "lab.Test", MethodName: "Call"}, models.GrpcResponse{StatusCode: "OK"}); err != nil {
			t.Fatal(err)
		}
	}
	save("a")
	save("b")
	save("a")
	list, err := s.List(500)
	if err != nil || len(list) != 3 || list[0].ProjectID != "a" || list[1].ProjectID != "b" {
		t.Fatal(list, err)
	}
	save("a")
	for _, ids := range [][]int64{nil, {list[0].ID, 0}, make([]int64, maxRetainedHistoryEntries+1)} {
		if s.DeleteHistoryEntries(ids) == nil {
			t.Fatal("invalid removal")
		}
	}
	if err := s.DeleteHistoryEntries([]int64{list[0].ID, list[2].ID}); err != nil {
		t.Fatal(err)
	}
	kept, err := s.List(500)
	if err != nil || len(kept) != 2 || kept[0].ID <= list[0].ID || kept[1] != list[1] {
		t.Fatal(kept, err)
	}
}
