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
	"sync"
	"time"
)

var httpClient = &http.Client{
	Timeout: 8 * time.Second,
	CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

type wecomTokenCacheEntry struct {
	token     string
	expiresAt time.Time
}

var (
	wecomTokenMu    sync.Mutex
	wecomTokenCache = map[string]wecomTokenCacheEntry{}
)

func extractWeComBotKey(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if u, err := url.Parse(trimmed); err == nil && (u.Scheme == "http" || u.Scheme == "https") {
		if k := strings.TrimSpace(u.Query().Get("key")); k != "" {
			return k
		}
	}
	return trimmed
}

func checkWeComAPIError(rawBody []byte) error {
	if len(rawBody) == 0 {
		return nil
	}
	var res struct {
		ErrCode int    `json:"errcode"`
		ErrMsg  string `json:"errmsg"`
	}
	if err := json.Unmarshal(rawBody, &res); err == nil && res.ErrCode != 0 {
		return fmt.Errorf("wecom api error %d: %s", res.ErrCode, res.ErrMsg)
	}
	return nil
}

func getWeComAppAccessToken(ctx context.Context, corpID, corpSecret string) (string, error) {
	sum := sha256.Sum256([]byte(corpID + "\x00" + corpSecret))
	cacheKey := hex.EncodeToString(sum[:])

	wecomTokenMu.Lock()
	if entry, ok := wecomTokenCache[cacheKey]; ok && time.Now().Before(entry.expiresAt) {
		tok := entry.token
		wecomTokenMu.Unlock()
		return tok, nil
	}
	wecomTokenMu.Unlock()

	q := url.Values{}
	q.Set("corpid", corpID)
	q.Set("corpsecret", corpSecret)
	tokenURL := "https://qyapi.weixin.qq.com/cgi-bin/gettoken?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, tokenURL, nil)
	if err != nil {
		return "", err
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 8192))
	if err != nil {
		return "", err
	}
	if resp.StatusCode >= 300 {
		return "", fmt.Errorf("wecom gettoken HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var payload struct {
		ErrCode     int    `json:"errcode"`
		ErrMsg      string `json:"errmsg"`
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return "", fmt.Errorf("wecom gettoken invalid JSON: %w", err)
	}
	if payload.ErrCode != 0 || payload.AccessToken == "" {
		return "", fmt.Errorf("wecom gettoken failed (%d): %s", payload.ErrCode, payload.ErrMsg)
	}
	ttl := payload.ExpiresIn - 120
	if ttl < 60 {
		ttl = 60
	}
	wecomTokenMu.Lock()
	wecomTokenCache[cacheKey] = wecomTokenCacheEntry{
		token:     payload.AccessToken,
		expiresAt: time.Now().Add(time.Duration(ttl) * time.Second),
	}
	wecomTokenMu.Unlock()
	return payload.AccessToken, nil
}

func sendWeComJSON(ctx context.Context, targetURL string, payload map[string]any) error {
	if err := ValidatePublicURL(targetURL); err != nil {
		return fmt.Errorf("ssrf guard: %w", err)
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode >= 300 {
		if snippet := strings.TrimSpace(string(raw)); snippet != "" {
			return fmt.Errorf("upstream returned HTTP %d: %s", resp.StatusCode, snippet)
		}
		return fmt.Errorf("upstream returned HTTP %d", resp.StatusCode)
	}
	return checkWeComAPIError(raw)
}

// ValidatePublicURL blocks loopback, link-local, CGNAT, and private addresses to prevent SSRF.
func ValidatePublicURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return errors.New("only http and https schemes are allowed")
	}
	if u.User != nil {
		return errors.New("embedded credentials in outbound URLs are blocked")
	}
	host := strings.TrimRight(strings.ToLower(u.Hostname()), ".")
	if host == "" ||
		host == "localhost" ||
		strings.HasSuffix(host, ".localhost") ||
		strings.HasSuffix(host, ".local") ||
		strings.HasSuffix(host, ".internal") ||
		host == "127.0.0.1" ||
		host == "::1" ||
		host == "0.0.0.0" ||
		host == "169.254.169.254" {
		return errors.New("loopback, metadata, and internal hosts are blocked")
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
			return errors.New("private or non-routable IP targets are blocked")
		}
		if ip4 := ip.To4(); ip4 != nil {
			if ip4[0] == 0 || (ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127) || ip4[0] >= 224 {
				return errors.New("reserved or CGNAT IP targets are blocked")
			}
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
		botKey := extractWeComBotKey(cfg["botKey"])
		target := ""
		if botKey != "" {
			target = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=" + url.QueryEscape(botKey)
		} else if rawURL := strings.TrimSpace(cfg["webhookUrl"]); rawURL != "" {
			if k := extractWeComBotKey(rawURL); k != "" && !strings.HasPrefix(k, "http") {
				target = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=" + url.QueryEscape(k)
			} else {
				target = rawURL
			}
		} else if strings.TrimSpace(secret) != "" {
			target = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=" + url.QueryEscape(extractWeComBotKey(secret))
		}
		if target == "" {
			return errors.New("WeCom botKey is not configured")
		}
		payload := map[string]any{
			"msgtype": "markdown",
			"markdown": map[string]any{
				"content": fmt.Sprintf("### %s\n%s", title, content),
			},
		}
		return sendWeComJSON(ctx, target, payload)

	case "wecom_app":
		corpID := strings.TrimSpace(cfg["corpId"])
		agentIDStr := strings.TrimSpace(cfg["agentId"])
		corpSecret := strings.TrimSpace(secret)
		if corpID == "" || agentIDStr == "" || corpSecret == "" {
			return errors.New("WeCom App requires corpId, agentId, and corpSecret")
		}
		agentID, err := strconv.ParseInt(agentIDStr, 10, 64)
		if err != nil {
			return fmt.Errorf("WeCom App agentId must be numeric: %w", err)
		}
		accessToken, err := getWeComAppAccessToken(ctx, corpID, corpSecret)
		if err != nil {
			return err
		}
		toUser := strings.TrimSpace(cfg["toUser"])
		toParty := strings.TrimSpace(cfg["toParty"])
		toTag := strings.TrimSpace(cfg["toTag"])
		if toUser == "" && toParty == "" && toTag == "" {
			toUser = "@all"
		}
		msgType := strings.ToLower(strings.TrimSpace(cfg["msgType"]))
		payload := map[string]any{
			"agentid": agentID,
		}
		if toUser != "" {
			payload["touser"] = toUser
		}
		if toParty != "" {
			payload["toparty"] = toParty
		}
		if toTag != "" {
			payload["totag"] = toTag
		}
		switch msgType {
		case "markdown":
			payload["msgtype"] = "markdown"
			payload["markdown"] = map[string]any{
				"content": fmt.Sprintf("### %s\n%s", title, content),
			}
		case "textcard":
			cardURL := strings.TrimSpace(cfg["clickUrl"])
			if cardURL == "" {
				cardURL = "https://developer.work.weixin.qq.com"
			}
			payload["msgtype"] = "textcard"
			payload["textcard"] = map[string]any{
				"title":       title,
				"description": content,
				"url":         cardURL,
				"btntxt":      "查看详情",
			}
		default:
			payload["msgtype"] = "text"
			payload["text"] = map[string]any{
				"content": fmt.Sprintf("%s\n%s", title, content),
			}
		}
		target := "https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=" + url.QueryEscape(accessToken)
		return sendWeComJSON(ctx, target, payload)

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
