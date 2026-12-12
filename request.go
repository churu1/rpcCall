package main

import (
	"context"
	"fmt"
	"regexp"
	"strings"

	"github.com/wailsapp/wails/v2/pkg/runtime"
	"rpccall/internal/history"
	"rpccall/internal/logger"
	"rpccall/internal/models"
)

var envVariable = regexp.MustCompile(`\{\{([^{}]+)\}\}`)

// Evaluate each template once. Replacement text, including dollar signs and
// nested braces, belongs to the variable and is never parsed as a template.
func resolveVariables(req *models.GrpcRequest, env *history.Environment) {
	expand := func(value string) string {
		if env == nil {
			return value
		}
		return envVariable.ReplaceAllStringFunc(value, func(match string) string {
			if v, ok := env.Variables[match[2:len(match)-2]]; ok {
				return v
			}
			return match
		})
	}
	req.Address = normalizeAddress(expand(req.Address))
	req.Body = expand(req.Body)
	req.Metadata = append([]models.MetadataEntry(nil), req.Metadata...)
	for i := range req.Metadata {
		req.Metadata[i].Value = expand(req.Metadata[i].Value)
	}
}

// PrepareRequest is also the preview. Validation, invocation and export consume
// this snapshot unchanged, even if the active environment switches afterwards.
func (a *App) PrepareRequest(req models.GrpcRequest) (models.GrpcRequest, error) {
	env, err := a.GetActiveEnvironment()
	if err != nil {
		return req, err
	}
	return a.prepareRequest(req, env)
}

func (a *App) prepareRequest(req models.GrpcRequest, env *history.Environment) (models.GrpcRequest, error) {
	req.EnvironmentID, req.IsProduction = 0, false
	if env != nil {
		req.EnvironmentID, req.IsProduction = env.ID, env.IsProduction
	}
	if req.TimeoutSec <= 0 {
		req.TimeoutSec = 30
	}
	target := models.GrpcRequest{Address: req.Address}
	resolveVariables(&target, env)
	if target.Address == "" || strings.Contains(target.Address, "{{") {
		return req, fmt.Errorf("未解析的目标地址 / Unresolved address: %s", target.Address)
	}
	profile, err := a.GetMetadataProfile(target.Address)
	if err != nil {
		return req, err
	}
	keys := map[string]bool{}
	var manual, combined []models.MetadataEntry
	for _, m := range req.Metadata {
		m.Key = strings.TrimSpace(m.Key)
		if m.Key != "" {
			manual = append(manual, m)
			keys[strings.ToLower(m.Key)] = true
		}
	}
	if profile != nil && profile.Enabled {
		for _, m := range profile.Metadata {
			m.Key = strings.TrimSpace(m.Key)
			if m.Key != "" && !keys[strings.ToLower(m.Key)] {
				combined = append(combined, m)
			}
		}
	}
	req.Metadata = append(combined, manual...)
	resolveVariables(&req, env)
	if req.TLSAddress != req.Address {
		settings, err := a.GetAddressTLSSettings(req.Address)
		if err != nil {
			return req, err
		}
		if settings != nil {
			req.UseTLS, req.CertPath, req.KeyPath, req.CaPath = settings.UseTLS, settings.CertPath, settings.KeyPath, settings.CaPath
		}
	}
	req.TLSAddress = req.Address
	return req, nil
}

func (a *App) beginCall(id string) (context.Context, func(), error) {
	a.callsMu.Lock()
	defer a.callsMu.Unlock()
	if id == "" || a.calls[id] != nil {
		return nil, nil, fmt.Errorf("missing or duplicate request ID")
	}
	if a.calls == nil {
		a.calls = make(map[string]context.CancelFunc)
	}
	ctx, cancel := context.WithCancel(a.ctx)
	a.calls[id] = cancel
	return ctx, func() {
		cancel()
		a.callsMu.Lock()
		delete(a.calls, id)
		a.callsMu.Unlock()
	}, nil
}

func (a *App) CancelRequest(id string) {
	a.callsMu.Lock()
	defer a.callsMu.Unlock()
	if cancel := a.calls[id]; cancel != nil {
		cancel()
	}
}

// Return the final result through the invoking promise. Only intermediate
// messages need Wails events, each scoped to one in-flight request.
func (a *App) InvokeRPC(req models.GrpcRequest, review CallReview) (*models.GrpcResponse, error) {
	env, err := a.GetActiveEnvironment()
	if err != nil {
		return nil, err
	}
	if err := review.check(env, []CallTarget{requestTarget(req)}); err != nil {
		return nil, err
	}
	if req.EnvironmentID != review.EnvironmentID || req.IsProduction != review.ConfirmedProduction {
		return nil, fmt.Errorf("request prepared under a different environment")
	}
	ctx, done, err := a.beginCall(req.RequestID)
	if err != nil {
		return nil, err
	}
	defer done()
	var resp *models.GrpcResponse
	switch req.MethodType {
	case models.MethodTypeUnary:
		resp, err = a.caller.InvokeUnaryContext(ctx, req)
	case models.MethodTypeClientStreaming:
		resp, err = a.caller.InvokeClientStreamContext(ctx, req)
	case models.MethodTypeServerStreaming, models.MethodTypeBidiStreaming:
		invoke := a.caller.InvokeServerStreamContext
		if req.MethodType == models.MethodTypeBidiStreaming {
			invoke = a.caller.InvokeBidiStreamContext
		}
		result := make(chan models.GrpcResponse, 1)
		err = invoke(ctx, req, func(msg string) {
			runtime.EventsEmit(a.ctx, "stream:message:"+req.RequestID, msg)
		}, func(r models.GrpcResponse) { result <- r })
		if err == nil {
			r := <-result
			resp = &r
		}
	default:
		return nil, fmt.Errorf("unknown RPC method type %q", req.MethodType)
	}
	if err != nil {
		resp = &models.GrpcResponse{Error: err.Error(), StatusCode: "ERROR"}
	}
	if resp == nil {
		return nil, fmt.Errorf("missing RPC result")
	}
	if ctx.Err() == context.Canceled {
		resp.StatusCode = "Canceled"
		resp.Error = ctx.Err().Error()
	}
	if a.history != nil {
		if saveErr := a.history.Save(req, *resp); saveErr != nil {
			logger.Error("save history: %v", saveErr)
		}
	}
	return resp, nil
}
