package channel

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

var httpClient = &http.Client{Timeout: 8 * time.Second}

// ValidatePublicURL blocks loopback, link-local, and private RFC1918 addresses to prevent SSRF.
func ValidatePublicURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return errors.New("only http and https schemes are allowed")
	}
	host := strings.ToLower(u.Hostname())
	if host == "" || host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "169.254.169.254" || strings.HasSuffix(host, ".internal") {
		return errors.New("loopback, metadata, and internal hosts are blocked")
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
			return errors.New("private IP targets are blocked")
		}
	}
	return nil
}

// ValidateConfigURLs checks all standard outbound URL config keys against SSRF rules.
func ValidateConfigURLs(cfg map[string]string) error {
	if cfg == nil {
		return nil
	}
	keys := []string{"webhookUrl", "url", "serverUrl", "apiBase", "endpoint"}
	for _, k := range keys {
		if v := strings.TrimSpace(cfg[k]); v != "" {
			if err := ValidatePublicURL(v); err != nil {
				return fmt.Errorf("%s: %w", k, err)
			}
		}
	}
	return nil
}

// SendSignedWebhook delivers an HMAC-SHA256 signed JSON webhook payload.
func SendSignedWebhook(ctx context.Context, targetURL, secret string, payload map[string]any) error {
	return sendJSONRequest(ctx, http.MethodPost, targetURL, secret, payload)
}

