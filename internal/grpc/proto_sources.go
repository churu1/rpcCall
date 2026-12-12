package grpc

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/jhump/protoreflect/desc/protoparse"

	"rpccall/internal/logger"
)

// Use one resolver for the original import name. Combining ImportPaths and
// Accessor makes protoparse pass a guessed absolute path to the accessor,
// losing the distinction between an explicit file and a missing dependency.
type protoSources struct {
	paths, names    []string
	explicit        map[string]string
	dirs            []string
	index, siblings func() map[string][]string
	mu              sync.Mutex
	warnings        []string
}

func newProtoSources(files, imports []string) (*protoSources, error) {
	s := &protoSources{explicit: make(map[string]string)}
	seenDirs := make(map[string]bool)
	addDir := func(dir string) {
		if !seenDirs[dir] {
			seenDirs[dir] = true
			s.dirs = append(s.dirs, dir)
		}
	}
	for _, dir := range imports {
		abs, err := filepath.Abs(dir)
		if err != nil {
			return nil, err
		}
		addDir(abs)
	}
	roots := s.dirs
	seenFiles := make(map[string]bool)
	for _, file := range files {
		abs, err := filepath.Abs(file)
		if err != nil {
			return nil, err
		}
		if seenFiles[abs] {
			continue
		}
		seenFiles[abs] = true
		name := ""
		for _, root := range roots {
			if rel, err := filepath.Rel(root, abs); err == nil && filepath.IsLocal(rel) {
				name = rel
				break
			}
		}
		// Treat nested directories of a selected root as fallback candidates.
		// Promoting every directory to an import root hides basename conflicts.
		if name == "" {
			addDir(filepath.Dir(abs))
			name = filepath.Base(abs)
		}
		if first, duplicate := s.explicit[name]; duplicate {
			s.warn(fmt.Sprintf("duplicate %q: imports use %s, loading %s separately", name, first, abs))
			name = abs
		}
		s.paths = append(s.paths, file)
		s.names = append(s.names, name)
		s.explicit[name] = abs
	}

	// Only walk trees if exact matching fails. Legacy repositories sometimes
	// keep shared imports next to the selected root, outside the project.
	s.index = sync.OnceValue(func() map[string][]string { return buildFileIndex(s.dirs) })
	s.siblings = sync.OnceValue(func() map[string][]string {
		var dirs []string
		for _, root := range roots {
			parent := filepath.Dir(root)
			entries, _ := os.ReadDir(parent)
			for _, entry := range entries {
				path := filepath.Join(parent, entry.Name())
				if entry.IsDir() && !strings.HasPrefix(entry.Name(), ".") && !seenDirs[path] {
					seenDirs[path] = true
					dirs = append(dirs, path)
				}
			}
		}
		return buildFileIndex(dirs)
	})
	return s, nil
}

func (s *protoSources) warn(message string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !slices.Contains(s.warnings, message) {
		s.warnings = append(s.warnings, message)
		logger.Info("proto: %s", message)
	}
}

func (s *protoSources) parser() protoparse.Parser {
	return protoparse.Parser{IncludeSourceCodeInfo: true, Accessor: s.open}
}

func (s *protoSources) open(name string) (io.ReadCloser, error) {
	if file, ok := s.explicit[name]; ok {
		return os.Open(file)
	}
	if strings.HasPrefix(name, "google/protobuf/") || !filepath.IsLocal(name) {
		return nil, os.ErrNotExist
	}
	for _, dir := range s.dirs {
		f, err := os.Open(filepath.Join(dir, name))
		if !os.IsNotExist(err) {
			return f, err
		}
	}
	matches := matchingImports(s.index(), name)
	external := len(matches) == 0
	if external {
		matches = matchingImports(s.siblings(), name)
	}
	if len(matches) == 0 {
		return nil, os.ErrNotExist
	}
	if len(matches) > 1 || external {
		s.warn(fmt.Sprintf("import %q: using %s (%d fallback matches)", name, matches[0], len(matches)))
	}
	return os.Open(matches[0])
}

func matchingImports(index map[string][]string, name string) []string {
	candidates := index[filepath.Base(name)]
	var matches []string
	for _, path := range candidates {
		if strings.HasSuffix(path, string(filepath.Separator)+name) {
			matches = append(matches, path)
		}
	}
	if len(matches) == 0 {
		return candidates
	}
	return matches
}

func buildFileIndex(dirs []string) map[string][]string {
	index := make(map[string][]string)
	visited := make(map[string]bool)
	for _, dir := range dirs {
		_ = filepath.WalkDir(dir, func(path string, info os.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if info.IsDir() {
				if visited[path] {
					return filepath.SkipDir
				}
				visited[path] = true
			} else if filepath.Ext(path) == ".proto" {
				index[info.Name()] = append(index[info.Name()], path)
			}
			return nil
		})
	}
	return index
}
