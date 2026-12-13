package main

import (
	"context"
	"embed"
	"encoding/json"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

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

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()

	dataDir := envOr("NOTIFY_DATA_DIR", "/data")
	certsDir := envOr("NOTIFY_CERTS_DIR", "/certs")
	httpAddr := envOr("NOTIFY_HTTP_ADDR", ":8080")
	httpsAddr := envOr("NOTIFY_HTTPS_ADDR", ":8443")
	issuerURL := envOr("NOTIFY_ISSUER_URL", "https://notify.local")

	if err := os.MkdirAll(filepath.Join(dataDir, "backups"), 0o750); err != nil {
		log.Fatalf("init data dir: %v", err)
	}

	tlsCfg, certInfo, err := tlsutil.LoadOrGenerateTLS(certsDir)
	if err != nil {
		log.Fatalf("init tls: %v", err)
	}
	log.Printf("[notify] TLS initialized: mode=%s subject=%q", certInfo.Mode, certInfo.Subject)

	dbDriver := envOr("NOTIFY_DB_DRIVER", "sqlite3")
	dbDSN := envOr("NOTIFY_DB_DSN", filepath.Join(dataDir, "notify.db"))
	database, err := db.Open(ctx, db.Config{
		Driver:        dbDriver,
		DSN:           dbDSN,
		BackupDir:     filepath.Join(dataDir, "backups"),
		RetentionDays: 14,
	})
	if err != nil {
		log.Fatalf("init database: %v", err)
	}
	defer database.DB.Close()

	cacheStore := cache.NewHybridCache(ctx, os.Getenv("NOTIFY_REDIS_ADDR"), os.Getenv("NOTIFY_REDIS_PASSWORD"), database.DB)
	log.Printf("[notify] Database=%s Cache=%s", database.Driver, cacheStore.Driver())

	// Periodic database backup worker with retention pruning
	go func() {
		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if path, bErr := database.RunBackup(ctx); bErr == nil && path != "" {
					log.Printf("[notify] Scheduled backup written: %s", path)
				}
			}
		}
	}()

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": "ok",
			"db":     database.Driver,
			"cache":  cacheStore.Driver(),
			"tls":    certInfo.Mode,
		})
	})

	// Built-in OIDC Provider Discovery Document
	mux.HandleFunc("/.well-known/openid-configuration", func(w http.ResponseWriter, _ *http.Request) {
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

	// Embedded SPA Web UI
	if sub, err := fs.Sub(embeddedWeb, "web/dist"); err == nil {
		mux.Handle("/", http.FileServer(http.FS(sub)))
	}

	httpSrv := &http.Server{Addr: httpAddr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	httpsSrv := &http.Server{Addr: httpsAddr, Handler: mux, TLSConfig: tlsCfg, ReadHeaderTimeout: 10 * time.Second}

	go func() {
		log.Printf("[notify] HTTP listening on %s", httpAddr)
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server: %v", err)
		}
	}()

	go func() {
		log.Printf("[notify] HTTPS listening on %s", httpsAddr)
		if err := httpsSrv.ListenAndServeTLS("", ""); err != nil && err != http.ErrServerClosed {
			log.Fatalf("https server: %v", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()
	_ = httpSrv.Shutdown(shutdownCtx)
	_ = httpsSrv.Shutdown(shutdownCtx)
}
