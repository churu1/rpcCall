package history

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
)

func testDBPath(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("AppData", home)
	config, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	if rel, err := filepath.Rel(home, config); err != nil || !filepath.IsLocal(rel) {
		t.Fatal("database must be in temporary test home")
	}
	dir := filepath.Join(config, "RpcCall")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	return filepath.Join(dir, "history.db")
}

func openTestDB(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func runSQL(t *testing.T, db *sql.DB, stmt string) {
	t.Helper()
	if _, err := db.Exec(stmt); err != nil {
		t.Fatal(err)
	}
}

func checkInt(t *testing.T, db *sql.DB, query string, want int) {
	t.Helper()
	var n int
	if err := db.QueryRow(query).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	if n != want {
		t.Fatalf("%s = %d, want %d", query, n, want)
	}
}

func checkBackup(t *testing.T, path string) *sql.DB {
	t.Helper()
	matches, err := filepath.Glob(path + ".v0-*.bak")
	if err != nil || len(matches) != 1 {
		t.Fatalf("expected one backup, got %v: %v", matches, err)
	}
	info, err := os.Stat(matches[0])
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm()&0077 != 0 {
		t.Fatalf("backup accessible by others: %v", info.Mode())
	}
	db := openTestDB(t, matches[0])
	checkInt(t, db, "PRAGMA user_version", 0)
	return db
}

// These tables changed after d49e469. Keep this fixture independent of current schema creation.
const earlySchema = `
CREATE TABLE history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL, address TEXT NOT NULL,
    service_name TEXT NOT NULL, method_name TEXT NOT NULL, request_body TEXT NOT NULL,
    request_metadata TEXT NOT NULL DEFAULT '[]', response_body TEXT NOT NULL DEFAULT '',
    response_headers TEXT NOT NULL DEFAULT '[]', response_trailers TEXT NOT NULL DEFAULT '[]',
    status_code TEXT NOT NULL DEFAULT '', elapsed_ms INTEGER NOT NULL DEFAULT 0, error_msg TEXT NOT NULL DEFAULT ''
);
CREATE TABLE saved_proto_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source_type TEXT NOT NULL, path TEXT NOT NULL UNIQUE,
    import_paths TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL
);
CREATE TABLE decode_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    service_name TEXT NOT NULL DEFAULT '', method_name TEXT NOT NULL DEFAULT '', target TEXT NOT NULL DEFAULT 'input',
    message_type TEXT NOT NULL DEFAULT '', input_encoding TEXT NOT NULL DEFAULT 'auto', detected_encoding TEXT NOT NULL DEFAULT '',
    payload_text TEXT NOT NULL DEFAULT '', payload_size INTEGER NOT NULL DEFAULT 0, result_json TEXT NOT NULL DEFAULT '',
    success INTEGER NOT NULL DEFAULT 0, error_code TEXT NOT NULL DEFAULT '', error_msg TEXT NOT NULL DEFAULT '',
    elapsed_ms INTEGER NOT NULL DEFAULT 0, nested_hits INTEGER NOT NULL DEFAULT 0, nested_rules_json TEXT NOT NULL DEFAULT '[]',
    warnings_json TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO history (timestamp,address,service_name,method_name,request_body) VALUES ('then','127.0.0.1:10','Lab','Echo','{}');
INSERT INTO saved_proto_sources (source_type,path,created_at) VALUES ('file','/lab.proto','then');
INSERT INTO decode_history (payload_text) VALUES ('data');
`

// v1.0.5 and v1.0.6 share these exact table definitions.
const favoritesSchema = `
CREATE TABLE collections (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE saved_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, collection_id INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '', service_name TEXT NOT NULL DEFAULT '', method_name TEXT NOT NULL DEFAULT '',
    method_type TEXT NOT NULL DEFAULT 'unary', request_body TEXT NOT NULL DEFAULT '{}', metadata TEXT NOT NULL DEFAULT '[]',
    use_tls INTEGER NOT NULL DEFAULT 0, cert_path TEXT NOT NULL DEFAULT '', key_path TEXT NOT NULL DEFAULT '',
    ca_path TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
);
INSERT INTO collections (name,created_at) VALUES ('lab','then');
INSERT INTO saved_requests (collection_id,name,method_type,created_at) VALUES (1,'Hello','server_streaming','then');
`

func TestUpgradeEarlyDatabase(t *testing.T) {
	path := testDBPath(t)
	db := openTestDB(t, path)
	// Leave WAL records uncheckpointed while the database is upgraded.
	runSQL(t, db, "PRAGMA journal_mode=WAL;"+earlySchema+favoritesSchema)
	s, err := NewStore()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	checkInt(t, s.db, "SELECT COUNT(*) FROM history WHERE address = '127.0.0.1:10'", 1)
	checkInt(t, s.db, "SELECT COUNT(*) FROM saved_requests WHERE name = 'Hello'", 1)
	checkInt(t, s.db, "SELECT COUNT(*) FROM decode_history WHERE payload_text = 'data' AND project_id = ''", 1)
	checkInt(t, s.db, "SELECT COUNT(*) FROM saved_proto_sources WHERE project_id = 'legacy' AND path = '/lab.proto'", 1)
	backup := checkBackup(t, path)
	checkInt(t, backup, "SELECT COUNT(*) FROM saved_requests WHERE name = 'Hello'", 1)
	checkInt(t, backup, "SELECT COUNT(*) FROM decode_history WHERE payload_text = 'data'", 1)
	checkInt(t, backup, "SELECT COUNT(*) FROM pragma_table_info('decode_history') WHERE name='project_id'", 0)
	if _, err := s.CreateProtoProject("other"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveProtoSource("other", "file", "/lab.proto", nil); err != nil {
		t.Fatal(err)
	}
	checkInt(t, s.db, "SELECT COUNT(*) FROM saved_proto_sources WHERE path = '/lab.proto'", 2)
}

func TestUpgradeCurrentDatabaseOnce(t *testing.T) {
	path := testDBPath(t)
	db := openTestDB(t, path)
	runSQL(t, db, favoritesSchema+`
        CREATE TABLE proto_projects (id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL);
        CREATE TABLE saved_proto_sources (
            id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, source_type TEXT NOT NULL, path TEXT NOT NULL,
            import_paths TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL,
            FOREIGN KEY (project_id) REFERENCES proto_projects(id) ON DELETE CASCADE, UNIQUE(project_id,path)
        );
        INSERT INTO proto_projects VALUES ('a','A','then');
        INSERT INTO saved_proto_sources (project_id,source_type,path,created_at) VALUES ('a','file','/lab.proto','then');
        CREATE INDEX custom_source_index ON saved_proto_sources(path);`)
	for i := 0; i < 2; i++ {
		s, err := NewStore()
		if err != nil {
			t.Fatal(err)
		}
		checkInt(t, s.db, "SELECT COUNT(*) FROM sqlite_schema WHERE name='custom_source_index'", 1)
		checkInt(t, s.db, "SELECT COUNT(*) FROM saved_requests WHERE name='Hello' AND method_type='server_streaming' AND timeout_sec=30", 1)
		checkInt(t, s.db, "SELECT COUNT(*) FROM saved_proto_sources WHERE project_id='a'", 1)
		checkInt(t, s.db, "SELECT user_version > 0 FROM pragma_user_version", 1)
		s.Close()
	}
	checkBackup(t, path)
}

func TestFailedMigrationRollsBack(t *testing.T) {
	path := testDBPath(t)
	db := openTestDB(t, path)
	runSQL(t, db, earlySchema+`CREATE TABLE saved_requests(id INTEGER PRIMARY KEY);`)
	if s, err := NewStore(); err == nil {
		s.Close()
		t.Fatal("broken table should fail database migration")
	}
	checkInt(t, db, "PRAGMA user_version", 0)
	checkInt(t, db, "SELECT COUNT(*) FROM history", 1)
	checkInt(t, db, "SELECT COUNT(*) FROM pragma_table_info('history') WHERE name='use_tls'", 0)
	checkInt(t, db, "SELECT COUNT(*) FROM sqlite_schema WHERE name='proto_projects'", 0)
	checkInt(t, checkBackup(t, path), "SELECT COUNT(*) FROM history", 1)
}

func TestRejectFutureVersionAndAvoidBackingUpNewStore(t *testing.T) {
	path := testDBPath(t)
	s, err := NewStore()
	if err != nil {
		t.Fatal(err)
	}
	runSQL(t, s.db, "PRAGMA user_version=9999")
	s.Close()
	if s, err := NewStore(); err == nil {
		s.Close()
		t.Fatal("newer database must be left alone")
	}
	checkInt(t, openTestDB(t, path), "PRAGMA user_version", 9999)
	if matches, err := filepath.Glob(path + ".*.bak"); err != nil || len(matches) != 0 {
		t.Fatalf("unexpected backups %v: %v", matches, err)
	}
}

func TestBackupFailureStopsUpgrade(t *testing.T) {
	path := testDBPath(t)
	db := openTestDB(t, path)
	runSQL(t, db, earlySchema)
	if err := migrateDatabase(db, filepath.Join(path, "invalid", "history.db")); err == nil {
		t.Fatal("migration continued after backup error")
	}
	checkInt(t, db, "PRAGMA user_version", 0)
	checkInt(t, db, "SELECT COUNT(*) FROM history", 1)
	checkInt(t, db, "SELECT COUNT(*) FROM sqlite_schema WHERE name='proto_projects'", 0)
}
