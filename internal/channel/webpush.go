package channel

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/hkdf"
)

var webPushHTTPClient = &http.Client{Timeout: 12 * time.Second}

// WebPushSubscription holds a browser PushSubscription endpoint and RFC 8291 keys.
type WebPushSubscription struct {
	Endpoint string
	P256dh   string
	Auth     string
}

// WebPushOptions configures RFC 8292 VAPID signing and HTTP push headers.
type WebPushOptions struct {
	VAPIDPublicKey  string
	VAPIDPrivateKey string
	VAPIDSubject    string
	TTL             int
	Urgency         string
}

// WebPushResult describes the outcome of a single browser push gateway delivery.
type WebPushResult struct {
	OK          bool
	StatusCode  int
	LatencyMs   int64
	ShouldPrune bool
	Detail      string
}

// BuildWebPushPayload constructs the JSON notification payload consumed by /sw.js.
func BuildWebPushPayload(title, content, priority, targetURL, requestID, source string) ([]byte, error) {
	safeTitle := strings.TrimSpace(title)
	if safeTitle == "" {
		safeTitle = "notify"
	}
	if len([]rune(safeTitle)) > 140 {
		safeTitle = string([]rune(safeTitle)[:140])
	}
	safeBody := strings.TrimSpace(content)
	if safeBody == "" {
		safeBody = safeTitle
	}
	if len([]rune(safeBody)) > 900 {
		safeBody = string([]rune(safeBody)[:900])
	}
	if priority == "" {
		priority = "normal"
	}
	if targetURL == "" {
		targetURL = "/"
	}
	if source == "" {
		source = "api"
	}
	nowMs := time.Now().UnixMilli()
	tag := fmt.Sprintf("notify-%d", nowMs)
	if requestID != "" {
		tag = "notify-" + requestID
	}
	requireInteraction := priority != "low"
	return json.Marshal(map[string]any{
		"title":              safeTitle,
		"body":               safeBody,
		"content":            safeBody,
		"icon":               "/pwa-192x192.png",
		"badge":              "/pwa-192x192.png",
		"priority":           priority,
		"requireInteraction": requireInteraction,
		"silent":             false,
		"renotify":           true,
		"source":             source,
		"url":                targetURL,
		"requestId":          requestID,
		"tag":                tag,
		"timestamp":          nowMs,
	})
}

func decodeBase64URLFlexible(raw string) ([]byte, error) {
	s := strings.TrimSpace(raw)
	s = strings.ReplaceAll(s, "+", "-")
	s = strings.ReplaceAll(s, "/", "_")
	s = strings.TrimRight(s, "=")
	return base64.RawURLEncoding.DecodeString(s)
}

func parseVAPIDKeyPair(pubB64, privB64 string) (*ecdsa.PrivateKey, string, error) {
	privBytes, err := decodeBase64URLFlexible(privB64)
	if err != nil {
		return nil, "", fmt.Errorf("invalid VAPID private key encoding: %w", err)
	}
	if len(privBytes) != 32 {
		return nil, "", fmt.Errorf("invalid VAPID private key length: got %d, want 32", len(privBytes))
	}
	curve := elliptic.P256()
	d := new(big.Int).SetBytes(privBytes)

	var x, y *big.Int
	var canonicalPub []byte
	if pubBytes, err := decodeBase64URLFlexible(pubB64); err == nil && len(pubBytes) == 65 && pubBytes[0] == 0x04 {
		x = new(big.Int).SetBytes(pubBytes[1:33])
		y = new(big.Int).SetBytes(pubBytes[33:65])
		canonicalPub = pubBytes
	} else {
		x, y = curve.ScalarBaseMult(d.Bytes())
		canonicalPub = make([]byte, 65)
		canonicalPub[0] = 0x04
		xb := x.Bytes()
		yb := y.Bytes()
		copy(canonicalPub[1+(32-len(xb)):33], xb)
		copy(canonicalPub[33+(32-len(yb)):65], yb)
	}

	key := &ecdsa.PrivateKey{
		PublicKey: ecdsa.PublicKey{
			Curve: curve,
			X:     x,
			Y:     y,
		},
		D: d,
	}
	return key, base64.RawURLEncoding.EncodeToString(canonicalPub), nil
}