func sendJSONRequest(ctx context.Context, method, targetURL, secret string, payload map[string]any) error {
	if err := ValidatePublicURL(targetURL); err != nil {
		return fmt.Errorf("ssrf guard: %w", err)
	}
	if method != http.MethodPut {
		method = http.MethodPost
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, method, targetURL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if secret != "" {
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write(body)
		req.Header.Set("X-Notify-Signature-256", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		bodySnippet := ""
		if raw, rErr := io.ReadAll(io.LimitReader(resp.Body, 300)); rErr == nil {
			bodySnippet = strings.TrimSpace(string(raw))
		}
		if bodySnippet != "" {
			return fmt.Errorf("upstream returned HTTP %d: %s", resp.StatusCode, bodySnippet)
		}
		return fmt.Errorf("upstream returned HTTP %d", resp.StatusCode)
	}
	return nil
}

// DispatchChannel dispatches a notification payload formatted for each supported channel protocol.
func DispatchChannel(ctx context.Context, chType string, cfg map[string]string, secret, title, content, priority string) error {
	if cfg == nil {
		cfg = map[string]string{}
	}
	switch chType {
	case "wecom":
		target := strings.TrimSpace(cfg["webhookUrl"])
		if target == "" {
			return errors.New("WeCom webhookUrl is not configured")
		}
		payload := map[string]any{
			"msgtype": "markdown",
			"markdown": map[string]any{
				"content": fmt.Sprintf("### %s\n%s", title, content),
			},
		}
		return sendJSONRequest(ctx, http.MethodPost, target, "", payload)

	case "dingtalk":
		target := strings.TrimSpace(cfg["webhookUrl"])
		if target == "" {
			return errors.New("DingTalk webhookUrl is not configured")
		}
		if secret != "" {
			ts := strconv.FormatInt(time.Now().UnixMilli(), 10)
			toSign := ts + "\n" + secret
			mac := hmac.New(sha256.New, []byte(secret))
			mac.Write([]byte(toSign))
			sig := url.QueryEscape(base64.StdEncoding.EncodeToString(mac.Sum(nil)))
			sep := "&"
			if !strings.Contains(target, "?") {
				sep = "?"
			}
			target = fmt.Sprintf("%s%stimestamp=%s&sign=%s", target, sep, ts, sig)
		}
		text := content
		if kw := strings.TrimSpace(cfg["keyword"]); kw != "" && !strings.Contains(title+content, kw) {
			text = fmt.Sprintf("[%s] %s", kw, content)
		}
		payload := map[string]any{
			"msgtype": "markdown",
			"markdown": map[string]any{
				"title": title,
				"text":  fmt.Sprintf("### %s\n%s", title, text),
			},
		}
		return sendJSONRequest(ctx, http.MethodPost, target, "", payload)

	case "feishu":
		target := strings.TrimSpace(cfg["webhookUrl"])
		if target == "" {
			return errors.New("Feishu webhookUrl is not configured")
		}
		color := strings.TrimSpace(cfg["cardColor"])
		if color == "" {
			color = "blue"
		}
		payload := map[string]any{
			"msg_type": "interactive",
			"card": map[string]any{
				"header": map[string]any{
					"title":    map[string]any{"tag": "plain_text", "content": title},
					"template": color,
				},
				"elements": []any{
					map[string]any{"tag": "markdown", "content": content},
				},
			},
		}
		if secret != "" {
			ts := strconv.FormatInt(time.Now().Unix(), 10)
			mac := hmac.New(sha256.New, []byte(ts+"\n"+secret))
			payload["timestamp"] = ts
			payload["sign"] = base64.StdEncoding.EncodeToString(mac.Sum(nil))
		}
		return sendJSONRequest(ctx, http.MethodPost, target, "", payload)

	case "telegram":
		chatID := strings.TrimSpace(cfg["chatId"])
		if chatID == "" || strings.TrimSpace(secret) == "" {
			return errors.New("Telegram chatId and Bot Token are required")
		}
		apiBase := strings.TrimRight(strings.TrimSpace(cfg["apiBase"]), "/")
		if apiBase == "" {
			apiBase = "https://api.telegram.org"
		}
		target := fmt.Sprintf("%s/bot%s/sendMessage", apiBase, strings.TrimSpace(secret))
		payload := map[string]any{
			"chat_id": chatID,
			"text":    fmt.Sprintf("%s\n\n%s", title, content),
		}
		if pm := strings.TrimSpace(cfg["parseMode"]); pm == "HTML" || pm == "Markdown" {
			payload["parse_mode"] = pm
		}
		return sendJSONRequest(ctx, http.MethodPost, target, "", payload)

	case "slack":
		target := strings.TrimSpace(cfg["webhookUrl"])
		if target == "" {
			return errors.New("Slack webhookUrl is not configured")
		}
		payload := map[string]any{
			"text": fmt.Sprintf("*%s*\n%s", title, content),
		}
		if ch := strings.TrimSpace(cfg["channel"]); ch != "" {
			payload["channel"] = ch
		}
		return sendJSONRequest(ctx, http.MethodPost, target, "", payload)

	case "bark":
		serverURL := strings.TrimRight(strings.TrimSpace(cfg["serverUrl"]), "/")
		if serverURL == "" {
			serverURL = "https://api.day.app"
		}
		if strings.TrimSpace(secret) == "" {
			return errors.New("Bark Device Key is required")
		}
		target := fmt.Sprintf("%s/%s", serverURL, url.PathEscape(strings.TrimSpace(secret)))
		payload := map[string]any{
			"title": title,
			"body":  content,
		}
		if grp := strings.TrimSpace(cfg["group"]); grp != "" {
			payload["group"] = grp
		}
		if snd := strings.TrimSpace(cfg["sound"]); snd != "" {
			payload["sound"] = snd
		}
		return sendJSONRequest(ctx, http.MethodPost, target, "", payload)

	case "pushplus":
		target := strings.TrimSpace(cfg["endpoint"])
		if target == "" {
			target = "https://www.pushplus.plus/send"
		}
		if strings.TrimSpace(secret) == "" {
			return errors.New("PushPlus Token is required")
		}
		tmpl := strings.TrimSpace(cfg["template"])
		if tmpl == "" {
			tmpl = "markdown"
		}
		payload := map[string]any{
			"token":    strings.TrimSpace(secret),
			"title":    title,
			"content":  content,
			"template": tmpl,
		}
		if topic := strings.TrimSpace(cfg["topic"]); topic != "" {
			payload["topic"] = topic
		}
		return sendJSONRequest(ctx, http.MethodPost, target, "", payload)

	default:
		target := strings.TrimSpace(cfg["url"])
		if target == "" {
			target = strings.TrimSpace(cfg["webhookUrl"])
		}
		if target == "" {
			target = strings.TrimSpace(cfg["endpoint"])
		}
		if target == "" {
			return errors.New("Webhook URL is not configured on channel")
		}
		method := strings.ToUpper(strings.TrimSpace(cfg["method"]))
		if method != http.MethodPut {
			method = http.MethodPost
		}
		return sendJSONRequest(ctx, method, target, secret, map[string]any{
			"title":     title,
			"content":   content,
			"priority":  priority,
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		})
	}
}
