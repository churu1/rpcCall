package main

import (
	"fmt"
	"slices"
	"strings"

	"rpccall/internal/history"
	"rpccall/internal/models"
)

// CallReview binds a UI decision to an environment and the ordered destinations
// actually used by the Go caller. It contains no request body or credentials.
type CallReview struct {
	EnvironmentID       int64        `json:"environmentId"`
	ConfirmedProduction bool         `json:"confirmedProduction"`
	Targets             []CallTarget `json:"targets"`
}

type CallTarget struct {
	ProjectID   string `json:"projectId"`
	Address     string `json:"address"`
	ServiceName string `json:"serviceName"`
	MethodName  string `json:"methodName"`
}

func requestTarget(req models.GrpcRequest) CallTarget {
	return CallTarget{ProjectID: req.ProjectID, Address: req.Address, ServiceName: req.ServiceName, MethodName: req.MethodName}
}

func (review CallReview) check(env *history.Environment, actual []CallTarget) error {
	var id int64
	if env != nil {
		id = env.ID
	}
	if id != review.EnvironmentID || (env != nil && env.IsProduction) != review.ConfirmedProduction {
		return fmt.Errorf("环境或生产确认已变更，请重试 / Environment or confirmation changed. Retry the request.")
	}
	if len(actual) == 0 || !slices.Equal(review.Targets, actual) {
		return fmt.Errorf("调用目标已变更，请重试 / Call destination changed. Retry the request.")
	}
	for _, target := range actual {
		if target.Address == "" || strings.Contains(target.Address, "{{") {
			return fmt.Errorf("未解析的目标地址 / Unresolved address")
		}
	}
	return nil
}
