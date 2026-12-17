package cache

import (
	"context"
	"database/sql"
	"time"

	"github.com/redis/go-redis/v9"
)

type Store interface {
	Get(ctx context.Context, key string) (string, bool)
	Set(ctx context.Context, key, val string, ttl time.Duration) error
	Driver() string
}

// HybridCache accelerates reads/writes with Redis and transparently falls back
// to SQL Cache (kv_cache table) whenever Redis is skipped or unavailable.
type HybridCache struct {
	rdb *redis.Client
	db  *sql.DB
}

func NewHybridCache(ctx context.Context, redisAddr, redisPassword string, sqlDB *sql.DB) *HybridCache {
	var rdb *redis.Client
	if redisAddr != "" {
		client := redis.NewClient(&redis.Options{
			Addr:         redisAddr,
			Password:     redisPassword,
			DialTimeout:  2 * time.Second,
			ReadTimeout:  2 * time.Second,
			WriteTimeout: 2 * time.Second,
		})
		if err := client.Ping(ctx).Err(); err == nil {
			rdb = client
		} else {
			_ = client.Close()
		}
	}
	return &HybridCache{rdb: rdb, db: sqlDB}
}

func (c *HybridCache) Driver() string {
	if c.rdb != nil {
		return "redis"
	}
	return "sql_cache"
}

func (c *HybridCache) Get(ctx context.Context, key string) (string, bool) {
	if c.rdb != nil {
		if val, err := c.rdb.Get(ctx, key).Result(); err == nil {
			return val, true
		}
	}
	if c.db == nil {
		return "", false
	}
	var val string
	var expiresAt int64
	err := c.db.QueryRowContext(ctx, `SELECT cache_value, expires_at FROM kv_cache WHERE cache_key = ?`, key).Scan(&val, &expiresAt)
	if err != nil {
		return "", false
	}
	if time.Now().Unix() > expiresAt {
		_, _ = c.db.ExecContext(ctx, `DELETE FROM kv_cache WHERE cache_key = ?`, key)
		return "", false
	}
	return val, true
}

func (c *HybridCache) Set(ctx context.Context, key, val string, ttl time.Duration) error {
	if c.rdb != nil {
		if err := c.rdb.Set(ctx, key, val, ttl).Err(); err == nil {
			return nil
		}
	}
	if c.db == nil {
		return nil
	}
	exp := time.Now().Add(ttl).Unix()
	_, err := c.db.ExecContext(
		ctx,
		`INSERT INTO kv_cache (cache_key, cache_value, expires_at) VALUES (?, ?, ?)
		 ON CONFLICT(cache_key) DO UPDATE SET cache_value = excluded.cache_value, expires_at = excluded.expires_at`,
		key, val, exp,
	)
	return err
}