func buildVAPIDAuthHeader(endpoint string, opts WebPushOptions) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return "", errors.New("push endpoint must be a valid https URL")
	}
	host := u.Host
	if strings.HasSuffix(host, ":443") {
		host = strings.TrimSuffix(host, ":443")
	}
	aud := u.Scheme + "://" + host

	subject := strings.TrimSpace(opts.VAPIDSubject)
	if subject == "" || (!strings.HasPrefix(subject, "mailto:") && !strings.HasPrefix(subject, "https://")) {
		subject = "mailto:admin@notify.local"
	}

	privKey, pubB64, err := parseVAPIDKeyPair(opts.VAPIDPublicKey, opts.VAPIDPrivateKey)
	if err != nil {
		return "", err
	}

	headerJSON := []byte(`{"typ":"JWT","alg":"ES256"}`)
	claimsJSON, err := json.Marshal(map[string]any{
		"aud": aud,
		"exp": time.Now().UTC().Add(12 * time.Hour).Unix(),
		"sub": subject,
	})
	if err != nil {
		return "", err
	}

	signingInput := base64.RawURLEncoding.EncodeToString(headerJSON) + "." + base64.RawURLEncoding.EncodeToString(claimsJSON)
	digest := sha256.Sum256([]byte(signingInput))
	r, s, err := ecdsa.Sign(rand.Reader, privKey, digest[:])
	if err != nil {
		return "", fmt.Errorf("VAPID JWT signing failed: %w", err)
	}

	sig := make([]byte, 64)
	rBytes := r.Bytes()
	sBytes := s.Bytes()
	copy(sig[32-len(rBytes):32], rBytes)
	copy(sig[64-len(sBytes):64], sBytes)

	token := signingInput + "." + base64.RawURLEncoding.EncodeToString(sig)
	return fmt.Sprintf("vapid t=%s, k=%s", token, pubB64), nil
}

// encryptAES128GCM encrypts payload per RFC 8291 & RFC 8188 (aes128gcm content coding).
func encryptAES128GCM(payload []byte, p256dhB64, authB64 string) ([]byte, error) {
	uaPubBytes, err := decodeBase64URLFlexible(p256dhB64)
	if err != nil {
		return nil, fmt.Errorf("invalid subscription p256dh key: %w", err)
	}
	if len(uaPubBytes) != 65 || uaPubBytes[0] != 0x04 {
		return nil, fmt.Errorf("unexpected subscription p256dh key length %d", len(uaPubBytes))
	}
	authSecret, err := decodeBase64URLFlexible(authB64)
	if err != nil {
		return nil, fmt.Errorf("invalid subscription auth secret: %w", err)
	}
	if len(authSecret) != 16 {
		return nil, fmt.Errorf("unexpected subscription auth secret length %d", len(authSecret))
	}

	uaPub, err := ecdh.P256().NewPublicKey(uaPubBytes)
	if err != nil {
		return nil, fmt.Errorf("invalid P-256 subscriber public key: %w", err)
	}
	asPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("ephemeral ECDH key generation failed: %w", err)
	}
	asPubBytes := asPriv.PublicKey().Bytes()

	sharedSecret, err := asPriv.ECDH(uaPub)
	if err != nil {
		return nil, fmt.Errorf("ECDH key agreement failed: %w", err)
	}

	salt := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return nil, fmt.Errorf("salt generation failed: %w", err)
	}

	// RFC 8291 Section 3.3: IKM = HKDF(salt=auth_secret, IKM=ecdh_secret, info="WebPush: info\x00"||ua_pub||as_pub, L=32)
	keyInfo := make([]byte, 0, len("WebPush: info\x00")+len(uaPubBytes)+len(asPubBytes))
	keyInfo = append(keyInfo, []byte("WebPush: info\x00")...)
	keyInfo = append(keyInfo, uaPubBytes...)
	keyInfo = append(keyInfo, asPubBytes...)
	ikm := make([]byte, 32)
	if _, err := io.ReadFull(hkdf.New(sha256.New, sharedSecret, authSecret, keyInfo), ikm); err != nil {
		return nil, fmt.Errorf("RFC 8291 IKM derivation failed: %w", err)
	}

	// RFC 8188 Section 2.2 & 2.3: PRK = HKDF-Extract(salt, IKM), CEK (16B) & NONCE (12B)
	prk := hkdf.Extract(sha256.New, ikm, salt)
	cek := make([]byte, 16)
	if _, err := io.ReadFull(hkdf.Expand(sha256.New, prk, []byte("Content-Encoding: aes128gcm\x00")), cek); err != nil {
		return nil, fmt.Errorf("RFC 8188 CEK derivation failed: %w", err)
	}
	nonce := make([]byte, 12)
	if _, err := io.ReadFull(hkdf.Expand(sha256.New, prk, []byte("Content-Encoding: nonce\x00")), nonce); err != nil {
		return nil, fmt.Errorf("RFC 8188 nonce derivation failed: %w", err)
	}

	// RFC 8188 final record delimiter 0x02
	recordPlain := make([]byte, len(payload)+1)
	copy(recordPlain, payload)
	recordPlain[len(payload)] = 0x02

	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	ciphertext := gcm.Seal(nil, nonce, recordPlain, nil)

	rs := uint32(4096)
	if needed := uint32(len(recordPlain) + 16); needed > rs {
		rs = needed
	}

	// Header: salt (16) || rs (4) || idlen (1) || keyid (65) = 86 bytes
	out := make([]byte, 0, 16+4+1+len(asPubBytes)+len(ciphertext))
	out = append(out, salt...)
	var rsBuf [4]byte
	binary.BigEndian.PutUint32(rsBuf[:], rs)
	out = append(out, rsBuf[:]...)
	out = append(out, byte(len(asPubBytes)))
	out = append(out, asPubBytes...)
	out = append(out, ciphertext...)
	return out, nil
}

