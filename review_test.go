package main

import (
	"testing"

	"rpccall/internal/history"
	"rpccall/internal/models"
)

func TestCallReviewRequiresCurrentEnvironmentAndEveryTarget(t *testing.T) {
	a := testApp(t)
	const host = "127.0.0.1:1"
	env, err := a.history.SaveEnvironmentSettings(0, "Local guard", map[string]string{"host": host}, "", true)
	if err != nil {
		t.Fatal(err)
	}
	if err := a.history.SetActiveEnvironment(env.ID); err != nil {
		t.Fatal(err)
	}
	target := CallTarget{ProjectID: "lab", Address: host, ServiceName: "local.Test", MethodName: "Echo"}
	valid := CallReview{EnvironmentID: env.ID, ConfirmedProduction: true, Targets: []CallTarget{target}}
	if err := valid.check(env, []CallTarget{target}); err != nil {
		t.Fatal(err)
	}
	req := models.GrpcRequest{RequestID: "local", EnvironmentID: env.ID, IsProduction: true, Address: host, ProjectID: "lab", ServiceName: "local.Test", MethodName: "Echo"}
	// No caller or reflection client is installed. Every rejection must precede I/O.
	for _, review := range []CallReview{{}, {EnvironmentID: env.ID, Targets: valid.Targets}, {ConfirmedProduction: true, Targets: valid.Targets},
		{EnvironmentID: env.ID, ConfirmedProduction: true}, {EnvironmentID: env.ID, ConfirmedProduction: true, Targets: []CallTarget{target, target}}} {
		if _, err := a.InvokeRPC(req, review); err == nil {
			t.Fatal("unexpected acceptance", review)
		}
	}
	step := models.ChainStep{Address: "{{host}}", ProjectID: "lab", ServiceName: "local.Test", MethodName: "Echo"}
	other := step
	other.MethodName = "Changed"
	two := valid
	two.Targets = []CallTarget{target, target}
	if _, err := a.InvokeChain("chain", []models.ChainStep{step, other}, two); err == nil {
		t.Fatal("first step started before checking remaining steps")
	}
	profile, err := a.history.SaveMetadataProfile(history.MetadataProfile{Address: host, Name: "local", Enabled: true, Metadata: []models.MetadataEntry{{Key: "x-lab", Value: "old"}},
		SourceRequest: models.MetadataSourceRequest{Address: "{{host}}", ProjectID: "lab", ServiceName: step.ServiceName, MethodName: "Changed"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.RefreshMetadataProfileByID(profile.ID, valid); err == nil {
		t.Fatal("changed source accepted")
	}
	if _, err := a.RefreshMetadataProfile(host, valid); err == nil {
		t.Fatal("changed legacy source accepted")
	}
	if _, err := a.ListServicesViaReflection("lab", host, CallReview{}); err == nil {
		t.Fatal("unreviewed reflection")
	}
	if err := a.history.SetActiveEnvironment(0); err != nil {
		t.Fatal(err)
	}
	if _, err := a.InvokeRPC(req, valid); err == nil {
		t.Fatal("old review survived environment switch")
	}
	if err := (CallReview{Targets: []CallTarget{target}}).check(nil, []CallTarget{target}); err != nil {
		t.Fatal(err)
	}
}
