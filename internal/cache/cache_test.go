package cache

import (
	"strings"
	"testing"
)

func TestParseRedisOptions(t *testing.T) {
	t.Run("plain host:port with password and TLS", func(t *testing.T) {
		opts, err := ParseRedisOptions(RedisConfig{
			Addr:     "127.0.0.1:6379",
			Username: "default",
			Password: "secret",
			DB:       2,
			TLS:      true,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if opts.Addr != "127.0.0.1:6379" || opts.Username != "default" || opts.Password != "secret" || opts.DB != 2 {
			t.Fatalf("unexpected opts: %+v", opts)
		}
		if opts.TLSConfig == nil {
			t.Fatalf("expected TLSConfig to be enabled")
		}
	})

	t.Run("rediss URL enables TLS and parses credentials and db", func(t *testing.T) {
		opts, err := ParseRedisOptions(RedisConfig{
			Addr: "rediss://alice:s3cr3t@redis.example.com:6380/3",
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if opts.Addr != "redis.example.com:6380" || opts.Username != "alice" || opts.Password != "s3cr3t" || opts.DB != 3 {
			t.Fatalf("unexpected opts: %+v", opts)
		}
		if opts.TLSConfig == nil {
			t.Fatalf("expected TLSConfig for rediss://")
		}
	})

	t.Run("explicit password overrides URL password", func(t *testing.T) {
		opts, err := ParseRedisOptions(RedisConfig{
			Addr:     "rediss://redis.example.com:6380/1",
			Username: "notify",
			Password: "override-pw",
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if opts.Username != "notify" || opts.Password != "override-pw" || opts.DB != 1 || opts.TLSConfig == nil {
			t.Fatalf("unexpected opts: %+v", opts)
		}
	})

	t.Run("invalid DB index rejected", func(t *testing.T) {
		if _, err := ParseRedisOptions(RedisConfig{Addr: "127.0.0.1:6379", DB: 20}); err == nil {
			t.Fatalf("expected error for out-of-range DB")
		}
	})
}

func TestMaskRedisAddr(t *testing.T) {
	masked := MaskRedisAddr("rediss://default:mysecret@upstash.io:6379/0")
	if strings.Contains(masked, "mysecret") {
		t.Fatalf("expected password to be masked, got %q", masked)
	}
	if !strings.HasPrefix(masked, "rediss://") {
		t.Fatalf("expected rediss scheme preserved, got %q", masked)
	}
	if got := MaskRedisAddr("127.0.0.1:6379"); got != "127.0.0.1:6379" {
		t.Fatalf("expected plain addr unchanged, got %q", got)
	}
}
