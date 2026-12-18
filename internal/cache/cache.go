package cache

import (
	"context"
	"crypto/tls"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

type Store interface {
	Get(ctx context.Context, key string) (string, bool)
	Set(ctx context.Context, key, val string, ttl time.Duration) error
	Driver() string
}

// RedisConfig holds full Redis connection settings, supporting both plain host:port
// and full URLs (redis:// or rediss:// with TLS, ACL username, password, and DB index).
type RedisConfig struct {
	Addr     string `json:"addr"`
	Username string `json:"username,omitempty"`
	Password string `json:"password,omitempty"`
	DB       int    `json:"db,omitempty"`
	TLS      bool   `json:"tls,omitempty"`
}

// ParseRedisOptions parses RedisConfig into go-redis Options.
// Supports:
//   - "127.0.0.1:6379"
//   - "redis://user:pass@host:6379/0"
//   - "rediss://default:pass@host:6379/0" (automatically enables TLS 1.2+)
func ParseRedisOptions(cfg RedisConfig) (*redis.Options, error) {
	raw := strings.TrimSpace(cfg.Addr)
	if raw == "" {
		return nil, nil
	}
	if cfg.DB < 0 || cfg.DB > 15 {
		return nil, fmt.Errorf("invalid redis db index %d (must be 0-15)", cfg.DB)
	}

	var opts *redis.Options
	lower := strings.ToLower(raw)
	if strings.HasPrefix(lower, "redis://") || strings.HasPrefix(lower, "rediss://") {
		parsed, err := redis.ParseURL(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid redis url: %w", err)
		}
		opts = parsed
		if cfg.Username != "" {
			opts.Username = cfg.Username
		}
		if cfg.Password != "" {
			opts.Password = cfg.Password
		}
		if cfg.DB > 0 {
			opts.DB = cfg.DB
		}
		if cfg.TLS && opts.TLSConfig == nil {
			opts.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12}
		} else if opts.TLSConfig != nil && opts.TLSConfig.MinVersion == 0 {
			opts.TLSConfig.MinVersion = tls.VersionTLS12
		}
	} else {
		if strings.Contains(lower, "://") || !strings.Contains(raw, ":") {
			return nil, errors.New("redis address must be host:port or redis(s):// URL")
		}
		opts = &redis.Options{
			Addr:     raw,
			Username: cfg.Username,
			Password: cfg.Password,
			DB:       cfg.DB,
		}
		if cfg.TLS {
			opts.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12}
		}
	}

	opts.DialTimeout = 4 * time.Second
	opts.ReadTimeout = 3 * time.Second
	opts.WriteTimeout = 3 * time.Second
	return opts, nil
}

// MaskRedisAddr strips any embedded password from a redis:// or rediss:// URL for safe UI display.
func MaskRedisAddr(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	lower := strings.ToLower(trimmed)
	if !strings.HasPrefix(lower, "redis://") && !strings.HasPrefix(lower, "rediss://") {
		return trimmed
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return trimmed
	}
	if u.User != nil {
		if _, hasPass := u.User.Password(); hasPass {
			user := u.User.Username()
			if user != "" {
				u.User = url.UserPassword(user, "******")
			} else {
				u.User = url.UserPassword("", "******")
			}
		}
	}
	return u.String()
}

// TestRedis performs a real TCP/TLS handshake and Redis PING with the provided settings.
func TestRedis(ctx context.Context, cfg RedisConfig) (time.Duration, bool, int, error) {
	opts, err := ParseRedisOptions(cfg)
	if err != nil {
		return 0, false, cfg.DB, err
	}
	if opts == nil {
		return 0, false, cfg.DB, errors.New("redis address is required")
	}

	client := redis.NewClient(opts)
	defer client.Close()

	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	start := time.Now()
	if err := client.Ping(pingCtx).Err(); err != nil {
		return 0, opts.TLSConfig != nil, opts.DB, err
	}
	return time.Since(start), opts.TLSConfig != nil, opts.DB, nil
}

