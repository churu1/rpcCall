package history

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

// All releases through v1.0.6 had user_version = 0. Append new migrations in order.
var migrations = []func(*sql.Tx) error{
	migrateLegacySchema,
	migrateRequestContext,
}

func migrateDatabase(db *sql.DB, path string) error {
	var version int
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if version < 0 || version > len(migrations) {
		return fmt.Errorf("unsupported schema version %d (latest supported %d)", version, len(migrations))
	}
	if version == len(migrations) {
		return nil
	}

	var pages int
	if err := db.QueryRow("PRAGMA page_count").Scan(&pages); err != nil {
		return err
	}
	if pages > 0 && path != ":memory:" {
		if err := backupDatabase(db, path, version); err != nil {
			return fmt.Errorf("cannot back up database before upgrade: %w", err)
		}
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for i := version; i < len(migrations); i++ {
		if err := migrations[i](tx); err != nil {
			return fmt.Errorf("migration %d: %w", i+1, err)
		}
	}
	if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", len(migrations))); err != nil {
		return err
	}
	return tx.Commit()
}

// VACUUM INTO includes committed WAL pages, unlike copying just the live .db file.
// Reserve the destination with mode 0600 because the database can contain credentials.
func backupDatabase(db *sql.DB, path string, version int) error {
	file, err := os.CreateTemp(filepath.Dir(path), fmt.Sprintf("%s.v%d-*.bak", filepath.Base(path), version))
	if err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	if _, err := db.Exec("VACUUM INTO ?", file.Name()); err != nil {
		_ = os.Remove(file.Name()) // Incomplete snapshot, never the original.
		return err
	}
	snapshot, err := os.OpenFile(file.Name(), os.O_RDWR, 0)
	if err != nil {
		return err
	}
	defer snapshot.Close()
	return snapshot.Sync()
}

const createProtoSources = `CREATE TABLE IF NOT EXISTS saved_proto_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL,
    source_type TEXT NOT NULL,
    path TEXT NOT NULL,
    import_paths TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES proto_projects(id) ON DELETE CASCADE,
    UNIQUE(project_id, path)
)`

const createMetadataProfiles = `CREATE TABLE IF NOT EXISTS metadata_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    address TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT 'Default',
    metadata_json TEXT NOT NULL DEFAULT '[]',
    mappings_json TEXT NOT NULL DEFAULT '[]',
    source_request_json TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(address, name)
)`

func hasColumn(tx *sql.Tx, table, column string) (bool, error) {
	var exists bool
	err := tx.QueryRow("SELECT EXISTS (SELECT 1 FROM pragma_table_info(?) WHERE name = ?)", table, column).Scan(&exists)
	return exists, err
}

func upgradeLegacyTables(tx *sql.Tx) error {
	for _, field := range []struct{ table, column, definition string }{
		{"history", "use_tls", "INTEGER NOT NULL DEFAULT 0"},
		{"history", "cert_path", "TEXT NOT NULL DEFAULT ''"},
		{"history", "key_path", "TEXT NOT NULL DEFAULT ''"},
		{"history", "ca_path", "TEXT NOT NULL DEFAULT ''"},
		{"decode_history", "project_id", "TEXT NOT NULL DEFAULT ''"},
		{"decode_history", "project_name", "TEXT NOT NULL DEFAULT ''"},
		{"decode_history", "proto_path", "TEXT NOT NULL DEFAULT ''"},
		{"decode_templates", "project_id", "TEXT NOT NULL DEFAULT ''"},
		{"decode_templates", "project_name", "TEXT NOT NULL DEFAULT ''"},
		{"decode_templates", "proto_path", "TEXT NOT NULL DEFAULT ''"},
		{"saved_proto_sources", "project_id", "TEXT NOT NULL DEFAULT ''"},
	} {
		exists, err := hasColumn(tx, field.table, field.column)
		if err != nil {
			return err
		}
		if !exists {
			if _, err := tx.Exec(fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", field.table, field.column, field.definition)); err != nil {
				return err
			}
		}
	}

	if _, err := tx.Exec(`
        INSERT INTO proto_projects (id,name,created_at)
        SELECT 'legacy','legacy',? WHERE EXISTS (
            SELECT 1 FROM saved_proto_sources WHERE project_id='' OR project_id IS NULL
        ) ON CONFLICT(id) DO NOTHING;
        UPDATE saved_proto_sources SET project_id='legacy' WHERE project_id='' OR project_id IS NULL;
    `, time.Now().Format(time.RFC3339)); err != nil {
		return err
	}

	// The original UNIQUE(path) would prevent two projects from sharing a file.
	var globalPath bool
	if err := tx.QueryRow(`SELECT EXISTS (
        SELECT 1 FROM pragma_index_list('saved_proto_sources') AS idx
        WHERE idx."unique"=1 AND (SELECT group_concat(name) FROM pragma_index_info(idx.name))='path'
    )`).Scan(&globalPath); err != nil {
		return err
	}
	if globalPath {
		if _, err := tx.Exec(`
            ALTER TABLE saved_proto_sources RENAME TO legacy_proto_sources;
            ` + createProtoSources + `;
            INSERT INTO saved_proto_sources (id,project_id,source_type,path,import_paths,created_at)
            SELECT id,project_id,source_type,path,import_paths,created_at FROM legacy_proto_sources;
            DROP TABLE legacy_proto_sources;
        `); err != nil {
			return err
		}
	}

	hasName, err := hasColumn(tx, "metadata_profiles", "name")
	if err != nil {
		return err
	}
	if !hasName {
		_, err = tx.Exec(`
            ALTER TABLE metadata_profiles RENAME TO legacy_metadata_profiles;
            ` + createMetadataProfiles + `;
            INSERT INTO metadata_profiles
                (id,address,metadata_json,mappings_json,source_request_json,enabled,created_at,updated_at)
            SELECT id,address,metadata_json,mappings_json,source_request_json,enabled,created_at,updated_at
            FROM legacy_metadata_profiles;
            DROP TABLE legacy_metadata_profiles;
        `)
	}
	return err
}

func migrateRequestContext(tx *sql.Tx) error {
	_, err := tx.Exec(`
        ALTER TABLE history ADD COLUMN project_id TEXT NOT NULL DEFAULT '';
        ALTER TABLE history ADD COLUMN method_type TEXT NOT NULL DEFAULT '';
        ALTER TABLE history ADD COLUMN timeout_sec INTEGER NOT NULL DEFAULT 30;
        ALTER TABLE environments ADD COLUMN color TEXT NOT NULL DEFAULT '';
        ALTER TABLE environments ADD COLUMN is_production INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE collections ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE saved_requests ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE saved_requests ADD COLUMN project_id TEXT NOT NULL DEFAULT '';
        ALTER TABLE saved_requests ADD COLUMN timeout_sec INTEGER NOT NULL DEFAULT 30;
        ALTER TABLE saved_requests ADD COLUMN tls_address TEXT NOT NULL DEFAULT '';
        ALTER TABLE saved_requests ADD COLUMN assertions TEXT NOT NULL DEFAULT '[]';
        CREATE INDEX idx_requests_collection_order ON saved_requests(collection_id,sort_order);
    `)
	return err
}
