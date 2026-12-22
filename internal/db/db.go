package db

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	_ "github.com/go-sql-driver/mysql"
	_ "modernc.org/sqlite"
)

type Config struct {
	Driver        string // "sqlite3" | "mysql"
	DSN           string
	BackupDir     string
	RetentionDays int
}

type Database struct {
	Driver string
	DB     *sql.DB
	writeM sync.Mutex
	cfg    Config
}

// Open initializes SQLite3 (WAL + busy_timeout + single writer pool to prevent SQLITE_BUSY deadlocks)
// or MySQL (InnoDB connection pool) and applies idempotent schema migrations.
func Open(ctx context.Context, cfg Config) (*Database, error) {
	var sqlDB *sql.DB
	var err error

	switch cfg.Driver {
	case "sqlite3", "sqlite":
		dsn := cfg.DSN
		if !strings.Contains(dsn, "_pragma=journal_mode") {
			sep := "?"
			if strings.Contains(dsn, "?") {
				sep = "&"
			}
			dsn = dsn + sep + "_pragma=journal_mode(WAL)&_pragma=busy_timeout(8000)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(ON)"
		}
		sqlDB, err = sql.Open("sqlite", dsn)
		if err != nil {
			return nil, fmt.Errorf("open sqlite: %w", err)
		}
		// Single open connection serializes writers cleanly under WAL without lock contention.
		sqlDB.SetMaxOpenConns(1)
		sqlDB.SetMaxIdleConns(1)
		sqlDB.SetConnMaxLifetime(0)
	case "mysql":
		sqlDB, err = sql.Open("mysql", cfg.DSN)
		if err != nil {
			return nil, fmt.Errorf("open mysql: %w", err)
		}
		sqlDB.SetMaxOpenConns(25)
		sqlDB.SetMaxIdleConns(10)
		sqlDB.SetConnMaxLifetime(5 * time.Minute)
	default:
		return nil, fmt.Errorf("unsupported db driver: %s", cfg.Driver)
	}

	if err := sqlDB.PingContext(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping db: %w", err)
	}

	wrapper := &Database{Driver: cfg.Driver, DB: sqlDB, cfg: cfg}
	if err := wrapper.migrate(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	return wrapper, nil
}

func (d *Database) migrate(ctx context.Context) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS user_groups (
			id VARCHAR(64) PRIMARY KEY,
			name VARCHAR(128) NOT NULL,
			slug VARCHAR(128) NOT NULL UNIQUE,
			daily_quota INTEGER NOT NULL DEFAULT 500,
			monthly_quota INTEGER NOT NULL DEFAULT 10000,
			used_today INTEGER NOT NULL DEFAULT 0,
			used_this_month INTEGER NOT NULL DEFAULT 0,
			rate_limit_per_min INTEGER NOT NULL DEFAULT 30,
			allowed_channels TEXT NOT NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS users (
			id VARCHAR(64) PRIMARY KEY,
			username VARCHAR(128) NOT NULL UNIQUE,
			email VARCHAR(255) NOT NULL UNIQUE,
			password_hash VARCHAR(255) NOT NULL,
			has_local_password BOOLEAN NOT NULL DEFAULT TRUE,
			role VARCHAR(32) NOT NULL DEFAULT 'member',
			group_id VARCHAR(64) NOT NULL,
			api_key_hash VARCHAR(128) NOT NULL,
			preferred_channels TEXT NOT NULL,
			allow_system_smtp_pool BOOLEAN NOT NULL DEFAULT FALSE,
			status VARCHAR(32) NOT NULL DEFAULT 'active',
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS user_oauth_identities (
			id VARCHAR(64) PRIMARY KEY,
			user_id VARCHAR(64) NOT NULL,
			provider VARCHAR(64) NOT NULL,
			provider_sub VARCHAR(255) NOT NULL,
			email VARCHAR(255) NOT NULL,
			linked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(provider, provider_sub)
		)`,
		`CREATE TABLE IF NOT EXISTS smtp_relays (
			id VARCHAR(64) PRIMARY KEY,
			owner_user_id VARCHAR(64) NOT NULL DEFAULT '',
			name VARCHAR(128) NOT NULL,
			provider VARCHAR(64) NOT NULL,
			host VARCHAR(255) NOT NULL,
			port INTEGER NOT NULL DEFAULT 587,
			username VARCHAR(255) NOT NULL,
			password_enc TEXT NOT NULL,
			from_address VARCHAR(255) NOT NULL,
			priority INTEGER NOT NULL DEFAULT 10,
			weight INTEGER NOT NULL DEFAULT 1,
			daily_limit INTEGER NOT NULL DEFAULT 0,
			monthly_limit INTEGER NOT NULL DEFAULT 0,
			used_today INTEGER NOT NULL DEFAULT 0,
			used_this_month INTEGER NOT NULL DEFAULT 0,
			daily_reset_hour_utc INTEGER NOT NULL DEFAULT 0,
			daily_reset_minute_utc INTEGER NOT NULL DEFAULT 0,
			monthly_reset_day INTEGER NOT NULL DEFAULT 1,
			last_daily_reset_at TIMESTAMP NULL,
			last_monthly_reset_at TIMESTAMP NULL,
			max_retries INTEGER NOT NULL DEFAULT 2,
			enabled BOOLEAN NOT NULL DEFAULT TRUE
		)`,
		`CREATE TABLE IF NOT EXISTS channels (
			id VARCHAR(64) PRIMARY KEY,
			owner_user_id VARCHAR(64) NOT NULL DEFAULT '',
			name VARCHAR(128) NOT NULL,
			type VARCHAR(64) NOT NULL,
			config_json TEXT NOT NULL,
			enabled BOOLEAN NOT NULL DEFAULT TRUE,
			is_default BOOLEAN NOT NULL DEFAULT FALSE,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS kv_cache (
			cache_key VARCHAR(255) PRIMARY KEY,
			cache_value TEXT NOT NULL,
			expires_at BIGINT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS delivery_logs (
			id VARCHAR(64) PRIMARY KEY,
			request_id VARCHAR(64) NOT NULL,
			source VARCHAR(32) NOT NULL,
			user_id VARCHAR(64) NOT NULL,
			group_id VARCHAR(64) NOT NULL,
			channel_type VARCHAR(64) NOT NULL,
			smtp_relay VARCHAR(128),
			status VARCHAR(32) NOT NULL,
			attempts_json TEXT NOT NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
	}

	for _, stmt := range stmts {
		if _, err := d.DB.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("migrate schema: %w", err)
		}
	}
	return nil
}

// RunBackup performs a consistent snapshot backup and prunes backups older than RetentionDays.
func (d *Database) RunBackup(ctx context.Context) (string, error) {
	if d.cfg.BackupDir == "" {
		return "", nil
	}
	if err := os.MkdirAll(d.cfg.BackupDir, 0o750); err != nil {
		return "", err
	}

	ts := time.Now().UTC().Format("2006-01-02T15-04-05Z")
	dest := filepath.Join(d.cfg.BackupDir, fmt.Sprintf("notify-%s-%s.db", d.Driver, ts))

	d.writeM.Lock()
	defer d.writeM.Unlock()

	if d.Driver == "sqlite3" || d.Driver == "sqlite" {
		// Safe WAL checkpoint before snapshot copy
		_, _ = d.DB.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)")
		srcPath := strings.Split(d.cfg.DSN, "?")[0]
		src, err := os.Open(srcPath)
		if err != nil {
			return "", err
		}
		defer src.Close()
		out, err := os.Create(dest)
		if err != nil {
			return "", err
		}
		defer out.Close()
		if _, err := io.Copy(out, src); err != nil {
			return "", err
		}
	}

	d.pruneOldBackups()
	return dest, nil
}

func (d *Database) pruneOldBackups() {
	if d.cfg.RetentionDays <= 0 {
		return
	}
	entries, err := os.ReadDir(d.cfg.BackupDir)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-time.Duration(d.cfg.RetentionDays) * 24 * time.Hour)
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, err := entry.Info()
		if err == nil && info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(d.cfg.BackupDir, entry.Name()))
		}
	}
}
