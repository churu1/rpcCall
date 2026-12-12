package history

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"rpccall/internal/models"
)

const (
	maxRetainedHistoryEntries = 500
	defaultHistoryListLimit   = 500
	defaultAddressPrefKey     = "default_address"
)

type Store struct {
	db *sql.DB
}

func NewStore() (*Store, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		configDir = os.TempDir()
	}
	dbDir := filepath.Join(configDir, "RpcCall")
	if err := os.MkdirAll(dbDir, 0755); err != nil {
		return nil, fmt.Errorf("failed to create config dir: %w", err)
	}

	dbPath := filepath.Join(dbDir, "history.db")
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("failed to open database: %w", err)
	}

	// Serialize writes, including history saves from concurrent requests.
	db.SetMaxOpenConns(1)
	if err := migrateDatabase(db, dbPath); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("failed to initialize history database: %w", err)
	}

	return &Store{db: db}, nil
}

func migrateLegacySchema(db *sql.Tx) error {
	_, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS history (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp TEXT NOT NULL,
			address TEXT NOT NULL,
			service_name TEXT NOT NULL,
			method_name TEXT NOT NULL,
			request_body TEXT NOT NULL,
			request_metadata TEXT NOT NULL DEFAULT '[]',
			response_body TEXT NOT NULL DEFAULT '',
			response_headers TEXT NOT NULL DEFAULT '[]',
			response_trailers TEXT NOT NULL DEFAULT '[]',
			status_code TEXT NOT NULL DEFAULT '',
			elapsed_ms INTEGER NOT NULL DEFAULT 0,
			error_msg TEXT NOT NULL DEFAULT '',
			use_tls INTEGER NOT NULL DEFAULT 0,
			cert_path TEXT NOT NULL DEFAULT '',
			key_path TEXT NOT NULL DEFAULT '',
			ca_path TEXT NOT NULL DEFAULT ''
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS saved_addresses (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			address TEXT NOT NULL UNIQUE,
			created_at TEXT NOT NULL
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS proto_projects (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL UNIQUE,
			created_at TEXT NOT NULL
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(createProtoSources)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS environments (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			variables TEXT NOT NULL DEFAULT '{}',
			is_active INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS app_preferences (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS collections (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			created_at TEXT NOT NULL
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS saved_requests (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			collection_id INTEGER NOT NULL DEFAULT 0,
			name TEXT NOT NULL,
			address TEXT NOT NULL DEFAULT '',
			service_name TEXT NOT NULL DEFAULT '',
			method_name TEXT NOT NULL DEFAULT '',
			method_type TEXT NOT NULL DEFAULT 'unary',
			request_body TEXT NOT NULL DEFAULT '{}',
			metadata TEXT NOT NULL DEFAULT '[]',
			use_tls INTEGER NOT NULL DEFAULT 0,
			cert_path TEXT NOT NULL DEFAULT '',
			key_path TEXT NOT NULL DEFAULT '',
			ca_path TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS benchmark_history (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			address TEXT NOT NULL,
			service_name TEXT NOT NULL,
			method_name TEXT NOT NULL,
			config_json TEXT NOT NULL,
			result_json TEXT NOT NULL,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS chain_templates (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			steps_json TEXT NOT NULL,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(createMetadataProfiles)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS decode_history (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			project_id TEXT NOT NULL DEFAULT '',
			project_name TEXT NOT NULL DEFAULT '',
			service_name TEXT NOT NULL DEFAULT '',
			method_name TEXT NOT NULL DEFAULT '',
			target TEXT NOT NULL DEFAULT 'input',
			message_type TEXT NOT NULL DEFAULT '',
			input_encoding TEXT NOT NULL DEFAULT 'auto',
			detected_encoding TEXT NOT NULL DEFAULT '',
			payload_text TEXT NOT NULL DEFAULT '',
			payload_size INTEGER NOT NULL DEFAULT 0,
			result_json TEXT NOT NULL DEFAULT '',
			success INTEGER NOT NULL DEFAULT 0,
			error_code TEXT NOT NULL DEFAULT '',
			error_msg TEXT NOT NULL DEFAULT '',
			elapsed_ms INTEGER NOT NULL DEFAULT 0,
			nested_hits INTEGER NOT NULL DEFAULT 0,
			nested_rules_json TEXT NOT NULL DEFAULT '[]',
			warnings_json TEXT NOT NULL DEFAULT '[]'
		)
	`)
	if err != nil {
		return err
	}
	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS decode_templates (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			project_id TEXT NOT NULL DEFAULT '',
			project_name TEXT NOT NULL DEFAULT '',
			name TEXT NOT NULL DEFAULT '',
			message_type TEXT NOT NULL DEFAULT '',
			encoding TEXT NOT NULL DEFAULT 'auto',
			batch_mode INTEGER NOT NULL DEFAULT 0,
			payload_text TEXT NOT NULL DEFAULT '',
			nested_rules_json TEXT NOT NULL DEFAULT '[]'
		)
	`)
	if err != nil {
		return err
	}

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS address_tls_settings (
			address TEXT PRIMARY KEY,
			use_tls INTEGER NOT NULL DEFAULT 0,
			cert_path TEXT NOT NULL DEFAULT '',
			key_path TEXT NOT NULL DEFAULT '',
			ca_path TEXT NOT NULL DEFAULT '',
			updated_at TEXT NOT NULL
		)
	`)
	if err != nil {
		return err
	}

	if err := upgradeLegacyTables(db); err != nil {
		return err
	}
	// Older releases did not have project_id. Only index it after upgrading both tables.
	_, err = db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_decode_history_created_at ON decode_history(created_at DESC);
		CREATE INDEX IF NOT EXISTS idx_decode_history_service_method ON decode_history(service_name, method_name);
		CREATE INDEX IF NOT EXISTS idx_decode_history_project_id ON decode_history(project_id);
		CREATE INDEX IF NOT EXISTS idx_decode_templates_project_id ON decode_templates(project_id);
		CREATE INDEX IF NOT EXISTS idx_decode_templates_updated_at ON decode_templates(updated_at DESC);
		CREATE INDEX IF NOT EXISTS idx_proto_sources_project_id ON saved_proto_sources(project_id);
	`)
	return err
}

func (s *Store) Save(req models.GrpcRequest, resp models.GrpcResponse) error {
	metadataJSON, err := json.Marshal(req.Metadata)
	if err != nil {
		metadataJSON = []byte("[]")
	}
	headersJSON, err := json.Marshal(resp.Headers)
	if err != nil {
		headersJSON = []byte("[]")
	}
	trailersJSON, err := json.Marshal(resp.Trailers)
	if err != nil {
		trailersJSON = []byte("[]")
	}
	useTLS := 0
	if req.UseTLS {
		useTLS = 1
	}

	_, err = s.db.Exec(`
		INSERT INTO history (timestamp, address, service_name, method_name,
			request_body, request_metadata, response_body, response_headers,
			response_trailers, status_code, elapsed_ms, error_msg,
			use_tls, cert_path, key_path, ca_path, project_id, method_type, timeout_sec)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`,
		time.Now().Format(time.RFC3339),
		req.Address,
		req.ServiceName,
		req.MethodName,
		req.Body,
		string(metadataJSON),
		resp.Body,
		string(headersJSON),
		string(trailersJSON),
		resp.StatusCode,
		resp.ElapsedMs,
		resp.Error,
		useTLS,
		req.CertPath,
		req.KeyPath,
		req.CaPath,
		req.ProjectID,
		req.MethodType,
		req.TimeoutSec,
	)
	if err != nil {
		return err
	}
	return s.trimRetainedEntries("history", "id")
}

func (s *Store) trimRetainedEntries(table, orderColumn string) error {
	_, err := s.db.Exec(fmt.Sprintf(`
		DELETE FROM %s
		WHERE id IN (
			SELECT id FROM %s
			ORDER BY %s DESC
			LIMIT -1 OFFSET ?
		)
	`, table, table, orderColumn), maxRetainedHistoryEntries)
	return err
}

type HistoryEntry struct {
	ProjectID   string `json:"projectId"`
	ID          int64  `json:"id"`
	Timestamp   string `json:"timestamp"`
	Address     string `json:"address"`
	ServiceName string `json:"serviceName"`
	MethodName  string `json:"methodName"`
	StatusCode  string `json:"statusCode"`
	ElapsedMs   int64  `json:"elapsedMs"`
	Error       string `json:"error,omitempty"`
}

type HistoryDetail struct {
	HistoryEntry
	MethodType       string                 `json:"methodType"`
	TimeoutSec       int                    `json:"timeoutSec"`
	RequestBody      string                 `json:"requestBody"`
	RequestMetadata  []models.MetadataEntry `json:"requestMetadata"`
	ResponseBody     string                 `json:"responseBody"`
	ResponseHeaders  []models.MetadataEntry `json:"responseHeaders"`
	ResponseTrailers []models.MetadataEntry `json:"responseTrailers"`
	UseTLS           bool                   `json:"useTls"`
	CertPath         string                 `json:"certPath"`
	KeyPath          string                 `json:"keyPath"`
	CaPath           string                 `json:"caPath"`
}

func (s *Store) List(limit int) ([]HistoryEntry, error) {
	if limit <= 0 {
		limit = defaultHistoryListLimit
	}

	rows, err := s.db.Query(`
		SELECT id, timestamp, address, service_name, method_name,
			status_code, elapsed_ms, error_msg, COALESCE(project_id, '')
		FROM history
		ORDER BY id DESC
		LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var entries []HistoryEntry
	for rows.Next() {
		var e HistoryEntry
		if err := rows.Scan(&e.ID, &e.Timestamp, &e.Address, &e.ServiceName,
			&e.MethodName, &e.StatusCode, &e.ElapsedMs, &e.Error, &e.ProjectID); err != nil {
			return nil, err
		}
		entries = append(entries, e)
	}
	return entries, rows.Err()
}

func (s *Store) GetDetail(id int64) (*HistoryDetail, error) {
	row := s.db.QueryRow(`
		SELECT id, timestamp, address, service_name, method_name,
			request_body, request_metadata, response_body, response_headers,
			response_trailers, status_code, elapsed_ms, error_msg,
			use_tls, cert_path, key_path, ca_path, project_id, method_type, timeout_sec
		FROM history WHERE id = ?
	`, id)

	var d HistoryDetail
	var reqMeta, respHeaders, respTrailers string
	var useTLS int
	err := row.Scan(&d.ID, &d.Timestamp, &d.Address, &d.ServiceName,
		&d.MethodName, &d.RequestBody, &reqMeta, &d.ResponseBody,
		&respHeaders, &respTrailers, &d.StatusCode, &d.ElapsedMs, &d.Error,
		&useTLS, &d.CertPath, &d.KeyPath, &d.CaPath, &d.ProjectID, &d.MethodType, &d.TimeoutSec)
	if err != nil {
		return nil, err
	}
	d.UseTLS = useTLS == 1

	json.Unmarshal([]byte(reqMeta), &d.RequestMetadata)
	json.Unmarshal([]byte(respHeaders), &d.ResponseHeaders)
	json.Unmarshal([]byte(respTrailers), &d.ResponseTrailers)

	return &d, nil
}

func (s *Store) Delete(id int64) error {
	_, err := s.db.Exec("DELETE FROM history WHERE id = ?", id)
	return err
}

// DeleteHistoryEntries only touches the rows shown at the time of review.
// The history retention limit bounds the number of SQL parameters.
func (s *Store) DeleteHistoryEntries(ids []int64) error {
	if len(ids) == 0 || len(ids) > maxRetainedHistoryEntries {
		return fmt.Errorf("invalid history selection")
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		if id <= 0 {
			return fmt.Errorf("invalid history id")
		}
		args[i] = id
	}
	marks := strings.Repeat("?,", len(ids)-1) + "?"
	_, err := s.db.Exec("DELETE FROM history WHERE id IN ("+marks+")", args...)
	return err
}

func (s *Store) ClearAll() error {
	_, err := s.db.Exec("DELETE FROM history")
	return err
}

// --- Saved Addresses ---

type SavedAddress struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Address   string `json:"address"`
	CreatedAt string `json:"createdAt"`
}

func (s *Store) SaveAddress(name, address string) (*SavedAddress, error) {
	address = strings.Join(strings.Fields(address), "")
	if address == "" {
		return nil, fmt.Errorf("address cannot be empty")
	}
	if name == "" {
		name = address
	}
	now := time.Now().Format(time.RFC3339)
	result, err := s.db.Exec(`
		INSERT INTO saved_addresses (name, address, created_at)
		VALUES (?, ?, ?)
		ON CONFLICT(address) DO UPDATE SET name = excluded.name
	`, name, address, now)
	if err != nil {
		return nil, err
	}
	id, _ := result.LastInsertId()
	if id == 0 {
		row := s.db.QueryRow("SELECT id FROM saved_addresses WHERE address = ?", address)
		row.Scan(&id)
	}
	return &SavedAddress{ID: id, Name: name, Address: address, CreatedAt: now}, nil
}

func (s *Store) ListAddresses() ([]SavedAddress, error) {
	rows, err := s.db.Query(`
		SELECT id, name, address, created_at
		FROM saved_addresses ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var addrs []SavedAddress
	for rows.Next() {
		var a SavedAddress
		if err := rows.Scan(&a.ID, &a.Name, &a.Address, &a.CreatedAt); err != nil {
			continue
		}
		addrs = append(addrs, a)
	}
	return addrs, nil
}

func (s *Store) UpdateAddress(id int64, name, address string) error {
	if address == "" {
		return fmt.Errorf("address cannot be empty")
	}
	if name == "" {
		name = address
	}
	_, err := s.db.Exec("UPDATE saved_addresses SET name = ?, address = ? WHERE id = ?", name, address, id)
	return err
}

func (s *Store) DeleteAddress(id int64) error {
	_, err := s.db.Exec("DELETE FROM saved_addresses WHERE id = ?", id)
	return err
}

// --- App Preferences ---

func (s *Store) GetPreference(key string) (string, error) {
	key = strings.TrimSpace(key)
	if key == "" {
		return "", fmt.Errorf("preference key cannot be empty")
	}

	var value string
	err := s.db.QueryRow("SELECT value FROM app_preferences WHERE key = ?", key).Scan(&value)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return value, nil
}

func (s *Store) SetPreference(key, value string) error {
	key = strings.TrimSpace(key)
	if key == "" {
		return fmt.Errorf("preference key cannot be empty")
	}

	now := time.Now().Format(time.RFC3339)
	_, err := s.db.Exec(`
		INSERT INTO app_preferences (key, value, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
	`, key, value, now)
	return err
}

func (s *Store) DeletePreference(key string) error {
	key = strings.TrimSpace(key)
	if key == "" {
		return fmt.Errorf("preference key cannot be empty")
	}
	_, err := s.db.Exec("DELETE FROM app_preferences WHERE key = ?", key)
	return err
}

func (s *Store) GetDefaultAddress() (string, error) {
	return s.GetPreference(defaultAddressPrefKey)
}

func (s *Store) SetDefaultAddress(address string) error {
	address = strings.Join(strings.Fields(address), "")
	if address == "" {
		return fmt.Errorf("address cannot be empty")
	}
	return s.SetPreference(defaultAddressPrefKey, address)
}

func (s *Store) ClearDefaultAddress() error {
	return s.DeletePreference(defaultAddressPrefKey)
}

// --- Address TLS Settings ---

type AddressTLSSettings struct {
	Address  string `json:"address"`
	UseTLS   bool   `json:"useTls"`
	CertPath string `json:"certPath"`
	KeyPath  string `json:"keyPath"`
	CaPath   string `json:"caPath"`
}

func (s *Store) GetAddressTLSSettings(address string) (*AddressTLSSettings, error) {
	address = strings.TrimSpace(address)
	if address == "" {
		return nil, fmt.Errorf("address cannot be empty")
	}

	var useTLS int
	var settings AddressTLSSettings
	settings.Address = address
	err := s.db.QueryRow(`
		SELECT use_tls, cert_path, key_path, ca_path
		FROM address_tls_settings
		WHERE address = ?
	`, address).Scan(&useTLS, &settings.CertPath, &settings.KeyPath, &settings.CaPath)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	settings.UseTLS = useTLS == 1
	return &settings, nil
}

func (s *Store) SaveAddressTLSSettings(settings AddressTLSSettings) (*AddressTLSSettings, error) {
	settings.Address = strings.TrimSpace(settings.Address)
	if settings.Address == "" {
		return nil, fmt.Errorf("address cannot be empty")
	}

	useTLS := 0
	if settings.UseTLS {
		useTLS = 1
	}
	now := time.Now().Format(time.RFC3339)
	_, err := s.db.Exec(`
		INSERT INTO address_tls_settings (address, use_tls, cert_path, key_path, ca_path, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(address) DO UPDATE SET
			use_tls = excluded.use_tls,
			cert_path = excluded.cert_path,
			key_path = excluded.key_path,
			ca_path = excluded.ca_path,
			updated_at = excluded.updated_at
	`, settings.Address, useTLS, settings.CertPath, settings.KeyPath, settings.CaPath, now)
	if err != nil {
		return nil, err
	}
	return &settings, nil
}

// --- Saved Proto Sources ---

type SavedProtoSource struct {
	ID          int64    `json:"id"`
	ProjectID   string   `json:"projectId"`
	SourceType  string   `json:"sourceType"`
	Path        string   `json:"path"`
	ImportPaths []string `json:"importPaths"`
	CreatedAt   string   `json:"createdAt"`
}

type ProtoProject struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt string `json:"createdAt"`
}

func normalizeProjectID(name string) string {
	name = strings.TrimSpace(strings.ToLower(name))
	if name == "" {
		name = "project"
	}
	name = strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '-'
	}, name)
	return strings.Trim(name, "-")
}

func (s *Store) ListProtoProjects() ([]ProtoProject, error) {
	rows, err := s.db.Query(`
		SELECT id, name, created_at
		FROM proto_projects
		ORDER BY created_at ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var projects []ProtoProject
	for rows.Next() {
		var p ProtoProject
		if err := rows.Scan(&p.ID, &p.Name, &p.CreatedAt); err != nil {
			continue
		}
		projects = append(projects, p)
	}
	return projects, nil
}

func (s *Store) CreateProtoProject(name string) (*ProtoProject, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("project name cannot be empty")
	}
	baseID := normalizeProjectID(name)
	if baseID == "" {
		baseID = "project"
	}
	id := baseID
	now := time.Now().Format(time.RFC3339)
	for i := 0; i < 100; i++ {
		if i > 0 {
			id = fmt.Sprintf("%s-%d", baseID, i+1)
		}
		_, err := s.db.Exec(`
			INSERT INTO proto_projects (id, name, created_at)
			VALUES (?, ?, ?)
		`, id, name, now)
		if err == nil {
			return &ProtoProject{ID: id, Name: name, CreatedAt: now}, nil
		}
		if !strings.Contains(strings.ToLower(err.Error()), "constraint") {
			return nil, err
		}
	}
	return nil, fmt.Errorf("failed to allocate project id for %s", name)
}

// RenameProtoProject keeps the ID used by saved sources, requests and history.
func (s *Store) RenameProtoProject(projectID, name string) (*ProtoProject, error) {
	projectID = strings.TrimSpace(projectID)
	name = strings.TrimSpace(name)
	if projectID == "" || name == "" {
		return nil, fmt.Errorf("project id and name are required")
	}
	var project ProtoProject
	err := s.db.QueryRow(`
		UPDATE proto_projects SET name = ? WHERE id = ?
		RETURNING id, name, created_at
	`, name, projectID).Scan(&project.ID, &project.Name, &project.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("project not found")
	}
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed: proto_projects.name") {
			return nil, fmt.Errorf("project name already exists")
		}
		return nil, err
	}
	return &project, nil
}

func (s *Store) UpsertProtoProject(id, name string) (*ProtoProject, error) {
	id = strings.TrimSpace(id)
	name = strings.TrimSpace(name)
	if id == "" && name == "" {
		return nil, fmt.Errorf("project id/name cannot both be empty")
	}
	if id == "" {
		return s.CreateProtoProject(name)
	}
	if name == "" {
		name = id
	}

	now := time.Now().Format(time.RFC3339)
	_, err := s.db.Exec(`
		INSERT INTO proto_projects (id, name, created_at)
		VALUES (?, ?, ?)
	`, id, name, now)
	if err == nil {
		return &ProtoProject{ID: id, Name: name, CreatedAt: now}, nil
	}
	if !strings.Contains(strings.ToLower(err.Error()), "constraint") {
		return nil, err
	}

	var existing ProtoProject
	if rowErr := s.db.QueryRow(`
		SELECT id, name, created_at
		FROM proto_projects
		WHERE id = ?
	`, id).Scan(&existing.ID, &existing.Name, &existing.CreatedAt); rowErr == nil {
		return &existing, nil
	}
	if rowErr := s.db.QueryRow(`
		SELECT id, name, created_at
		FROM proto_projects
		WHERE name = ?
	`, name).Scan(&existing.ID, &existing.Name, &existing.CreatedAt); rowErr == nil {
		return &existing, nil
	}
	return nil, err
}

func (s *Store) DeleteProtoProject(projectID string) error {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return fmt.Errorf("project id cannot be empty")
	}
	_, err := s.db.Exec("DELETE FROM proto_projects WHERE id = ?", projectID)
	return err
}

func (s *Store) SaveProtoSource(projectID, sourceType, path string, importPaths []string) (*SavedProtoSource, error) {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return nil, fmt.Errorf("project id cannot be empty")
	}
	if path == "" {
		return nil, fmt.Errorf("path cannot be empty")
	}
	ipJSON, _ := json.Marshal(importPaths)
	now := time.Now().Format(time.RFC3339)
	result, err := s.db.Exec(`
		INSERT INTO saved_proto_sources (project_id, source_type, path, import_paths, created_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(project_id, path) DO UPDATE
		SET project_id = excluded.project_id, source_type = excluded.source_type, import_paths = excluded.import_paths
	`, projectID, sourceType, path, string(ipJSON), now)
	if err != nil {
		return nil, err
	}
	id, _ := result.LastInsertId()
	if id == 0 {
		row := s.db.QueryRow("SELECT id FROM saved_proto_sources WHERE path = ? AND project_id = ?", path, projectID)
		row.Scan(&id)
	}
	return &SavedProtoSource{
		ID:          id,
		ProjectID:   projectID,
		SourceType:  sourceType,
		Path:        path,
		ImportPaths: importPaths,
		CreatedAt:   now,
	}, nil
}

func (s *Store) ListProtoSources(projectID string) ([]SavedProtoSource, error) {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return nil, fmt.Errorf("project id cannot be empty")
	}
	rows, err := s.db.Query(`
		SELECT id, project_id, source_type, path, import_paths, created_at
		FROM saved_proto_sources
		WHERE project_id = ?
		ORDER BY created_at ASC
	`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var sources []SavedProtoSource
	for rows.Next() {
		var src SavedProtoSource
		var ipJSON string
		if err := rows.Scan(&src.ID, &src.ProjectID, &src.SourceType, &src.Path, &ipJSON, &src.CreatedAt); err != nil {
			continue
		}
		json.Unmarshal([]byte(ipJSON), &src.ImportPaths)
		sources = append(sources, src)
	}
	return sources, nil
}

// DeleteProtoSources checks the reviewed identities and removes them together.
func (s *Store) DeleteProtoSources(projectID string, reviewed []SavedProtoSource) error {
	if projectID == "" || len(reviewed) == 0 {
		return fmt.Errorf("project and sources are required")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, src := range reviewed {
		if src.ProjectID != projectID {
			return fmt.Errorf("source belongs to another project")
		}
		result, err := tx.Exec("DELETE FROM saved_proto_sources WHERE project_id=? AND id=? AND source_type=? AND path=?", projectID, src.ID, src.SourceType, src.Path)
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n != 1 {
			return fmt.Errorf("source changed: %s", src.Path)
		}
	}
	return tx.Commit()
}

func (s *Store) DeleteProtoSource(id int64) error {
	_, err := s.db.Exec("DELETE FROM saved_proto_sources WHERE id = ?", id)
	return err
}

func (s *Store) ClearProtoSources(projectID string) error {
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return fmt.Errorf("project id cannot be empty")
	}
	_, err := s.db.Exec("DELETE FROM saved_proto_sources WHERE project_id = ?", projectID)
	return err
}

func (s *Store) ListAllProtoSources() ([]SavedProtoSource, error) {
	rows, err := s.db.Query(`
		SELECT id, project_id, source_type, path, import_paths, created_at
		FROM saved_proto_sources
		ORDER BY created_at ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var sources []SavedProtoSource
	for rows.Next() {
		var src SavedProtoSource
		var ipJSON string
		if err := rows.Scan(&src.ID, &src.ProjectID, &src.SourceType, &src.Path, &ipJSON, &src.CreatedAt); err != nil {
			continue
		}
		json.Unmarshal([]byte(ipJSON), &src.ImportPaths)
		sources = append(sources, src)
	}
	return sources, nil
}

// --- Address Metadata Profiles ---

type MetadataProfile struct {
	ID            int64                        `json:"id"`
	Address       string                       `json:"address"`
	Name          string                       `json:"name"`
	Metadata      []models.MetadataEntry       `json:"metadata"`
	Mappings      []models.MetadataMapping     `json:"mappings"`
	SourceRequest models.MetadataSourceRequest `json:"sourceRequest"`
	Enabled       bool                         `json:"enabled"`
	CreatedAt     string                       `json:"createdAt"`
	UpdatedAt     string                       `json:"updatedAt"`
}

func (s *Store) SaveMetadataProfile(profile MetadataProfile) (*MetadataProfile, error) {
	profile.Address = strings.TrimSpace(profile.Address)
	profile.Name = strings.TrimSpace(profile.Name)
	if profile.Address == "" {
		return nil, fmt.Errorf("address cannot be empty")
	}
	if profile.Name == "" {
		profile.Name = "Default"
	}
	if len(profile.Metadata) == 0 {
		return nil, fmt.Errorf("metadata cannot be empty")
	}
	metadataJSON, err := json.Marshal(profile.Metadata)
	if err != nil {
		return nil, err
	}
	mappingsJSON, err := json.Marshal(profile.Mappings)
	if err != nil {
		return nil, err
	}
	sourceJSON, err := json.Marshal(profile.SourceRequest)
	if err != nil {
		return nil, err
	}

	now := time.Now().Format(time.RFC3339)
	enabled := 0
	if profile.Enabled {
		enabled = 1
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var existingID int64
	if profile.ID > 0 {
		_ = tx.QueryRow(`SELECT id, created_at FROM metadata_profiles WHERE id = ?`, profile.ID).Scan(&existingID, &profile.CreatedAt)
	} else {
		_ = tx.QueryRow(`SELECT id, created_at FROM metadata_profiles WHERE address = ? AND name = ?`, profile.Address, profile.Name).Scan(&existingID, &profile.CreatedAt)
	}
	if existingID == 0 {
		var count int
		if err := tx.QueryRow(`SELECT COUNT(1) FROM metadata_profiles WHERE address = ?`, profile.Address).Scan(&count); err != nil {
			return nil, err
		}
		if count >= 10 {
			return nil, fmt.Errorf("metadata profile limit reached for this address")
		}
	}
	if profile.Enabled {
		if _, err := tx.Exec(`UPDATE metadata_profiles SET enabled = 0 WHERE address = ?`, profile.Address); err != nil {
			return nil, err
		}
	}

	if existingID > 0 {
		_, err = tx.Exec(`
			UPDATE metadata_profiles
			SET address = ?, name = ?, metadata_json = ?, mappings_json = ?, source_request_json = ?, enabled = ?, updated_at = ?
			WHERE id = ?
		`, profile.Address, profile.Name, string(metadataJSON), string(mappingsJSON), string(sourceJSON), enabled, now, existingID)
		profile.ID = existingID
	} else {
		result, err := tx.Exec(`
			INSERT INTO metadata_profiles (address, name, metadata_json, mappings_json, source_request_json, enabled, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		`, profile.Address, profile.Name, string(metadataJSON), string(mappingsJSON), string(sourceJSON), enabled, now, now)
		if err != nil {
			return nil, err
		}
		profile.ID, _ = result.LastInsertId()
		profile.CreatedAt = now
	}
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	profile.UpdatedAt = now
	return &profile, nil
}

func (s *Store) GetMetadataProfile(address string) (*MetadataProfile, error) {
	address = strings.TrimSpace(address)
	if address == "" {
		return nil, nil
	}
	row := s.db.QueryRow(`
		SELECT id, address, name, metadata_json, mappings_json, source_request_json, enabled, created_at, updated_at
		FROM metadata_profiles
		WHERE address = ? AND enabled = 1
		ORDER BY updated_at DESC
		LIMIT 1
	`, address)

	var profile MetadataProfile
	var metadataJSON, mappingsJSON, sourceJSON string
	var enabled int
	if err := row.Scan(&profile.ID, &profile.Address, &profile.Name, &metadataJSON, &mappingsJSON, &sourceJSON, &enabled, &profile.CreatedAt, &profile.UpdatedAt); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, err
	}
	_ = json.Unmarshal([]byte(metadataJSON), &profile.Metadata)
	_ = json.Unmarshal([]byte(mappingsJSON), &profile.Mappings)
	_ = json.Unmarshal([]byte(sourceJSON), &profile.SourceRequest)
	profile.Enabled = enabled == 1
	return &profile, nil
}

func (s *Store) GetMetadataProfileByID(id int64) (*MetadataProfile, error) {
	row := s.db.QueryRow(`
		SELECT id, address, name, metadata_json, mappings_json, source_request_json, enabled, created_at, updated_at
		FROM metadata_profiles
		WHERE id = ?
	`, id)
	var profile MetadataProfile
	var metadataJSON, mappingsJSON, sourceJSON string
	var enabled int
	if err := row.Scan(&profile.ID, &profile.Address, &profile.Name, &metadataJSON, &mappingsJSON, &sourceJSON, &enabled, &profile.CreatedAt, &profile.UpdatedAt); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, err
	}
	_ = json.Unmarshal([]byte(metadataJSON), &profile.Metadata)
	_ = json.Unmarshal([]byte(mappingsJSON), &profile.Mappings)
	_ = json.Unmarshal([]byte(sourceJSON), &profile.SourceRequest)
	profile.Enabled = enabled == 1
	return &profile, nil
}

func (s *Store) ListMetadataProfiles() ([]MetadataProfile, error) {
	rows, err := s.db.Query(`
		SELECT id, address, name, metadata_json, mappings_json, source_request_json, enabled, created_at, updated_at
		FROM metadata_profiles
		ORDER BY updated_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var profiles []MetadataProfile
	for rows.Next() {
		var profile MetadataProfile
		var metadataJSON, mappingsJSON, sourceJSON string
		var enabled int
		if err := rows.Scan(&profile.ID, &profile.Address, &profile.Name, &metadataJSON, &mappingsJSON, &sourceJSON, &enabled, &profile.CreatedAt, &profile.UpdatedAt); err != nil {
			continue
		}
		_ = json.Unmarshal([]byte(metadataJSON), &profile.Metadata)
		_ = json.Unmarshal([]byte(mappingsJSON), &profile.Mappings)
		_ = json.Unmarshal([]byte(sourceJSON), &profile.SourceRequest)
		profile.Enabled = enabled == 1
		profiles = append(profiles, profile)
	}
	return profiles, nil
}

func (s *Store) ListMetadataProfilesByAddress(address string) ([]MetadataProfile, error) {
	address = strings.TrimSpace(address)
	if address == "" {
		return nil, nil
	}
	rows, err := s.db.Query(`
		SELECT id, address, name, metadata_json, mappings_json, source_request_json, enabled, created_at, updated_at
		FROM metadata_profiles
		WHERE address = ?
		ORDER BY enabled DESC, updated_at DESC
	`, address)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var profiles []MetadataProfile
	for rows.Next() {
		var profile MetadataProfile
		var metadataJSON, mappingsJSON, sourceJSON string
		var enabled int
		if err := rows.Scan(&profile.ID, &profile.Address, &profile.Name, &metadataJSON, &mappingsJSON, &sourceJSON, &enabled, &profile.CreatedAt, &profile.UpdatedAt); err != nil {
			continue
		}
		_ = json.Unmarshal([]byte(metadataJSON), &profile.Metadata)
		_ = json.Unmarshal([]byte(mappingsJSON), &profile.Mappings)
		_ = json.Unmarshal([]byte(sourceJSON), &profile.SourceRequest)
		profile.Enabled = enabled == 1
		profiles = append(profiles, profile)
	}
	return profiles, nil
}

func (s *Store) SetMetadataProfileEnabled(address string, enabled bool) error {
	address = strings.TrimSpace(address)
	if enabled {
		var id int64
		err := s.db.QueryRow(`SELECT id FROM metadata_profiles WHERE address = ? ORDER BY updated_at DESC LIMIT 1`, address).Scan(&id)
		if err == sql.ErrNoRows {
			return nil
		}
		if err != nil {
			return err
		}
		return s.SetMetadataProfileEnabledByID(id, true)
	}
	_, err := s.db.Exec(`UPDATE metadata_profiles SET enabled = 0, updated_at = ? WHERE address = ?`, time.Now().Format(time.RFC3339), address)
	return err
}

func (s *Store) SetMetadataProfileEnabledByID(id int64, enabled bool) error {
	profile, err := s.GetMetadataProfileByID(id)
	if err != nil || profile == nil {
		return err
	}
	value := 0
	if enabled {
		value = 1
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if enabled {
		if _, err := tx.Exec(`UPDATE metadata_profiles SET enabled = 0 WHERE address = ?`, profile.Address); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`UPDATE metadata_profiles SET enabled = ?, updated_at = ? WHERE id = ?`, value, time.Now().Format(time.RFC3339), id); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) DeleteMetadataProfile(address string) error {
	_, err := s.db.Exec(`DELETE FROM metadata_profiles WHERE address = ?`, strings.TrimSpace(address))
	return err
}

func (s *Store) DeleteMetadataProfileByID(id int64) error {
	_, err := s.db.Exec(`DELETE FROM metadata_profiles WHERE id = ?`, id)
	return err
}

// --- Environments ---

type Environment struct {
	ID           int64             `json:"id"`
	Name         string            `json:"name"`
	Variables    map[string]string `json:"variables"`
	IsActive     bool              `json:"isActive"`
	CreatedAt    string            `json:"createdAt"`
	Color        string            `json:"color"`
	IsProduction bool              `json:"isProduction"`
}

const environmentColumns = `id, name, variables, is_active, created_at, color, is_production`

func scanEnvironment(row interface{ Scan(...any) error }) (*Environment, error) {
	var e Environment
	var varsJSON string
	if err := row.Scan(&e.ID, &e.Name, &varsJSON, &e.IsActive, &e.CreatedAt, &e.Color, &e.IsProduction); err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(varsJSON), &e.Variables); err != nil {
		return nil, err
	}
	return &e, nil
}

func (s *Store) SaveEnvironment(name string, variables map[string]string) (*Environment, error) {
	return s.SaveEnvironmentSettings(0, name, variables, "", false)
}

func (s *Store) SaveEnvironmentSettings(id int64, name string, variables map[string]string, color string, isProduction bool) (*Environment, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("environment name cannot be empty")
	}
	varsJSON, _ := json.Marshal(variables)
	if id == 0 {
		return scanEnvironment(s.db.QueryRow(`
			INSERT INTO environments (name, variables, color, is_production, created_at)
			VALUES (?, ?, ?, ?, ?) RETURNING `+environmentColumns,
			name, string(varsJSON), color, isProduction, time.Now().Format(time.RFC3339)))
	}
	return scanEnvironment(s.db.QueryRow(`
		UPDATE environments SET name=?, variables=?, color=?, is_production=? WHERE id=? RETURNING `+environmentColumns,
		name, string(varsJSON), color, isProduction, id))
}

func (s *Store) ListEnvironments() ([]Environment, error) {
	rows, err := s.db.Query(`SELECT ` + environmentColumns + ` FROM environments ORDER BY created_at, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var envs []Environment
	for rows.Next() {
		e, err := scanEnvironment(rows)
		if err != nil {
			return nil, err
		}
		envs = append(envs, *e)
	}
	return envs, rows.Err()
}

func (s *Store) UpdateEnvironment(id int64, name string, variables map[string]string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return fmt.Errorf("environment name cannot be empty")
	}
	varsJSON, _ := json.Marshal(variables)
	return s.db.QueryRow(`UPDATE environments SET name = ?, variables = ? WHERE id = ? RETURNING id`, name, string(varsJSON), id).Scan(&id)
}

func (s *Store) DeleteEnvironment(id int64) error {
	_, err := s.db.Exec("DELETE FROM environments WHERE id = ?", id)
	return err
}

func (s *Store) SetActiveEnvironment(id int64) error {
	// A stale selection must not deactivate the previous production guard.
	result, err := s.db.Exec(`UPDATE environments SET is_active=(id=?1)
		WHERE ?1<=0 OR EXISTS (SELECT 1 FROM environments WHERE id=?1)`, id)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil {
		return err
	} else if id > 0 && n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) GetActiveEnvironment() (*Environment, error) {
	e, err := scanEnvironment(s.db.QueryRow(`SELECT ` + environmentColumns + ` FROM environments WHERE is_active=1`))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return e, err
}

// --- Collections ---

type Collection struct {
	RequestCount int    `json:"requestCount"`
	RequestIDs   string `json:"requestIds,omitempty"`
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	CreatedAt    string `json:"createdAt"`
}

type SavedRequest struct {
	ProjectID    string `json:"projectId"`
	TimeoutSec   int    `json:"timeoutSec"`
	TLSAddress   string `json:"tlsAddress"`
	Assertions   string `json:"assertions"`
	ID           int64  `json:"id"`
	CollectionID int64  `json:"collectionId"`
	Name         string `json:"name"`
	Address      string `json:"address"`
	ServiceName  string `json:"serviceName"`
	MethodName   string `json:"methodName"`
	MethodType   string `json:"methodType"`
	RequestBody  string `json:"requestBody"`
	Metadata     string `json:"metadata"`
	UseTLS       bool   `json:"useTls"`
	CertPath     string `json:"certPath"`
	KeyPath      string `json:"keyPath"`
	CaPath       string `json:"caPath"`
	CreatedAt    string `json:"createdAt"`
}

func (s *Store) SaveCollection(name string) (*Collection, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("collection name cannot be empty")
	}
	now := time.Now().Format(time.RFC3339)
	result, err := s.db.Exec(`
		INSERT INTO collections (name, created_at, sort_order)
		SELECT ?, ?, COALESCE(MAX(sort_order), -1) + 1 FROM collections`, name, now)
	if err != nil {
		return nil, err
	}
	id, _ := result.LastInsertId()
	return &Collection{ID: id, Name: name, CreatedAt: now}, nil
}

// Keep a stable list of IDs for deletion review without loading request payloads.
const collectionSummary = `
	SELECT c.id, c.name, c.created_at, COUNT(r.id), COALESCE(group_concat(r.id ORDER BY r.id), '')
	FROM collections c LEFT JOIN saved_requests r ON c.id = r.collection_id`

func (s *Store) ListCollections() ([]Collection, error) {
	rows, err := s.db.Query(collectionSummary + " GROUP BY c.id ORDER BY c.sort_order, c.created_at, c.id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var cols []Collection
	for rows.Next() {
		var c Collection
		if err := rows.Scan(&c.ID, &c.Name, &c.CreatedAt, &c.RequestCount, &c.RequestIDs); err != nil {
			return nil, err
		}
		cols = append(cols, c)
	}
	return cols, rows.Err()
}

func (s *Store) UpdateCollection(id int64, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return fmt.Errorf("collection name cannot be empty")
	}
	return s.db.QueryRow("UPDATE collections SET name = ? WHERE id = ? RETURNING id", name, id).Scan(&id)
}

func (s *Store) DeleteCollection(id int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := deleteCollection(tx, id); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteCollections rejects a stale confirmation, including a request moved
// into another selected collection or replaced without changing the count.
func (s *Store) DeleteCollections(reviewed []Collection) error {
	if len(reviewed) == 0 {
		return fmt.Errorf("no collections selected")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, expected := range reviewed {
		var current Collection
		err := tx.QueryRow(collectionSummary+" WHERE c.id=? GROUP BY c.id", expected.ID).
			Scan(&current.ID, &current.Name, &current.CreatedAt, &current.RequestCount, &current.RequestIDs)
		if err != nil && err != sql.ErrNoRows {
			return err
		}
		if err == sql.ErrNoRows || expected != current {
			return fmt.Errorf("collection changed, review the selection again")
		}
		if err := deleteCollection(tx, current.ID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func deleteCollection(tx *sql.Tx, id int64) error {
	if _, err := tx.Exec("DELETE FROM saved_requests WHERE collection_id = ?", id); err != nil {
		return err
	}
	_, err := tx.Exec("DELETE FROM collections WHERE id = ?", id)
	return err
}

func (s *Store) SaveRequest(req SavedRequest) (*SavedRequest, error) {
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		return nil, fmt.Errorf("request name cannot be empty")
	}
	if req.TimeoutSec <= 0 {
		req.TimeoutSec = 30
	}
	if req.Assertions == "" {
		req.Assertions = "[]"
	}
	if !json.Valid([]byte(req.Assertions)) {
		return nil, fmt.Errorf("invalid request assertions")
	}

	// Check the target collection in the write itself. A stale ID cannot create an
	// orphan, resurrect a deleted request, or overwrite the original on Save As.
	args := []any{req.CollectionID, req.Name, req.Address, req.ServiceName, req.MethodName, req.MethodType,
		req.RequestBody, req.Metadata, req.UseTLS, req.CertPath, req.KeyPath, req.CaPath, req.ProjectID,
		req.TimeoutSec, req.TLSAddress, req.Assertions}
	var row *sql.Row
	if req.ID == 0 {
		row = s.db.QueryRow(`
			INSERT INTO saved_requests (collection_id, name, address, service_name, method_name,
				method_type, request_body, metadata, use_tls, cert_path, key_path, ca_path, project_id,
				timeout_sec, tls_address, assertions, created_at, sort_order)
			SELECT ?1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
				(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM saved_requests WHERE collection_id=?1)
			FROM collections WHERE id=?1 RETURNING id, created_at`, append(args, time.Now().Format(time.RFC3339))...)
	} else {
		row = s.db.QueryRow(`
			UPDATE saved_requests SET collection_id=?1, name=?, address=?, service_name=?, method_name=?,
				method_type=?, request_body=?, metadata=?, use_tls=?, cert_path=?, key_path=?, ca_path=?,
				project_id=?, timeout_sec=?, tls_address=?, assertions=?,
				sort_order=CASE WHEN collection_id=?1 THEN sort_order ELSE
					(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM saved_requests WHERE collection_id=?1) END
			WHERE id=? AND EXISTS (SELECT 1 FROM collections WHERE id=?1)
			RETURNING id, created_at`, append(args, req.ID)...)
	}
	if err := row.Scan(&req.ID, &req.CreatedAt); err != nil {
		return nil, err
	}
	return &req, nil
}

const selectRequests = `
	SELECT r.id,r.collection_id,r.name,r.address,r.service_name,r.method_name,r.method_type,
		r.request_body,r.metadata,r.use_tls,r.cert_path,r.key_path,r.ca_path,r.created_at,
		r.project_id,r.timeout_sec,r.tls_address,r.assertions
	FROM saved_requests r`

func (s *Store) ListRequests(collectionID int64) ([]SavedRequest, error) {
	return s.queryRequests(selectRequests+`
		WHERE r.collection_id=? ORDER BY r.sort_order, r.created_at, r.id`, collectionID)
}

func (s *Store) SearchRequests(query string) ([]SavedRequest, error) {
	// Literal matching keeps underscores and percent signs in RPC names meaningful.
	return s.queryRequests(selectRequests+`
		JOIN collections c ON c.id=r.collection_id
		WHERE instr(lower(r.name), lower(?1)) OR instr(lower(c.name), lower(?1))
			OR instr(lower(r.service_name || '/' || r.method_name), lower(?1))
		ORDER BY c.sort_order, c.created_at, c.id, r.sort_order, r.created_at, r.id`, strings.TrimSpace(query))
}

func (s *Store) queryRequests(query string, arg any) ([]SavedRequest, error) {
	rows, err := s.db.Query(query, arg)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var reqs []SavedRequest
	for rows.Next() {
		var r SavedRequest
		if err := rows.Scan(&r.ID, &r.CollectionID, &r.Name, &r.Address, &r.ServiceName, &r.MethodName,
			&r.MethodType, &r.RequestBody, &r.Metadata, &r.UseTLS, &r.CertPath, &r.KeyPath, &r.CaPath,
			&r.CreatedAt, &r.ProjectID, &r.TimeoutSec, &r.TLSAddress, &r.Assertions); err != nil {
			return nil, err
		}
		reqs = append(reqs, r)
	}
	return reqs, rows.Err()
}

func (s *Store) ReorderCollections(ids []int64) error {
	return s.reorder(ids, "SELECT COUNT(*) FROM collections", "UPDATE collections SET sort_order=? WHERE id=?")
}

func (s *Store) ReorderRequests(collectionID int64, ids []int64) error {
	return s.reorder(ids, "SELECT COUNT(*) FROM saved_requests WHERE collection_id=?",
		"UPDATE saved_requests SET sort_order=? WHERE id=? AND collection_id=?", collectionID)
}

func (s *Store) reorder(ids []int64, countQuery, updateQuery string, scope ...any) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var count int
	if err := tx.QueryRow(countQuery, scope...).Scan(&count); err != nil {
		return err
	}
	if count != len(ids) {
		return fmt.Errorf("list changed, reload before reordering")
	}
	stmt, err := tx.Prepare(updateQuery)
	if err != nil {
		return err
	}
	defer stmt.Close()
	seen := make(map[int64]bool, len(ids))
	for i, id := range ids {
		if seen[id] {
			return fmt.Errorf("duplicate id %d", id)
		}
		seen[id] = true
		result, err := stmt.Exec(append([]any{i, id}, scope...)...)
		if err != nil {
			return err
		}
		n, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if n != 1 {
			return fmt.Errorf("unknown id %d in list", id)
		}
	}
	return tx.Commit()
}

func (s *Store) DeleteRequest(id int64) error {
	_, err := s.db.Exec("DELETE FROM saved_requests WHERE id = ?", id)
	return err
}

func (s *Store) Close() error {
	if s.db != nil {
		return s.db.Close()
	}
	return nil
}

// --- Benchmark History ---

type BenchmarkHistoryEntry struct {
	ID          int64                  `json:"id"`
	Address     string                 `json:"address"`
	ServiceName string                 `json:"serviceName"`
	MethodName  string                 `json:"methodName"`
	Config      models.BenchmarkConfig `json:"config"`
	Result      models.BenchmarkResult `json:"result"`
	CreatedAt   string                 `json:"createdAt"`
}

func (s *Store) SaveBenchmarkHistory(address, serviceName, methodName string, config models.BenchmarkConfig, result models.BenchmarkResult) error {
	configJSON, err := json.Marshal(config)
	if err != nil {
		return err
	}
	resultJSON, err := json.Marshal(result)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(`
		INSERT INTO benchmark_history (address, service_name, method_name, config_json, result_json)
		VALUES (?, ?, ?, ?, ?)
	`, address, serviceName, methodName, string(configJSON), string(resultJSON))
	return err
}

func (s *Store) ListBenchmarkHistory(limit int) ([]BenchmarkHistoryEntry, error) {
	if limit <= 0 {
		limit = 100
	}
	rows, err := s.db.Query(`
		SELECT id, address, service_name, method_name, config_json, result_json, created_at
		FROM benchmark_history
		ORDER BY id DESC
		LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var entries []BenchmarkHistoryEntry
	for rows.Next() {
		var e BenchmarkHistoryEntry
		var configJSON, resultJSON string
		if err := rows.Scan(&e.ID, &e.Address, &e.ServiceName, &e.MethodName, &configJSON, &resultJSON, &e.CreatedAt); err != nil {
			continue
		}
		json.Unmarshal([]byte(configJSON), &e.Config)
		json.Unmarshal([]byte(resultJSON), &e.Result)
		entries = append(entries, e)
	}
	return entries, nil
}

func (s *Store) DeleteBenchmarkHistory(id int64) error {
	_, err := s.db.Exec("DELETE FROM benchmark_history WHERE id = ?", id)
	return err
}

func (s *Store) ClearBenchmarkHistory() error {
	_, err := s.db.Exec("DELETE FROM benchmark_history")
	return err
}

// --- Chain Templates ---

type ChainTemplate struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	StepsJSON string `json:"stepsJson"`
	CreatedAt string `json:"createdAt"`
}

func (s *Store) SaveChainTemplate(name string, stepsJSON string) (*ChainTemplate, error) {
	result, err := s.db.Exec(
		"INSERT INTO chain_templates (name, steps_json) VALUES (?, ?)",
		name, stepsJSON,
	)
	if err != nil {
		return nil, err
	}
	id, _ := result.LastInsertId()
	return &ChainTemplate{ID: id, Name: name, StepsJSON: stepsJSON}, nil
}

func (s *Store) ListChainTemplates() ([]ChainTemplate, error) {
	rows, err := s.db.Query("SELECT id, name, steps_json, created_at FROM chain_templates ORDER BY created_at DESC")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var templates []ChainTemplate
	for rows.Next() {
		var t ChainTemplate
		if err := rows.Scan(&t.ID, &t.Name, &t.StepsJSON, &t.CreatedAt); err != nil {
			continue
		}
		templates = append(templates, t)
	}
	return templates, nil
}

func (s *Store) UpdateChainTemplate(id int64, name string, stepsJSON string) error {
	_, err := s.db.Exec("UPDATE chain_templates SET name = ?, steps_json = ? WHERE id = ?", name, stepsJSON, id)
	return err
}

func (s *Store) DeleteChainTemplate(id int64) error {
	_, err := s.db.Exec("DELETE FROM chain_templates WHERE id = ?", id)
	return err
}

// --- Decode History ---

type DecodeHistoryEntry struct {
	ID               int64  `json:"id"`
	CreatedAt        string `json:"createdAt"`
	ProjectID        string `json:"projectId"`
	ProjectName      string `json:"projectName"`
	ServiceName      string `json:"serviceName"`
	MethodName       string `json:"methodName"`
	Target           string `json:"target"`
	MessageType      string `json:"messageType"`
	ProtoPath        string `json:"protoPath,omitempty"`
	InputEncoding    string `json:"inputEncoding"`
	DetectedEncoding string `json:"detectedEncoding"`
	Success          bool   `json:"success"`
	ErrorCode        string `json:"errorCode,omitempty"`
	Error            string `json:"error,omitempty"`
	ElapsedMs        int64  `json:"elapsedMs"`
	PayloadSize      int    `json:"payloadSize"`
	NestedHits       int    `json:"nestedHits"`
}

type DecodeHistoryDetail struct {
	DecodeHistoryEntry
	PayloadText string                    `json:"payloadText"`
	ResultJSON  string                    `json:"resultJson"`
	NestedRules []models.NestedDecodeRule `json:"nestedRules"`
	Warnings    []string                  `json:"warnings"`
}

type DecodeTemplate struct {
	ID          int64                     `json:"id"`
	CreatedAt   string                    `json:"createdAt"`
	UpdatedAt   string                    `json:"updatedAt"`
	ProjectID   string                    `json:"projectId"`
	ProjectName string                    `json:"projectName"`
	Name        string                    `json:"name"`
	MessageType string                    `json:"messageType"`
	ProtoPath   string                    `json:"protoPath,omitempty"`
	Encoding    string                    `json:"encoding"`
	BatchMode   bool                      `json:"batchMode"`
	PayloadText string                    `json:"payloadText"`
	NestedRules []models.NestedDecodeRule `json:"nestedRules"`
}

func (s *Store) SaveDecodeHistory(req models.DecodeRequest, resp *models.DecodeResponse) error {
	if resp == nil {
		return fmt.Errorf("decode response cannot be nil")
	}

	target := string(req.Target)
	if target == "" {
		target = string(models.DecodeTargetInput)
	}
	inputEncoding := string(req.Encoding)
	if inputEncoding == "" {
		inputEncoding = string(models.DecodeEncodingAuto)
	}
	detected := string(resp.DetectedEncoding)
	rulesJSON, _ := json.Marshal(req.NestedRules)
	warningsJSON, _ := json.Marshal(resp.Warnings)
	projectID := strings.TrimSpace(req.ProjectID)
	projectName := ""
	if projectID != "" {
		_ = s.db.QueryRow(`SELECT name FROM proto_projects WHERE id = ?`, projectID).Scan(&projectName)
	}
	if projectName == "" {
		projectName = projectID
	}

	messageType := strings.TrimSpace(req.ExplicitMessageType)
	if messageType == "" && req.ServiceName != "" && req.MethodName != "" {
		messageType = fmt.Sprintf("%s/%s", req.ServiceName, req.MethodName)
	}
	success := 0
	if resp.OK {
		success = 1
	}
	_, err := s.db.Exec(`
		INSERT INTO decode_history (
			project_id, project_name, service_name, method_name, target, message_type, proto_path, input_encoding, detected_encoding,
			payload_text, payload_size, result_json, success, error_code, error_msg,
			elapsed_ms, nested_hits, nested_rules_json, warnings_json
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`,
		projectID, projectName, req.ServiceName, req.MethodName, target, messageType, strings.TrimSpace(req.ExplicitMessageProtoPath), inputEncoding, detected,
		req.Payload, len(req.Payload), resp.JSON, success, resp.ErrorCode, resp.Error,
		resp.ElapsedMs, resp.NestedHits, string(rulesJSON), string(warningsJSON),
	)
	if err != nil {
		return err
	}
	return s.trimRetainedEntries("decode_history", "id")
}

func (s *Store) ListDecodeHistory(limit int) ([]DecodeHistoryEntry, error) {
	if limit <= 0 {
		limit = defaultHistoryListLimit
	}
	rows, err := s.db.Query(`
		SELECT id, created_at, project_id, project_name, service_name, method_name, target, message_type,
		       input_encoding, detected_encoding, success, error_code, error_msg,
		       elapsed_ms, payload_size, nested_hits
		FROM decode_history
		ORDER BY id DESC
		LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var entries []DecodeHistoryEntry
	for rows.Next() {
		var e DecodeHistoryEntry
		var success int
		if err := rows.Scan(
			&e.ID, &e.CreatedAt, &e.ProjectID, &e.ProjectName, &e.ServiceName, &e.MethodName, &e.Target, &e.MessageType,
			&e.InputEncoding, &e.DetectedEncoding, &success, &e.ErrorCode, &e.Error,
			&e.ElapsedMs, &e.PayloadSize, &e.NestedHits,
		); err != nil {
			continue
		}
		e.Success = success == 1
		entries = append(entries, e)
	}
	return entries, nil
}

func (s *Store) GetDecodeHistoryDetail(id int64) (*DecodeHistoryDetail, error) {
	row := s.db.QueryRow(`
		SELECT id, created_at, project_id, project_name, service_name, method_name, target, message_type, proto_path,
		       input_encoding, detected_encoding, success, error_code, error_msg,
		       elapsed_ms, payload_size, nested_hits, payload_text, result_json,
		       nested_rules_json, warnings_json
		FROM decode_history
		WHERE id = ?
	`, id)

	var d DecodeHistoryDetail
	var success int
	var rulesJSON, warningsJSON string
	if err := row.Scan(
		&d.ID, &d.CreatedAt, &d.ProjectID, &d.ProjectName, &d.ServiceName, &d.MethodName, &d.Target, &d.MessageType, &d.ProtoPath,
		&d.InputEncoding, &d.DetectedEncoding, &success, &d.ErrorCode, &d.Error,
		&d.ElapsedMs, &d.PayloadSize, &d.NestedHits, &d.PayloadText, &d.ResultJSON,
		&rulesJSON, &warningsJSON,
	); err != nil {
		return nil, err
	}
	d.Success = success == 1
	json.Unmarshal([]byte(rulesJSON), &d.NestedRules)
	json.Unmarshal([]byte(warningsJSON), &d.Warnings)
	return &d, nil
}

func (s *Store) DeleteDecodeHistory(id int64) error {
	_, err := s.db.Exec("DELETE FROM decode_history WHERE id = ?", id)
	return err
}

func (s *Store) ClearDecodeHistory() error {
	_, err := s.db.Exec("DELETE FROM decode_history")
	return err
}

func (s *Store) SaveDecodeTemplate(
	projectID string,
	name string,
	messageType string,
	protoPath string,
	encoding string,
	batchMode bool,
	payloadText string,
	nestedRules []models.NestedDecodeRule,
) (*DecodeTemplate, error) {
	projectID = strings.TrimSpace(projectID)
	messageType = strings.TrimSpace(messageType)
	protoPath = strings.TrimSpace(protoPath)
	if projectID == "" {
		return nil, fmt.Errorf("projectId is required")
	}
	if messageType == "" {
		return nil, fmt.Errorf("messageType is required")
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = messageType
	}
	projectName := ""
	_ = s.db.QueryRow(`SELECT name FROM proto_projects WHERE id = ?`, projectID).Scan(&projectName)
	if projectName == "" {
		projectName = projectID
	}
	if strings.TrimSpace(encoding) == "" {
		encoding = string(models.DecodeEncodingAuto)
	}
	rulesJSON, _ := json.Marshal(nestedRules)
	now := time.Now().Format(time.RFC3339)
	batchInt := 0
	if batchMode {
		batchInt = 1
	}
	result, err := s.db.Exec(`
		INSERT INTO decode_templates (
			created_at, updated_at, project_id, project_name, name, message_type, proto_path, encoding, batch_mode, payload_text, nested_rules_json
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, now, now, projectID, projectName, name, messageType, protoPath, encoding, batchInt, payloadText, string(rulesJSON))
	if err != nil {
		return nil, err
	}
	id, _ := result.LastInsertId()
	return &DecodeTemplate{
		ID:          id,
		CreatedAt:   now,
		UpdatedAt:   now,
		ProjectID:   projectID,
		ProjectName: projectName,
		Name:        name,
		MessageType: messageType,
		ProtoPath:   protoPath,
		Encoding:    encoding,
		BatchMode:   batchMode,
		PayloadText: payloadText,
		NestedRules: nestedRules,
	}, nil
}

func (s *Store) ListDecodeTemplates(projectID string, limit int) ([]DecodeTemplate, error) {
	if limit <= 0 {
		limit = 200
	}
	projectID = strings.TrimSpace(projectID)
	var (
		rows *sql.Rows
		err  error
	)
	if projectID == "" {
		rows, err = s.db.Query(`
			SELECT id, created_at, updated_at, project_id, project_name, name, message_type, proto_path, encoding, batch_mode, payload_text, nested_rules_json
			FROM decode_templates
			ORDER BY updated_at DESC, id DESC
			LIMIT ?
		`, limit)
	} else {
		rows, err = s.db.Query(`
			SELECT id, created_at, updated_at, project_id, project_name, name, message_type, proto_path, encoding, batch_mode, payload_text, nested_rules_json
			FROM decode_templates
			WHERE project_id = ?
			ORDER BY updated_at DESC, id DESC
			LIMIT ?
		`, projectID, limit)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	templates := make([]DecodeTemplate, 0)
	for rows.Next() {
		var (
			item     DecodeTemplate
			batchInt int
			rulesRaw string
		)
		if err := rows.Scan(
			&item.ID, &item.CreatedAt, &item.UpdatedAt, &item.ProjectID, &item.ProjectName, &item.Name,
			&item.MessageType, &item.ProtoPath, &item.Encoding, &batchInt, &item.PayloadText, &rulesRaw,
		); err != nil {
			continue
		}
		item.BatchMode = batchInt == 1
		_ = json.Unmarshal([]byte(rulesRaw), &item.NestedRules)
		templates = append(templates, item)
	}
	return templates, nil
}

func (s *Store) DeleteDecodeTemplate(id int64) error {
	_, err := s.db.Exec("DELETE FROM decode_templates WHERE id = ?", id)
	return err
}