// SendWebPush encrypts payload per RFC 8291 (aes128gcm) and delivers it with RFC 8292 VAPID auth.
func SendWebPush(ctx context.Context, sub WebPushSubscription, payload []byte, opts WebPushOptions) WebPushResult {
	start := time.Now()
	if err := ValidatePublicURL(sub.Endpoint); err != nil {
		return WebPushResult{
			OK:        false,
			LatencyMs: time.Since(start).Milliseconds(),
			Detail:    "SSRF guard blocked push endpoint: " + err.Error(),
		}
	}

	gatewayHost := "push-gateway"
	if parsed, err := url.Parse(sub.Endpoint); err == nil && parsed.Hostname() != "" {
		gatewayHost = parsed.Hostname()
	}

	encryptedBody, err := encryptAES128GCM(payload, sub.P256dh, sub.Auth)
	if err != nil {
		return WebPushResult{
			OK:        false,
			LatencyMs: time.Since(start).Milliseconds(),
			Detail:    fmt.Sprintf("%s: encryption error: %v", gatewayHost, err),
		}
	}

	authHeader, err := buildVAPIDAuthHeader(sub.Endpoint, opts)
	if err != nil {
		return WebPushResult{
			OK:        false,
			LatencyMs: time.Since(start).Milliseconds(),
			Detail:    fmt.Sprintf("%s: VAPID error: %v", gatewayHost, err),
		}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, sub.Endpoint, bytes.NewReader(encryptedBody))
	if err != nil {
		return WebPushResult{
			OK:        false,
			LatencyMs: time.Since(start).Milliseconds(),
			Detail:    fmt.Sprintf("%s: request error: %v", gatewayHost, err),
		}
	}

	ttl := opts.TTL
	if ttl <= 0 {
		ttl = 3600
	}
	urgency := opts.Urgency
	if urgency == "" {
		urgency = "normal"
	}

	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("TTL", strconv.Itoa(ttl))
	req.Header.Set("Urgency", urgency)
	req.Header.Set("Authorization", authHeader)

	resp, err := webPushHTTPClient.Do(req)
	latency := time.Since(start).Milliseconds()
	if latency <= 0 {
		latency = 1
	}
	if err != nil {
		return WebPushResult{
			OK:        false,
			LatencyMs: latency,
			Detail:    fmt.Sprintf("%s: network error: %v", gatewayHost, err),
		}
	}
	defer resp.Body.Close()

	respSnippet := ""
	if rawResp, rErr := io.ReadAll(io.LimitReader(resp.Body, 512)); rErr == nil {
		respSnippet = strings.TrimSpace(string(rawResp))
	}

	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return WebPushResult{
			OK:         true,
			StatusCode: resp.StatusCode,
			LatencyMs:  latency,
			Detail:     fmt.Sprintf("HTTP %d Accepted by %s (RFC 8291/VAPID)", resp.StatusCode, gatewayHost),
		}
	}

	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
		detail := fmt.Sprintf("%s: HTTP %d Subscription expired or unsubscribed — pruned automatically", gatewayHost, resp.StatusCode)
		if respSnippet != "" {
			detail += " (" + respSnippet + ")"
		}
		return WebPushResult{
			OK:          false,
			StatusCode:  resp.StatusCode,
			LatencyMs:   latency,
			ShouldPrune: true,
			Detail:      detail,
		}
	}

	detail := fmt.Sprintf("%s: HTTP %d", gatewayHost, resp.StatusCode)
	if respSnippet != "" {
		detail += " (" + respSnippet + ")"
	}
	return WebPushResult{
		OK:         false,
		StatusCode: resp.StatusCode,
		LatencyMs:  latency,
		Detail:     detail,
	}
}
