package main

import (
	"fmt"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"os"
	"rpccall/internal/history"
)

func (a *App) StorageError() string { return a.storeError }
func (a *App) SaveEnvironmentSettings(id int64, name string, variables map[string]string, color string, isProduction bool) (*history.Environment, error) {
	if a.history == nil {
		return nil, fmt.Errorf("storage unavailable")
	}
	return a.history.SaveEnvironmentSettings(id, name, variables, color, isProduction)
}
func (a *App) SearchRequests(query string) ([]history.SavedRequest, error) {
	if a.history == nil {
		return nil, fmt.Errorf("storage unavailable")
	}
	return a.history.SearchRequests(query)
}
func (a *App) ReorderCollections(ids []int64) error {
	if a.history == nil {
		return fmt.Errorf("storage unavailable")
	}
	return a.history.ReorderCollections(ids)
}
func (a *App) ReorderRequests(collectionID int64, ids []int64) error {
	if a.history == nil {
		return fmt.Errorf("storage unavailable")
	}
	return a.history.ReorderRequests(collectionID, ids)
}
func (a *App) ExportCollectionReport(content, format string) (string, error) {
	if format != "html" && format != "json" {
		return "", fmt.Errorf("unsupported report format")
	}
	path, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{Title: "Export collection report", DefaultFilename: "RpcCall-report." + format, Filters: []runtime.FileFilter{{DisplayName: "Report", Pattern: "*." + format}}})
	if err != nil || path == "" {
		return "", err
	}
	if err = os.WriteFile(path, []byte(content), 0600); err != nil {
		return "", err
	}
	return path, nil
}
