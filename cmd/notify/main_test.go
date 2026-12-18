package main

import (
	"os"
	"testing"
)

func unsetEnvForTest(t *testing.T, key string) {
	t.Helper()
	prev, had := os.LookupEnv(key)
	if err := os.Unsetenv(key); err != nil {
		t.Fatalf("unset %s: %v", key, err)
	}
	t.Cleanup(func() {
		if had {
			_ = os.Setenv(key, prev)
		} else {
			_ = os.Unsetenv(key)
		}
	})
}

func TestResolveListenAddr(t *testing.T) {
	tests := []struct {
		name        string
		env         map[string]string
		wantAddr    string
		wantEnabled bool
	}{
		{
			name:        "default fallback when unset",
			env:         map[string]string{},
			wantAddr:    ":8080",
			wantEnabled: true,
		},
		{
			name:        "custom port via NOTIFY_HTTP_PORT",
			env:         map[string]string{"NOTIFY_HTTP_PORT": "9080"},
			wantAddr:    ":9080",
			wantEnabled: true,
		},
		{
			name:        "custom addr overrides port",
			env:         map[string]string{"NOTIFY_HTTP_PORT": "8080", "NOTIFY_HTTP_ADDR": "127.0.0.1:18080"},
			wantAddr:    "127.0.0.1:18080",
			wantEnabled: true,
		},
		{
			name:        "bare numeric addr normalized with colon",
			env:         map[string]string{"NOTIFY_HTTP_ADDR": "9090"},
			wantAddr:    ":9090",
			wantEnabled: true,
		},
		{
			name:        "disabled via NOTIFY_HTTP_ENABLED=false",
			env:         map[string]string{"NOTIFY_HTTP_PORT": "8080", "NOTIFY_HTTP_ENABLED": "false"},
			wantAddr:    "",
			wantEnabled: false,
		},
		{
			name:        "disabled via NOTIFY_HTTP_PORT=off",
			env:         map[string]string{"NOTIFY_HTTP_PORT": "off"},
			wantAddr:    "",
			wantEnabled: false,
		},
		{
			name:        "disabled via NOTIFY_HTTP_PORT=0",
			env:         map[string]string{"NOTIFY_HTTP_PORT": "0"},
			wantAddr:    "",
			wantEnabled: false,
		},
		{
			name:        "disabled via NOTIFY_HTTP_ADDR=disabled",
			env:         map[string]string{"NOTIFY_HTTP_PORT": "8080", "NOTIFY_HTTP_ADDR": "disabled"},
			wantAddr:    "",
			wantEnabled: false,
		},
		{
			name:        "disabled via empty NOTIFY_HTTP_PORT",
			env:         map[string]string{"NOTIFY_HTTP_PORT": ""},
			wantAddr:    "",
			wantEnabled: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			for _, k := range []string{"NOTIFY_HTTP_ADDR", "NOTIFY_HTTP_PORT", "NOTIFY_HTTP_ENABLED"} {
				unsetEnvForTest(t, k)
			}
			for k, v := range tc.env {
				t.Setenv(k, v)
			}

			gotAddr, gotEnabled := resolveListenAddr("NOTIFY_HTTP_ADDR", "NOTIFY_HTTP_PORT", "NOTIFY_HTTP_ENABLED", "8080")
			if gotAddr != tc.wantAddr || gotEnabled != tc.wantEnabled {
				t.Fatalf("got (%q, %v), want (%q, %v)", gotAddr, gotEnabled, tc.wantAddr, tc.wantEnabled)
			}
		})
	}
}

func TestBuildHealthURL(t *testing.T) {
	cases := []struct {
		scheme string
		addr   string
		want   string
	}{
		{"http", ":8080", "http://127.0.0.1:8080/healthz"},
		{"http", "0.0.0.0:9080", "http://127.0.0.1:9080/healthz"},
		{"https", ":8443", "https://127.0.0.1:8443/healthz"},
		{"https", "[::]:9443", "https://127.0.0.1:9443/healthz"},
		{"http", "127.0.0.1:18080", "http://127.0.0.1:18080/healthz"},
		{"https", "[::1]:9443", "https://[::1]:9443/healthz"},
	}
	for _, tc := range cases {
		if got := buildHealthURL(tc.scheme, tc.addr); got != tc.want {
			t.Errorf("buildHealthURL(%q, %q) = %q, want %q", tc.scheme, tc.addr, got, tc.want)
		}
	}
}

func TestResolvePrivilegeIDs(t *testing.T) {
	tests := []struct {
		name    string
		env     map[string]string
		wantUID int
		wantGID int
		wantErr bool
	}{
		{
			name:    "defaults to 1000:1000 when unset",
			env:     map[string]string{},
			wantUID: 1000,
			wantGID: 1000,
		},
		{
			name:    "custom PUID and GUID",
			env:     map[string]string{"PUID": "1026", "GUID": "100"},
			wantUID: 1026,
			wantGID: 100,
		},
		{
			name:    "custom PUID and PGID fallback",
			env:     map[string]string{"PUID": "1026", "PGID": "100"},
			wantUID: 1026,
			wantGID: 100,
		},
		{
			name:    "GUID takes precedence over PGID",
			env:     map[string]string{"PUID": "1026", "PGID": "100", "GUID": "200"},
			wantUID: 1026,
			wantGID: 200,
		},
		{
			name:    "root 0:0 allowed explicitly",
			env:     map[string]string{"PUID": "0", "GUID": "0"},
			wantUID: 0,
			wantGID: 0,
		},
		{
			name:    "invalid non-numeric PUID rejected",
			env:     map[string]string{"PUID": "abc"},
			wantErr: true,
		},
		{
			name:    "negative GUID rejected",
			env:     map[string]string{"GUID": "-1"},
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			for _, k := range []string{"PUID", "GUID", "PGID"} {
				unsetEnvForTest(t, k)
			}
			for k, v := range tc.env {
				t.Setenv(k, v)
			}

			gotUID, gotGID, err := resolvePrivilegeIDs()
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got uid=%d gid=%d", gotUID, gotGID)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if gotUID != tc.wantUID || gotGID != tc.wantGID {
				t.Fatalf("got %d:%d, want %d:%d", gotUID, gotGID, tc.wantUID, tc.wantGID)
			}
		})
	}
}
