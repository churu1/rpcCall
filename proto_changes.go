package main

import (
	"crypto/sha256"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"rpccall/internal/history"
)

type ProtoStatus struct {
	Changed  bool     `json:"changed"`
	Warnings []string `json:"warnings"`
}

// Stat only the active project's inputs. WalkDir never follows directory symlinks.
func protoFingerprint(sources []history.SavedProtoSource) (string, error) {
	h := sha256.New()
	add := func(path string) error {
		info, err := os.Stat(path)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		fmt.Fprintf(h, "%q:%d:%d\n", path, info.Size(), info.ModTime().UnixNano())
		return nil
	}
	for _, src := range sources {
		if src.SourceType == "file" {
			if err := add(src.Path); err != nil {
				return "", err
			}
			continue
		}
		err := filepath.WalkDir(src.Path, func(path string, d fs.DirEntry, err error) error {
			if os.IsNotExist(err) {
				return nil
			}
			if err != nil {
				return err
			}
			if !d.IsDir() && filepath.Ext(path) == ".proto" {
				return add(path)
			}
			return nil
		})
		if err != nil {
			return "", err
		}
	}
	return fmt.Sprintf("%x", h.Sum(nil)), nil
}

func (a *App) rememberSources(projectID string) {
	sources, err := a.ListProtoSources(projectID)
	if err != nil {
		return
	}
	hash, err := protoFingerprint(sources)
	if err != nil {
		return
	}
	a.protoMu.Lock()
	defer a.protoMu.Unlock()
	if a.protoVersions == nil {
		a.protoVersions = map[string]string{}
	}
	a.protoVersions[projectID] = hash
}

func (a *App) CheckProtoChanges(projectID string) (ProtoStatus, error) {
	sources, err := a.ListProtoSources(projectID)
	if err != nil {
		return ProtoStatus{}, err
	}
	hash, err := protoFingerprint(sources)
	if err != nil {
		return ProtoStatus{}, err
	}
	a.protoMu.Lock()
	version := a.protoVersions[projectID]
	a.protoMu.Unlock()
	return ProtoStatus{Changed: version != "" && version != hash, Warnings: a.parser.Warnings(projectID)}, nil
}
