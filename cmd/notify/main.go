package main

import (
	"context"
	"crypto/tls"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/acme/notify/internal/api"
	"github.com/acme/notify/internal/cache"
	"github.com/acme/notify/internal/db"
	"github.com/acme/notify/internal/tlsutil"
)

//go:embed web/dist/*
var embeddedWeb embed.FS

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func envBool(key string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(key))) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

func envInt(key string, fallback int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}

func isDisabledValue(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "", "0", "-1", "off", "false", "no", "none", "disabled":
		return true
	default:
		return false
	}
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func normalizeListenAddr(raw string) string {
	v := strings.TrimSpace(raw)
	if isAllDigits(v) {
		return ":" + v
	}
	return v
}

// resolveListenAddr resolves the listen address and enabled flag for HTTP/HTTPS.
// Priority:
//  1. enabledKey (e.g., NOTIFY_HTTP_ENABLED=false disables the listener)
//  2. addrKey    (e.g., NOTIFY_HTTP_ADDR=:9080, 127.0.0.1:9080, 9080, or off/0/false/"" to disable)
//  3. portKey    (e.g., NOTIFY_HTTP_PORT=9080, or off/0/false/"" to disable)
//  4. defaultPort fallback (e.g., "8080" -> ":8080")
func resolveListenAddr(addrKey, portKey, enabledKey, defaultPort string) (string, bool) {
	if v, ok := os.LookupEnv(enabledKey); ok {
		if isDisabledValue(v) {
			return "", false
		}
	}
	if v, ok := os.LookupEnv(addrKey); ok {
		if isDisabledValue(v) {
			return "", false
		}
		return normalizeListenAddr(v), true
	}
	if v, ok := os.LookupEnv(portKey); ok {
		if isDisabledValue(v) {
			return "", false
		}
		return normalizeListenAddr(v), true
	}
	return ":" + defaultPort, true
}

func buildHealthURL(scheme, listenAddr string) string {
	host, port, err := net.SplitHostPort(listenAddr)
	if err != nil {
		return fmt.Sprintf("%s://127.0.0.1:8080/healthz", scheme)
	}
	if host == "" || host == "0.0.0.0" || host == "::" || host == "*" {
		host = "127.0.0.1"
	}
	return fmt.Sprintf("%s://%s/healthz", scheme, net.JoinHostPort(host, port))
}