// HybridCache accelerates reads/writes with Redis and transparently falls back
// to SQL Cache (kv_cache table) whenever Redis is skipped or unavailable.
type HybridCache struct {
	mu  sync.RWMutex
	rdb *redis.Client
	db  *sql.DB
}

func NewHybridCache(ctx context.Context, cfg RedisConfig, sqlDB *sql.DB) *HybridCache {
	c := &HybridCache{db: sqlDB}
	_ = c.ConfigureRedis(ctx, cfg)
	return c
}

// ConfigureRedis updates the active Redis client at runtime (falls back to SQL Cache if empty or unreachable).
func (c *HybridCache) ConfigureRedis(ctx context.Context, cfg RedisConfig) error {
	var nextClient *redis.Client
	var connectErr error

	if strings.TrimSpace(cfg.Addr) != "" {
		opts, err := ParseRedisOptions(cfg)
		if err != nil {
			connectErr = err
		} else if opts != nil {
			client := redis.NewClient(opts)
			pingCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
			err = client.Ping(pingCtx).Err()
			cancel()
			if err == nil {
				nextClient = client
			} else {
				_ = client.Close()
				connectErr = err
			}
		}
	}

	c.mu.Lock()
	old := c.rdb
	c.rdb = nextClient
	c.mu.Unlock()

	if old != nil {
		_ = old.Close()
	}
	return connectErr
}

// SetSQLDB swaps the backing SQL database used for SQL Cache fallback.
func (c *HybridCache) SetSQLDB(sqlDB *sql.DB) {
	c.mu.Lock()
	c.db = sqlDB
	c.mu.Unlock()
}

func (c *HybridCache) Driver() string {
	c.mu.RLock()
	hasRedis := c.rdb != nil
	c.mu.RUnlock()
	if hasRedis {
		return "redis"
	}
	return "sql_cache"
}

func (c *HybridCache) Get(ctx context.Context, key string) (string, bool) {
	c.mu.RLock()
	rdb := c.rdb
	sqlDB := c.db
	c.mu.RUnlock()

	if rdb != nil {
		if val, err := rdb.Get(ctx, key).Result(); err == nil {
			return val, true
		}
	}
	if sqlDB == nil {
		return "", false
	}
	var val string
	var expiresAt int64
	err := sqlDB.QueryRowContext(ctx, `SELECT cache_value, expires_at FROM kv_cache WHERE cache_key = ?`, key).Scan(&val, &expiresAt)
	if err != nil {
		return "", false
	}
	if time.Now().Unix() > expiresAt {
		_, _ = sqlDB.ExecContext(ctx, `DELETE FROM kv_cache WHERE cache_key = ?`, key)
		return "", false
	}
	return val, true
}

func (c *HybridCache) Set(ctx context.Context, key, val string, ttl time.Duration) error {
	c.mu.RLock()
	rdb := c.rdb
	sqlDB := c.db
	c.mu.RUnlock()

	if rdb != nil {
		if err := rdb.Set(ctx, key, val, ttl).Err(); err == nil {
			return nil
		}
	}
	if sqlDB == nil {
		return nil
	}
	exp := time.Now().Add(ttl).Unix()
	_, err := sqlDB.ExecContext(
		ctx,
		`INSERT INTO kv_cache (cache_key, cache_value, expires_at) VALUES (?, ?, ?)
		 ON CONFLICT(cache_key) DO UPDATE SET cache_value = excluded.cache_value, expires_at = excluded.expires_at`,
		key, val, exp,
	)
	if err != nil {
		// MySQL fallback upsert syntax when ON CONFLICT is unsupported
		_, err = sqlDB.ExecContext(
			ctx,
			`INSERT INTO kv_cache (cache_key, cache_value, expires_at) VALUES (?, ?, ?)
			 ON DUPLICATE KEY UPDATE cache_value = VALUES(cache_value), expires_at = VALUES(expires_at)`,
			key, val, exp,
		)
	}
	return err
}