func runHealthcheck() int {
	httpAddr, httpEnabled := resolveListenAddr("NOTIFY_HTTP_ADDR", "NOTIFY_HTTP_PORT", "NOTIFY_HTTP_ENABLED", "8080")
	httpsAddr, httpsEnabled := resolveListenAddr("NOTIFY_HTTPS_ADDR", "NOTIFY_HTTPS_PORT", "NOTIFY_HTTPS_ENABLED", "8443")

	var targetURL string
	var client *http.Client
	switch {
	case httpEnabled:
		targetURL = buildHealthURL("http", httpAddr)
		client = &http.Client{Timeout: 4 * time.Second}
	case httpsEnabled:
		targetURL = buildHealthURL("https", httpsAddr)
		client = &http.Client{
			Timeout: 4 * time.Second,
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
			},
		}
	default:
		log.Printf("[notify] healthcheck failed: both HTTP and HTTPS listeners are disabled")
		return 1
	}

	resp, err := client.Get(targetURL)
	if err != nil {
		log.Printf("[notify] healthcheck request to %s failed: %v", targetURL, err)
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		log.Printf("[notify] healthcheck returned HTTP %d from %s", resp.StatusCode, targetURL)
		return 1
	}
	return 0
}

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "-healthcheck" || os.Args[1] == "--healthcheck" || os.Args[1] == "healthcheck") {
		os.Exit(runHealthcheck())
	}

	dataDir := envOr("NOTIFY_DATA_DIR", "/data")
	if err := dropPrivileges(dataDir); err != nil {
		log.Fatalf("[notify] drop privileges: %v", err)
	}

	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()

	certsDir := envOr("NOTIFY_CERTS_DIR", "/certs")
	httpAddr, httpEnabled := resolveListenAddr("NOTIFY_HTTP_ADDR", "NOTIFY_HTTP_PORT", "NOTIFY_HTTP_ENABLED", "8080")
	httpsAddr, httpsEnabled := resolveListenAddr("NOTIFY_HTTPS_ADDR", "NOTIFY_HTTPS_PORT", "NOTIFY_HTTPS_ENABLED", "8443")

	if !httpEnabled && !httpsEnabled {
		log.Fatal("[notify] both HTTP and HTTPS listeners are disabled; at least one must be enabled")
	}

	if err := os.MkdirAll(filepath.Join(dataDir, "backups"), 0o750); err != nil {
		log.Fatalf("init data dir: %v", err)
	}

	var tlsCfg *tls.Config
	certInfo := tlsutil.CertInfo{Mode: "disabled"}
	if httpsEnabled {
		var err error
		tlsCfg, certInfo, err = tlsutil.LoadOrGenerateTLS(certsDir)
		if err != nil {
			log.Fatalf("init tls: %v", err)
		}
		log.Printf("[notify] TLS initialized: mode=%s subject=%q", certInfo.Mode, certInfo.Subject)
	} else {
		log.Printf("[notify] HTTPS listener disabled; skipping TLS initialization")
	}

	envDefaults := api.BootstrapConfig{
		DBDriver: envOr("NOTIFY_DB_DRIVER", "sqlite3"),
		DBDSN:    envOr("NOTIFY_DB_DSN", filepath.Join(dataDir, "notify.db")),
		Redis: cache.RedisConfig{
			Addr:     strings.TrimSpace(os.Getenv("NOTIFY_REDIS_ADDR")),
			Username: strings.TrimSpace(os.Getenv("NOTIFY_REDIS_USERNAME")),
			Password: os.Getenv("NOTIFY_REDIS_PASSWORD"),
			DB:       envInt("NOTIFY_REDIS_DB", 0),
			TLS:      envBool("NOTIFY_REDIS_TLS"),
		},
		IssuerURL:           envOr("NOTIFY_ISSUER_URL", "https://notify.local"),
		BackupEnabled:       true,
		BackupIntervalHours: 24,
		BackupRetentionDays: 14,
		SMTPStrategy:        "failover",
		OAuthIssuer:         envOr("OAUTH_ISSUER", "https://auth.wimotek.com"),
		OAuthClientID:       envOr("OAUTH_CLIENT_ID", "wimotek_d56a6c9a7664"),
		OAuthClientSecret:   os.Getenv("OAUTH_CLIENT_SECRET"),
		OAuthRedirectURI:    strings.TrimSpace(os.Getenv("OAUTH_REDIRECT_URI")),
		AllowNewUserReg:     true,
		TurnstileSiteKey:    strings.TrimSpace(os.Getenv("TURNSTILE_SITE_KEY")),
		TurnstileSecretKey:  strings.TrimSpace(os.Getenv("TURNSTILE_SECRET_KEY")),
		VAPIDSubject:        envOr("VAPID_SUBJECT", "mailto:admin@notify.local"),
		VAPIDPublicKey:      strings.TrimSpace(os.Getenv("VAPID_PUBLIC_KEY")),
		VAPIDPrivateKey:     strings.TrimSpace(os.Getenv("VAPID_PRIVATE_KEY")),
	}
	bootCfg := api.LoadBootstrapConfig(dataDir, envDefaults)

	database, err := db.Open(ctx, db.Config{
		Driver:        bootCfg.DBDriver,
		DSN:           bootCfg.DBDSN,
		BackupDir:     filepath.Join(dataDir, "backups"),
		RetentionDays: bootCfg.BackupRetentionDays,
	})
	if err != nil {
		log.Fatalf("init database: %v", err)
	}
	defer database.DB.Close()

	cacheStore := cache.NewHybridCache(ctx, bootCfg.Redis, database.DB)
	log.Printf("[notify] Database=%s Cache=%s Initialized=%v", database.Driver, cacheStore.Driver(), bootCfg.Initialized)

	apiSrv := api.NewServer(dataDir, certInfo, bootCfg, database, cacheStore)

	// Periodic database backup worker with retention pruning
	go func() {
		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if path, bErr := apiSrv.RunScheduledBackup(ctx); bErr == nil && path != "" {
					log.Printf("[notify] Scheduled backup written: %s", path)
				}
			}
		}
	}()

	// Background Calendar / Lunar Applet scheduler worker (20s poll with per-minute dedupe)
	go func() {
		ticker := time.NewTicker(20 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				if fired := apiSrv.RunDueCalendarApplets(ctx, now); fired > 0 {
					log.Printf("[notify] Calendar scheduler fired %d applet(s)", fired)
				}
			}
		}
	}()

	mux := http.NewServeMux()
	apiSrv.RegisterRoutes(mux)

	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		httpStatus := httpAddr
		if !httpEnabled {
			httpStatus = "disabled"
		}
		httpsStatus := httpsAddr
		if !httpsEnabled {
			httpsStatus = "disabled"
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": "ok",
			"db":     apiSrv.DBDriver(),
			"cache":  apiSrv.CacheDriver(),
			"tls":    certInfo.Mode,
			"http":   httpStatus,
			"https":  httpsStatus,
		})
	})

	// Built-in OIDC Provider Discovery Document
	mux.HandleFunc("/.well-known/openid-configuration", func(w http.ResponseWriter, _ *http.Request) {
		issuerURL := apiSrv.IssuerURL()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"issuer":                                issuerURL,
			"authorization_endpoint":                issuerURL + "/oauth2/authorize",
			"token_endpoint":                        issuerURL + "/oauth2/token",
			"userinfo_endpoint":                     issuerURL + "/oauth2/userinfo",
			"jwks_uri":                              issuerURL + "/.well-known/jwks.json",
			"response_types_supported":              []string{"code", "id_token"},
			"subject_types_supported":               []string{"public"},
			"id_token_signing_alg_values_supported": []string{"RS256", "ES256"},
		})
	})

	// Embedded SPA Web UI (with clean index.html fallback & PWA headers)
	if sub, err := fs.Sub(embeddedWeb, "web/dist"); err == nil {
		fileServer := http.FileServer(http.FS(sub))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/sw.js" {
				w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
				w.Header().Set("Service-Worker-Allowed", "/")
			} else if r.URL.Path == "/manifest.webmanifest" {
				w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
			}
			clean := strings.TrimPrefix(filepath.Clean(r.URL.Path), "/")
			if clean == "" || clean == "." {
				fileServer.ServeHTTP(w, r)
				return
			}
			if _, statErr := fs.Stat(sub, clean); statErr == nil {
				fileServer.ServeHTTP(w, r)
				return
			}
			// SPA fallback to index.html
			r2 := r.Clone(r.Context())
			r2.URL.Path = "/"
			fileServer.ServeHTTP(w, r2)
		})
	}

	rootHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("[notify] panic recovered on %s %s: %v", r.Method, r.URL.Path, rec)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`{"error":"Internal server error"}`))
			}
		}()
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		mux.ServeHTTP(w, r)
	})

	var httpSrv *http.Server
	if httpEnabled {
		httpSrv = &http.Server{Addr: httpAddr, Handler: rootHandler, ReadHeaderTimeout: 10 * time.Second}
		go func() {
			log.Printf("[notify] HTTP listening on %s", httpAddr)
			if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				log.Fatalf("http server: %v", err)
			}
		}()
	} else {
		log.Printf("[notify] HTTP listener disabled")
	}

	var httpsSrv *http.Server
	if httpsEnabled {
		httpsSrv = &http.Server{Addr: httpsAddr, Handler: rootHandler, TLSConfig: tlsCfg, ReadHeaderTimeout: 10 * time.Second}
		go func() {
			log.Printf("[notify] HTTPS listening on %s", httpsAddr)
			if err := httpsSrv.ListenAndServeTLS("", ""); err != nil && err != http.ErrServerClosed {
				log.Fatalf("https server: %v", err)
			}
		}()
	}

	<-ctx.Done()
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()
	if httpSrv != nil {
		_ = httpSrv.Shutdown(shutdownCtx)
	}
	if httpsSrv != nil {
		_ = httpsSrv.Shutdown(shutdownCtx)
	}
}
