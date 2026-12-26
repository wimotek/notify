package api

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// --- Notify Service Protocol v1.0 & IFTTT Automation Data Models ---

type ServiceFieldOption struct {
	Value   string `json:"value"`
	LabelZh string `json:"labelZh"`
	LabelEn string `json:"labelEn"`
}

type ServiceFieldSchema struct {
	Key           string               `json:"key"`
	LabelZh       string               `json:"labelZh"`
	LabelEn       string               `json:"labelEn"`
	Type          string               `json:"type"`
	Required      bool                 `json:"required,omitempty"`
	PlaceholderZh string               `json:"placeholderZh,omitempty"`
	PlaceholderEn string               `json:"placeholderEn,omitempty"`
	DefaultValue  any                  `json:"defaultValue,omitempty"`
	Options       []ServiceFieldOption `json:"options,omitempty"`
}

type ServiceIngredient struct {
	Key     string `json:"key"`
	LabelZh string `json:"labelZh"`
	LabelEn string `json:"labelEn"`
	Example string `json:"example"`
}

type ServiceCapabilityDef struct {
	ID                string               `json:"id"`
	Type              string               `json:"type"` // trigger | query | filter | ai | action
	NameZh            string               `json:"nameZh"`
	NameEn            string               `json:"nameEn"`
	DescriptionZh     string               `json:"descriptionZh"`
	DescriptionEn     string               `json:"descriptionEn"`
	EndpointPath      string               `json:"endpointPath,omitempty"`
	HTTPMethod        string               `json:"httpMethod,omitempty"`
	ConfigSchema      []ServiceFieldSchema `json:"configSchema"`
	OutputIngredients []ServiceIngredient  `json:"outputIngredients"`
}

type ServiceDefinition struct {
	ID              string                 `json:"id"`
	Slug            string                 `json:"slug"`
	ProtocolVersion string                 `json:"protocolVersion"`
	NameZh          string                 `json:"nameZh"`
	NameEn          string                 `json:"nameEn"`
	DescriptionZh   string                 `json:"descriptionZh"`
	DescriptionEn   string                 `json:"descriptionEn"`
	Category        string                 `json:"category"`
	Icon            string                 `json:"icon"`
	AccentColor     string                 `json:"accentColor"`
	Visibility      string                 `json:"visibility"` // official | shared | private
	IsOfficial      bool                   `json:"isOfficial"`
	AuthorID        string                 `json:"authorId"`
	AuthorName      string                 `json:"authorName"`
	Version         string                 `json:"version"`
	Tags            []string               `json:"tags"`
	AuthType        string                 `json:"authType"`
	BaseURL         string                 `json:"baseUrl,omitempty"`
	HasAuthSecret   bool                   `json:"hasAuthSecret,omitempty"`
	Capabilities    []ServiceCapabilityDef `json:"capabilities"`
	InstallCount    int                    `json:"installCount"`
	CreatedAt       string                 `json:"createdAt"`
	UpdatedAt       string                 `json:"updatedAt"`
}

type StoredService struct {
	ServiceDefinition
	AuthSecret string `json:"authSecret,omitempty"`
}

type StandardServiceManifestInput struct {
	ProtocolVersion string                 `json:"protocolVersion,omitempty"`
	Slug            string                 `json:"slug"`
	NameZh          string                 `json:"nameZh"`
	NameEn          string                 `json:"nameEn,omitempty"`
	DescriptionZh   string                 `json:"descriptionZh"`
	DescriptionEn   string                 `json:"descriptionEn,omitempty"`
	Category        string                 `json:"category"`
	Icon            string                 `json:"icon,omitempty"`
	AccentColor     string                 `json:"accentColor,omitempty"`
	Visibility      string                 `json:"visibility,omitempty"`
	Version         string                 `json:"version,omitempty"`
	Tags            []string               `json:"tags,omitempty"`
	AuthType        string                 `json:"authType,omitempty"`
	BaseURL         string                 `json:"baseUrl,omitempty"`
	AuthSecret      string                 `json:"authSecret,omitempty"`
	Capabilities    []ServiceCapabilityDef `json:"capabilities"`
}

type AppletPipelineStep struct {
	ID           string         `json:"id"`
	Kind         string         `json:"kind"` // query | filter | ai | action
	ServiceID    string         `json:"serviceId"`
	CapabilityID string         `json:"capabilityId"`
	Enabled      bool           `json:"enabled"`
	Config       map[string]any `json:"config"`
}

type AppletQuotaConfig struct {
	DailyRunLimit   int    `json:"dailyRunLimit"`
	MonthlyRunLimit int    `json:"monthlyRunLimit"`
	RateLimitPerMin int    `json:"rateLimitPerMin"`
	MonthlyAILimit  int    `json:"monthlyAiLimit"`
	UsedToday       int    `json:"usedToday"`
	UsedThisMonth   int    `json:"usedThisMonth"`
	AIUsedThisMonth int    `json:"aiUsedThisMonth"`
	LastResetDay    string `json:"lastResetDay"`
	LastResetMonth  string `json:"lastResetMonth"`
	OnLimitReached  string `json:"onLimitReached"` // block | degrade_skip_ai | warn_only
}

type GroupApplicationQuota struct {
	MaxAppletsPerUser        int `json:"maxAppletsPerUser"`
	MaxCustomServicesPerUser int `json:"maxCustomServicesPerUser"`
	DefaultAppDailyRuns      int `json:"defaultAppDailyRuns"`
	DefaultAppMonthlyRuns    int `json:"defaultAppMonthlyRuns"`
	DefaultAppMonthlyAICalls int `json:"defaultAppMonthlyAiCalls"`
}

type AppletTriggerBinding struct {
	ServiceID    string         `json:"serviceId"`
	CapabilityID string         `json:"capabilityId"`
	Config       map[string]any `json:"config"`
}

type AppletDefinition struct {
	ID               string               `json:"id"`
	UserID           string               `json:"userId"`
	Name             string               `json:"name"`
	Description      string               `json:"description"`
	Enabled          bool                 `json:"enabled"`
	IsSystemPreset   bool                 `json:"isSystemPreset,omitempty"`
	SystemBindingKey string               `json:"systemBindingKey,omitempty"`
	Trigger          AppletTriggerBinding `json:"trigger"`
	Steps            []AppletPipelineStep `json:"steps"`
	Quota            AppletQuotaConfig    `json:"quota"`
	LastRunAt        string               `json:"lastRunAt,omitempty"`
	LastRunStatus    string               `json:"lastRunStatus,omitempty"`
	NextScheduledAt  string               `json:"nextScheduledAt,omitempty"`
	TotalRuns        int                  `json:"totalRuns"`
	CreatedAt        string               `json:"createdAt"`
	UpdatedAt        string               `json:"updatedAt"`
}

type AppletTemplate struct {
	ID          string               `json:"id"`
	Name        string               `json:"name"`
	Description string               `json:"description"`
	Category    string               `json:"category"`
	Visibility  string               `json:"visibility"` // official | shared | private
	IsOfficial  bool                 `json:"isOfficial"`
	AuthorID    string               `json:"authorId"`
	AuthorName  string               `json:"authorName"`
	Trigger     AppletTriggerBinding `json:"trigger"`
	Steps       []AppletPipelineStep `json:"steps"`
	Quota       *AppletQuotaConfig   `json:"quota,omitempty"`
	UsageCount  int                  `json:"usageCount"`
	Tags        []string             `json:"tags"`
	CreatedAt   string               `json:"createdAt"`
	UpdatedAt   string               `json:"updatedAt"`
}

type AppletStepTrace struct {
	StepID         string         `json:"stepId"`
	Kind           string         `json:"kind"`
	ServiceID      string         `json:"serviceId"`
	CapabilityID   string         `json:"capabilityId"`
	Status         string         `json:"status"`
	DurationMs     int64          `json:"durationMs"`
	Detail         string         `json:"detail"`
	OutputSnapshot map[string]any `json:"outputSnapshot,omitempty"`
}

type AppletRunRecord struct {
	ID              string            `json:"id"`
	AppletID        string            `json:"appletId"`
	AppletName      string            `json:"appletName"`
	UserID          string            `json:"userId"`
	TriggerSource   string            `json:"triggerSource"`
	Status          string            `json:"status"`
	Summary         string            `json:"summary"`
	DeliveryLogIDs  []string          `json:"deliveryLogIds"`
	StepTraces      []AppletStepTrace `json:"stepTraces"`
	StartedAt       string            `json:"startedAt"`
	CompletedAt     string            `json:"completedAt"`
	TotalDurationMs int64             `json:"totalDurationMs"`
}

type UserAutomationQuotaSummary struct {
	GroupName                string `json:"groupName"`
	UsedApplets              int    `json:"usedApplets"`
	MaxApplets               int    `json:"maxApplets"`
	UsedCustomServices       int    `json:"usedCustomServices"`
	MaxCustomServices        int    `json:"maxCustomServices"`
	TodayAppletRuns          int    `json:"todayAppletRuns"`
	MonthlyAppletRuns        int    `json:"monthlyAppletRuns"`
	MonthlyAICalls           int    `json:"monthlyAiCalls"`
	DefaultAppDailyRuns      int    `json:"defaultAppDailyRuns"`
	DefaultAppMonthlyRuns    int    `json:"defaultAppMonthlyRuns"`
	DefaultAppMonthlyAICalls int    `json:"defaultAppMonthlyAiCalls"`
}

type AutomationOverviewPayload struct {
	Services     []ServiceDefinition        `json:"services"`
	Applets      []AppletDefinition         `json:"applets"`
	Templates    []AppletTemplate           `json:"templates"`
	RecentRuns   []AppletRunRecord          `json:"recentRuns"`
	QuotaSummary UserAutomationQuotaSummary `json:"quotaSummary"`
}

// --- Protocol Helpers & Validation ---

var (
	reServiceSlug     = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{2,47}$`)
	reCapabilityID    = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{1,47}$`)
	reNonSafeCapChars = regexp.MustCompile(`[^a-z0-9_-]+`)
	reIngredientToken = regexp.MustCompile(`\{\{\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*\}\}`)
)

var allowedCapabilityTypes = map[string]string{
	"trigger": "/v1/triggers",
	"query":   "/v1/queries",
	"filter":  "/v1/filters",
	"ai":      "/v1/ai",
	"action":  "/v1/actions",
}

var allowedServiceCategories = map[string]bool{
	"official_core":       true,
	"schedule_calendar":   true,
	"notification_action": true,
	"ai_intelligence":     true,
	"monitoring_devops":   true,
	"community_custom":    true,
}

var priorityRankMap = map[string]int{
	"low":      1,
	"normal":   2,
	"high":     3,
	"critical": 4,
}

func buildStandardCapabilityEndpoint(capType, capID string) string {
	prefix, ok := allowedCapabilityTypes[capType]
	if !ok {
		prefix = "/v1/actions"
	}
	norm := strings.ToLower(strings.TrimSpace(capID))
	norm = reNonSafeCapChars.ReplaceAllString(norm, "_")
	norm = strings.Trim(norm, "_")
	if norm == "" {
		norm = "default"
	}
	return prefix + "/" + norm
}

func isPublicHTTPURL(raw string) bool {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	if u.User != nil {
		return false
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
		return false
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
			return false
		}
		if ip4 := ip.To4(); ip4 != nil {
			if ip4[0] == 0 || (ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127) || ip4[0] >= 224 {
				return false
			}
		}
	}
	return true
}

func validateServiceManifest(in StandardServiceManifestInput) (bool, []string, []string) {
	errors := []string{}
	warnings := []string{}

	slug := strings.ToLower(strings.TrimSpace(in.Slug))
	if !reServiceSlug.MatchString(slug) {
		errors = append(errors, `Service slug must be 3-48 lowercase letters, digits, hyphens, or underscores (e.g. "jira_tracker").`)
	}
	if strings.TrimSpace(in.NameZh) == "" {
		errors = append(errors, "Service display name (nameZh) is required.")
	}
	if len([]rune(strings.TrimSpace(in.DescriptionZh))) < 4 {
		errors = append(errors, "Service description (descriptionZh) must be at least 4 characters.")
	}
	if !allowedServiceCategories[in.Category] {
		errors = append(errors, "Category must be one of: official_core, schedule_calendar, notification_action, ai_intelligence, monitoring_devops, community_custom.")
	}
	if strings.TrimSpace(in.BaseURL) != "" {
		if !isPublicHTTPURL(in.BaseURL) {
			errors = append(errors, "baseUrl must be a valid public http(s) URL (private/loopback addresses are blocked).")
		}
	} else {
		warnings = append(warnings, "No external baseUrl configured — capabilities will run in Notify built-in sandbox / webhook mode.")
	}
	if len(in.Capabilities) == 0 {
		errors = append(errors, "At least one capability (trigger, query, filter, ai, or action) is required.")
	} else {
		seen := map[string]bool{}
		for i, c := range in.Capabilities {
			prefix := fmt.Sprintf("Capability #%d", i+1)
			cid := strings.TrimSpace(c.ID)
			if !reCapabilityID.MatchString(cid) {
				errors = append(errors, prefix+": id must be 2-48 lowercase alphanumeric/underscore/hyphen characters.")
			} else if seen[cid] {
				errors = append(errors, fmt.Sprintf(`%s: duplicate capability id "%s".`, prefix, cid))
			} else {
				seen[cid] = true
			}
			if _, ok := allowedCapabilityTypes[c.Type]; !ok {
				errors = append(errors, prefix+": type must be one of trigger, query, filter, ai, action.")
			}
			if strings.TrimSpace(c.NameZh) == "" {
				errors = append(errors, prefix+": nameZh is required.")
			}
			if strings.TrimSpace(c.EndpointPath) != "" && !strings.HasPrefix(strings.TrimSpace(c.EndpointPath), "/") {
				errors = append(errors, prefix+`: endpointPath must start with "/".`)
			}
		}
	}
	return len(errors) == 0, errors, warnings
}

func defaultAppletQuota(now time.Time, overrides *AppletQuotaConfig) AppletQuotaConfig {
	q := AppletQuotaConfig{
		DailyRunLimit:   200,
		MonthlyRunLimit: 5000,
		RateLimitPerMin: 20,
		MonthlyAILimit:  200,
		UsedToday:       0,
		UsedThisMonth:   0,
		AIUsedThisMonth: 0,
		LastResetDay:    now.UTC().Format("2006-01-02"),
		LastResetMonth:  now.UTC().Format("2006-01"),
		OnLimitReached:  "block",
	}
	if overrides != nil {
		if overrides.DailyRunLimit >= 0 {
			q.DailyRunLimit = overrides.DailyRunLimit
		}
		if overrides.MonthlyRunLimit >= 0 {
			q.MonthlyRunLimit = overrides.MonthlyRunLimit
		}
		if overrides.RateLimitPerMin >= 0 {
			q.RateLimitPerMin = overrides.RateLimitPerMin
		}
		if overrides.MonthlyAILimit >= 0 {
			q.MonthlyAILimit = overrides.MonthlyAILimit
		}
		if overrides.OnLimitReached == "block" || overrides.OnLimitReached == "degrade_skip_ai" || overrides.OnLimitReached == "warn_only" {
			q.OnLimitReached = overrides.OnLimitReached
		}
	}
	return q
}

func normalizeAppletQuota(q AppletQuotaConfig, now time.Time) AppletQuotaConfig {
	today := now.UTC().Format("2006-01-02")
	month := now.UTC().Format("2006-01")
	if q.LastResetDay != today {
		q.UsedToday = 0
		q.LastResetDay = today
	}
	if q.LastResetMonth != month {
		q.UsedThisMonth = 0
		q.AIUsedThisMonth = 0
		q.LastResetMonth = month
	}
	if q.OnLimitReached == "" {
		q.OnLimitReached = "block"
	}
	return q
}

func (s *Server) groupAppQuotaLocked(groupID string) (string, GroupApplicationQuota) {
	def := GroupApplicationQuota{
		MaxAppletsPerUser:        12,
		MaxCustomServicesPerUser: 5,
		DefaultAppDailyRuns:      120,
		DefaultAppMonthlyRuns:    3000,
		DefaultAppMonthlyAICalls: 100,
	}
	groupName := "Standard"
	for _, g := range s.state.Groups {
		if g.ID == groupID {
			groupName = g.Name
			if g.AppQuota != nil {
				return groupName, *g.AppQuota
			}
			if g.Slug == "admins" || g.Slug == "super_admin" {
				return groupName, GroupApplicationQuota{
					MaxAppletsPerUser:        100,
					MaxCustomServicesPerUser: 50,
					DefaultAppDailyRuns:      1000,
					DefaultAppMonthlyRuns:    20000,
					DefaultAppMonthlyAICalls: 1000,
				}
			}
			break
		}
	}
	return groupName, def
}

// --- Concise Official IFTTT Service Catalog ---

func buildOfficialServices(nowISO string) []StoredService {
	mkSvc := func(id, slug, nameZh, nameEn, descZh, descEn, cat, icon, color string, tags []string, caps []ServiceCapabilityDef) StoredService {
		return StoredService{
			ServiceDefinition: ServiceDefinition{
				ID:              id,
				Slug:            slug,
				ProtocolVersion: "1.0",
				NameZh:          nameZh,
				NameEn:          nameEn,
				DescriptionZh:   descZh,
				DescriptionEn:   descEn,
				Category:        cat,
				Icon:            icon,
				AccentColor:     color,
				Visibility:      "official",
				IsOfficial:      true,
				AuthorID:        "system_admin",
				AuthorName:      "管理员",
				Version:         "1.0.0",
				Tags:            tags,
				AuthType:        "none",
				Capabilities:    caps,
				InstallCount:    0,
				CreatedAt:       nowISO,
				UpdatedAt:       nowISO,
			},
		}
	}

	return []StoredService{
		mkSvc(
			"svc_pushkey", "push_key", "Push Key", "Push Key",
			"零鉴权头极简 URL 触发（GET / POST /send/{PushKey}），适合脚本、NAS 与快捷指令直接接入。",
			"Zero-header URL trigger (GET/POST /send/{PushKey}) for scripts, NAS, and shortcuts.",
			"official_core", "key", "blue", []string{"pushkey", "trigger", "url"},
			[]ServiceCapabilityDef{{
				ID: "on_pushkey_event", Type: "trigger", NameZh: "收到 Push Key 推送", NameEn: "On Push Key Event",
				DescriptionZh: "当 /send/{PushKey} 收到任意请求时触发", DescriptionEn: "Fires on /send/{PushKey}",
				EndpointPath: "/v1/triggers/on_pushkey_event", HTTPMethod: "POST",
				ConfigSchema: []ServiceFieldSchema{{Key: "sourceTag", LabelZh: "来源标签过滤（留空匹配全部）", LabelEn: "Source Tag Filter", Type: "string", PlaceholderZh: "例如：nas / backup"}},
				OutputIngredients: []ServiceIngredient{
					{Key: "trigger.title", LabelZh: "标题", LabelEn: "Title", Example: "NAS 备份完成"},
					{Key: "trigger.content", LabelZh: "正文", LabelEn: "Content", Example: "耗时 3 分 12 秒"},
					{Key: "trigger.priority", LabelZh: "优先级", LabelEn: "Priority", Example: "normal"},
				},
			}},
		),
		mkSvc(
			"svc_notify_router", "notify_channel_center", "渠道中心", "Channel Center",
			"将上游内容投递到个人已配置并启用的渠道，自动匹配个人路由规则与中继容灾策略。",
			"Deliver messages to your configured channels with automatic routing rules & relay failover.",
			"notification_action", "bell", "emerald", []string{"notify", "routing", "action"},
			[]ServiceCapabilityDef{{
				ID: "dispatch_smart_channels", Type: "action", NameZh: "推送到渠道中心", NameEn: "Dispatch to Channel Center",
				DescriptionZh: "按个人路由规则与渠道池投递通知", DescriptionEn: "Dispatch via personal routing rules",
				EndpointPath: "/v1/actions/dispatch_smart_channels", HTTPMethod: "POST",
				ConfigSchema: []ServiceFieldSchema{
					{Key: "titleTemplate", LabelZh: "通知标题模板", LabelEn: "Title Template", Type: "string", Required: true, DefaultValue: "{{trigger.title}}"},
					{Key: "contentTemplate", LabelZh: "通知正文模板", LabelEn: "Content Template", Type: "textarea", Required: true, DefaultValue: "{{trigger.content}}"},
					{Key: "priority", LabelZh: "覆盖优先级", LabelEn: "Priority Override", Type: "select", DefaultValue: "inherit", Options: []ServiceFieldOption{
						{Value: "inherit", LabelZh: "沿用上游优先级", LabelEn: "Inherit"},
						{Value: "low", LabelZh: "Low 低", LabelEn: "Low"},
						{Value: "normal", LabelZh: "Normal 普通", LabelEn: "Normal"},
						{Value: "high", LabelZh: "High 高", LabelEn: "High"},
						{Value: "critical", LabelZh: "Critical 紧急", LabelEn: "Critical"},
					}},
					{Key: "channels", LabelZh: "指定渠道（留空走个人默认路由）", LabelEn: "Target Channels", Type: "string", PlaceholderZh: "例如：smtp,wecom,webpush"},
				},
				OutputIngredients: []ServiceIngredient{{Key: "action.deliveryCount", LabelZh: "投递成功数", LabelEn: "Delivered Count", Example: "1"}},
			}},
		),
		mkSvc(
			"svc_calendar_lunar", "calendar", "日历", "Calendar",
			"支持公历与农历、一次性及按日/周/月/季/年周期提醒，并可查询当前农历与节气信息。",
			"Gregorian & Chinese Lunar calendar triggers (once/daily/weekly/monthly/quarterly/yearly) and date query.",
			"schedule_calendar", "calendar", "amber", []string{"calendar", "lunar", "schedule"},
			[]ServiceCapabilityDef{
				{
					ID: "calendar_reminder_trigger", Type: "trigger", NameZh: "日程定时触发（公历 / 农历）", NameEn: "Calendar Schedule Trigger",
					DescriptionZh: "支持公历/农历、一次性、按日/按周/按月/按季/按年周期触发", DescriptionEn: "Gregorian & Lunar recurring schedule",
					EndpointPath: "/v1/triggers/calendar_reminder_trigger", HTTPMethod: "POST",
					ConfigSchema: []ServiceFieldSchema{{Key: "schedule", LabelZh: "日程与农历配置", LabelEn: "Calendar Schedule", Type: "calendar_schedule", Required: true}},
					OutputIngredients: []ServiceIngredient{
						{Key: "trigger.title", LabelZh: "提醒标题", LabelEn: "Reminder Title", Example: "中秋节提醒"},
						{Key: "trigger.content", LabelZh: "提醒内容", LabelEn: "Reminder Content", Example: "今天是农历八月十五"},
						{Key: "trigger.gregorianDate", LabelZh: "公历日期", LabelEn: "Gregorian Date", Example: "2026-09-25"},
						{Key: "trigger.lunarDate", LabelZh: "农历日期", LabelEn: "Lunar Date", Example: "丙午年八月十五"},
					},
				},
				{
					ID: "query_today_lunar", Type: "query", NameZh: "查询今日公历与农历", NameEn: "Query Today Lunar Date",
					DescriptionZh: "为后续步骤注入今日农历日期与干支信息", DescriptionEn: "Inject today's lunar date into ingredients",
					EndpointPath: "/v1/queries/query_today_lunar", HTTPMethod: "POST",
					ConfigSchema: []ServiceFieldSchema{},
					OutputIngredients: []ServiceIngredient{
						{Key: "query.lunarFull", LabelZh: "完整农历", LabelEn: "Lunar Full", Example: "丙午年冬月十二"},
						{Key: "query.gregorianDate", LabelZh: "公历日期", LabelEn: "Gregorian Date", Example: "2026-12-20"},
					},
				},
			},
		),
		mkSvc(
			"svc_inbound_webhook", "inbound_webhook", "Webhook", "Webhook",
			"接收 GitHub、Prometheus、Uptime Kuma 等外部系统 JSON 回调并自动验签提取字段。",
			"Receive signed JSON webhooks from GitHub, Prometheus, Grafana, and Uptime Kuma.",
			"official_core", "webhook", "cyan", []string{"webhook", "hmac", "trigger"},
			[]ServiceCapabilityDef{{
				ID: "on_webhook_payload", Type: "trigger", NameZh: "收到 Webhook 回调", NameEn: "On Webhook Payload",
				DescriptionZh: "当 /webhook/{token} 收到请求时触发", DescriptionEn: "Fires on /webhook/{token}",
				EndpointPath: "/v1/triggers/on_webhook_payload", HTTPMethod: "POST",
				ConfigSchema: []ServiceFieldSchema{{Key: "sourceTag", LabelZh: "来源标签过滤", LabelEn: "Source Tag", Type: "string", PlaceholderZh: "例如：github / prometheus"}},
				OutputIngredients: []ServiceIngredient{
					{Key: "trigger.title", LabelZh: "事件标题", LabelEn: "Title", Example: "Prometheus Alert"},
					{Key: "trigger.content", LabelZh: "事件正文", LabelEn: "Content", Example: "CPU > 90%"},
				},
			}},
		),
		mkSvc(
			"svc_smtp_inbound", "smtp_inbound", "SMTP 入站", "SMTP Inbound",
			"接收 NAS、PVE、群晖等传统设备发送的 SMTP 邮件，触发通知编排与路由分发。",
			"Capture inbound SMTP mail from NAS/PVE/legacy devices and trigger notification workflows.",
			"official_core", "mail", "slate", []string{"smtp", "nas", "email"},
			[]ServiceCapabilityDef{{
				ID: "on_smtp_email", Type: "trigger", NameZh: "收到入站邮件", NameEn: "On Inbound SMTP Mail",
				DescriptionZh: "当内网设备投递 SMTP 邮件时触发", DescriptionEn: "Fires when SMTP gateway receives mail",
				EndpointPath: "/v1/triggers/on_smtp_email", HTTPMethod: "POST",
				ConfigSchema: []ServiceFieldSchema{{Key: "subjectContains", LabelZh: "主题包含关键词（可选）", LabelEn: "Subject Contains", Type: "string"}},
				OutputIngredients: []ServiceIngredient{
					{Key: "trigger.title", LabelZh: "邮件主题", LabelEn: "Subject", Example: "RAID 磁盘告警"},
					{Key: "trigger.content", LabelZh: "邮件正文", LabelEn: "Body", Example: "Disk 2 SMART warning"},
				},
			}},
		),
		mkSvc(
			"svc_api_mcp", "api_mcp", "API & MCP", "API & MCP",
			"由 REST API（/api/v1/notify）或 AI Agent（MCP 协议）调用触发自动化组合。",
			"Triggered by REST API (/api/v1/notify) or AI Agent MCP tool invocations.",
			"official_core", "terminal", "indigo", []string{"api", "mcp", "agent"},
			[]ServiceCapabilityDef{{
				ID: "on_api_or_mcp_call", Type: "trigger", NameZh: "收到 API / MCP 调用", NameEn: "On API / MCP Call",
				DescriptionZh: "当 API 或 AI Agent 调用通知接口时触发", DescriptionEn: "Fires on API or MCP call",
				EndpointPath: "/v1/triggers/on_api_or_mcp_call", HTTPMethod: "POST",
				ConfigSchema:      []ServiceFieldSchema{},
				OutputIngredients: []ServiceIngredient{{Key: "trigger.title", LabelZh: "消息标题", LabelEn: "Title", Example: "任务已完成"}},
			}},
		),
		mkSvc(
			"svc_ai_copilot", "ai_copilot", "AI 助手", "AI Assistant",
			"在通知投递前自动提炼摘要、识别故障等级或改写文本风格，受独立 AI 额度管控。",
			"Summarize alerts, classify severity, or rewrite text before delivery with dedicated AI quota.",
			"ai_intelligence", "sparkles", "indigo", []string{"ai", "summary", "classify"},
			[]ServiceCapabilityDef{
				{
					ID: "ai_summarize", Type: "ai", NameZh: "AI 摘要与关键信息提炼", NameEn: "AI Summarize",
					DescriptionZh: "将冗长日志或文本压缩为可读摘要", DescriptionEn: "Condense payload into readable digest",
					EndpointPath: "/v1/ai/ai_summarize", HTTPMethod: "POST",
					ConfigSchema: []ServiceFieldSchema{
						{Key: "outputStyle", LabelZh: "输出风格", LabelEn: "Style", Type: "select", DefaultValue: "concise", Options: []ServiceFieldOption{
							{Value: "concise", LabelZh: "精简一句话", LabelEn: "Concise"},
							{Value: "bullet", LabelZh: "结构化要点", LabelEn: "Bullet Points"},
						}},
						{Key: "maxLength", LabelZh: "最大字数", LabelEn: "Max Length", Type: "number", DefaultValue: 120},
					},
					OutputIngredients: []ServiceIngredient{
						{Key: "ai.summary", LabelZh: "AI 摘要", LabelEn: "AI Summary", Example: "核心结论..."},
						{Key: "ai.severity", LabelZh: "AI 判定等级", LabelEn: "Severity", Example: "high"},
						{Key: "ai.actionSuggestion", LabelZh: "处置建议", LabelEn: "Suggestion", Example: "请及时排查"},
					},
				},
				{
					ID: "ai_classify", Type: "ai", NameZh: "AI 故障分级与归类", NameEn: "AI Classify Severity",
					DescriptionZh: "自动识别数据库、主机、账单等类别并校准严重级别", DescriptionEn: "Auto-classify domain & severity",
					EndpointPath: "/v1/ai/ai_classify", HTTPMethod: "POST",
					ConfigSchema:      []ServiceFieldSchema{},
					OutputIngredients: []ServiceIngredient{{Key: "ai.summary", LabelZh: "分级摘要", LabelEn: "Classified Summary", Example: "[CRITICAL · 主机]"}},
				},
			},
		),
		mkSvc(
			"svc_logic_filter", "logic_filter", "条件过滤", "Filter",
			"支持关键词匹配、屏蔽词降噪、优先级门槛与夜间静默时段拦截。",
			"Filter events by include/exclude keywords, minimum priority, and quiet hours.",
			"ai_intelligence", "filter", "amber", []string{"filter", "quiet-hours", "dedup"},
			[]ServiceCapabilityDef{{
				ID: "filter_gate", Type: "filter", NameZh: "关键词与静默时段过滤", NameEn: "Keyword & Quiet-Hours Gate",
				DescriptionZh: "仅在满足过滤条件时继续执行后续动作", DescriptionEn: "Continue only when filter passes",
				EndpointPath: "/v1/filters/filter_gate", HTTPMethod: "POST",
				ConfigSchema: []ServiceFieldSchema{
					{Key: "includeKeywords", LabelZh: "必须包含关键词（逗号分隔）", LabelEn: "Include Keywords", Type: "string"},
					{Key: "excludeKeywords", LabelZh: "屏蔽关键词（逗号分隔）", LabelEn: "Exclude Keywords", Type: "string"},
					{Key: "minPriority", LabelZh: "最低优先级", LabelEn: "Min Priority", Type: "select", DefaultValue: "low", Options: []ServiceFieldOption{
						{Value: "low", LabelZh: "Low 及以上", LabelEn: "Low+"},
						{Value: "normal", LabelZh: "Normal 及以上", LabelEn: "Normal+"},
						{Value: "high", LabelZh: "High 及以上", LabelEn: "High+"},
						{Value: "critical", LabelZh: "仅 Critical", LabelEn: "Critical Only"},
					}},
					{Key: "quietHoursStart", LabelZh: "静默开始（HH:mm）", LabelEn: "Quiet Start", Type: "string", PlaceholderZh: "23:00"},
					{Key: "quietHoursEnd", LabelZh: "静默结束（HH:mm）", LabelEn: "Quiet End", Type: "string", PlaceholderZh: "07:00"},
				},
				OutputIngredients: []ServiceIngredient{},
			}},
		),
		mkSvc(
			"svc_action_email", "action_email", "邮件中继", "Email Relay",
			"经由高可用 SMTP 中继池发送通知邮件，自动处理额度轮询与故障切换。",
			"Send email through the HA SMTP relay pool with automatic failover.",
			"notification_action", "mail", "blue", []string{"smtp", "email", "action"},
			[]ServiceCapabilityDef{{
				ID: "send_smtp_email", Type: "action", NameZh: "发送邮件通知", NameEn: "Send Email",
				DescriptionZh: "通过 SMTP 中继池发送邮件", DescriptionEn: "Send email via SMTP pool",
				EndpointPath: "/v1/actions/send_smtp_email", HTTPMethod: "POST",
				ConfigSchema: []ServiceFieldSchema{
					{Key: "titleTemplate", LabelZh: "邮件主题", LabelEn: "Subject", Type: "string", Required: true, DefaultValue: "{{trigger.title}}"},
					{Key: "contentTemplate", LabelZh: "邮件正文", LabelEn: "Body", Type: "textarea", Required: true, DefaultValue: "{{trigger.content}}"},
					{Key: "recipient", LabelZh: "指定收件邮箱（留空发给当前账号）", LabelEn: "Recipient Email", Type: "string"},
				},
				OutputIngredients: []ServiceIngredient{{Key: "action.deliveryCount", LabelZh: "发送结果", LabelEn: "Sent", Example: "1"}},
			}},
		),
		mkSvc(
			"svc_action_webpush", "action_webpush", "浏览器推送", "Web Push",
			"向已绑定的桌面浏览器与手机 PWA 设备发送实时 Web Push 弹窗提醒。",
			"Push instant notifications to bound desktop browsers and mobile PWA devices.",
			"notification_action", "smartphone", "cyan", []string{"webpush", "pwa", "mobile"},
			[]ServiceCapabilityDef{{
				ID: "send_webpush", Type: "action", NameZh: "发送 Web Push 推送", NameEn: "Send Web Push",
				DescriptionZh: "推送到已订阅的浏览器与手机设备", DescriptionEn: "Push to subscribed browsers",
				EndpointPath: "/v1/actions/send_webpush", HTTPMethod: "POST",
				ConfigSchema: []ServiceFieldSchema{
					{Key: "titleTemplate", LabelZh: "推送标题", LabelEn: "Title", Type: "string", Required: true, DefaultValue: "{{trigger.title}}"},
					{Key: "contentTemplate", LabelZh: "推送正文", LabelEn: "Body", Type: "textarea", Required: true, DefaultValue: "{{trigger.content}}"},
				},
				OutputIngredients: []ServiceIngredient{{Key: "action.deliveryCount", LabelZh: "推送设备数", LabelEn: "Devices", Example: "1"}},
			}},
		),
		mkSvc(
			"svc_action_chatops", "action_chatops", "群机器人", "Chat Bots",
			"一键推送至企业微信、钉钉、飞书、Telegram、Slack、Bark 或 PushPlus。",
			"Send notifications to WeCom, DingTalk, Feishu, Telegram, Slack, Bark, or PushPlus.",
			"notification_action", "message", "emerald", []string{"wecom", "dingtalk", "feishu", "telegram"},
			[]ServiceCapabilityDef{{
				ID: "send_chat_bot", Type: "action", NameZh: "发送群机器人 / 移动推送", NameEn: "Send Chat Bot Message",
				DescriptionZh: "投递到指定的即时通讯机器人渠道", DescriptionEn: "Deliver to selected IM bot channels",
				EndpointPath: "/v1/actions/send_chat_bot", HTTPMethod: "POST",
				ConfigSchema: []ServiceFieldSchema{
					{Key: "channelType", LabelZh: "目标机器人渠道", LabelEn: "Bot Channel", Type: "select", DefaultValue: "wecom", Options: []ServiceFieldOption{
						{Value: "wecom", LabelZh: "企业微信群机器人", LabelEn: "WeCom Bot"},
						{Value: "wecom_app", LabelZh: "企业微信应用消息", LabelEn: "WeCom App"},
						{Value: "dingtalk", LabelZh: "钉钉", LabelEn: "DingTalk"},
						{Value: "feishu", LabelZh: "飞书 / Lark", LabelEn: "Feishu"},
						{Value: "telegram", LabelZh: "Telegram", LabelEn: "Telegram"},
						{Value: "slack", LabelZh: "Slack", LabelEn: "Slack"},
						{Value: "bark", LabelZh: "Bark iOS", LabelEn: "Bark"},
						{Value: "pushplus", LabelZh: "PushPlus", LabelEn: "PushPlus"},
					}},
					{Key: "titleTemplate", LabelZh: "消息标题", LabelEn: "Title", Type: "string", Required: true, DefaultValue: "{{trigger.title}}"},
					{Key: "contentTemplate", LabelZh: "消息内容", LabelEn: "Content", Type: "textarea", Required: true, DefaultValue: "{{trigger.content}}"},
				},
				OutputIngredients: []ServiceIngredient{{Key: "action.deliveryCount", LabelZh: "发送结果", LabelEn: "Sent", Example: "1"}},
			}},
		),
		mkSvc(
			"svc_http_action", "http_request", "HTTP 请求", "HTTP Request",
			"向任意公网 Webhook / REST API 发送带 HMAC 签名的 JSON 请求（内置 SSRF 防护）。",
			"Send HMAC-signed HTTP JSON requests to public webhooks/APIs with built-in SSRF protection.",
			"monitoring_devops", "globe", "slate", []string{"http", "webhook", "outbound"},
			[]ServiceCapabilityDef{{
				ID: "http_post_json", Type: "action", NameZh: "发送 HTTP JSON 请求", NameEn: "Send HTTP JSON POST",
				DescriptionZh: "向外部系统回调标准 JSON 载荷", DescriptionEn: "POST JSON payload to external URL",
				EndpointPath: "/v1/actions/http_post_json", HTTPMethod: "POST",
				ConfigSchema: []ServiceFieldSchema{
					{Key: "url", LabelZh: "目标公网 URL", LabelEn: "Target Public URL", Type: "string", Required: true, PlaceholderZh: "https://api.example.com/hook"},
					{Key: "titleTemplate", LabelZh: "标题字段", LabelEn: "Title", Type: "string", DefaultValue: "{{trigger.title}}"},
					{Key: "contentTemplate", LabelZh: "正文内容", LabelEn: "Content", Type: "textarea", DefaultValue: "{{trigger.content}}"},
				},
				OutputIngredients: []ServiceIngredient{{Key: "action.statusCode", LabelZh: "HTTP 状态码", LabelEn: "Status Code", Example: "200"}},
			}},
		),
	}
}

func (s *Server) ensureAutomationStateLocked() {
	nowISO := time.Now().UTC().Format(time.RFC3339)
	if s.state.Services == nil {
		s.state.Services = []StoredService{}
	}
	if s.state.Applets == nil {
		s.state.Applets = []AppletDefinition{}
	}
	if s.state.Templates == nil {
		s.state.Templates = []AppletTemplate{}
	}
	if s.state.AppletRuns == nil {
		s.state.AppletRuns = []AppletRunRecord{}
	}

	officials := buildOfficialServices(nowISO)
	existingByID := map[string]int{}
	for idx, svc := range s.state.Services {
		existingByID[svc.ID] = idx
	}
	for _, off := range officials {
		if idx, exists := existingByID[off.ID]; !exists {
			s.state.Services = append(s.state.Services, off)
		} else {
			// Keep official concise names synced while preserving install count
			s.state.Services[idx].NameZh = off.NameZh
			s.state.Services[idx].NameEn = off.NameEn
			s.state.Services[idx].IsOfficial = true
			s.state.Services[idx].Visibility = "official"
			if len(s.state.Services[idx].Capabilities) == 0 {
				s.state.Services[idx].Capabilities = off.Capabilities
			}
		}
	}

	// Remove any legacy system-preset applets (seamless Push Portal has zero forced presets)
	filtered := make([]AppletDefinition, 0, len(s.state.Applets))
	for _, app := range s.state.Applets {
		if !app.IsSystemPreset {
			filtered = append(filtered, app)
		}
	}
	s.state.Applets = filtered
}

func sanitizeServiceDTO(svc StoredService) ServiceDefinition {
	out := svc.ServiceDefinition
	out.HasAuthSecret = strings.TrimSpace(svc.AuthSecret) != "" || out.HasAuthSecret
	if out.Tags == nil {
		out.Tags = []string{}
	}
	if out.Capabilities == nil {
		out.Capabilities = []ServiceCapabilityDef{}
	}
	return out
}

func (s *Server) visibleServicesLocked(user StoredUser) []ServiceDefinition {
	isAdmin := isAdminUser(user)
	out := make([]ServiceDefinition, 0, len(s.state.Services))
	for _, svc := range s.state.Services {
		if isAdmin || svc.Visibility == "official" || svc.Visibility == "shared" || svc.AuthorID == user.ID {
			out = append(out, sanitizeServiceDTO(svc))
		}
	}
	return out
}

func (s *Server) visibleTemplatesLocked(user StoredUser) []AppletTemplate {
	isAdmin := isAdminUser(user)
	out := make([]AppletTemplate, 0, len(s.state.Templates))
	for _, tpl := range s.state.Templates {
		if isAdmin || tpl.Visibility == "official" || tpl.Visibility == "shared" || tpl.AuthorID == user.ID {
			if tpl.Tags == nil {
				tpl.Tags = []string{}
			}
			if tpl.Steps == nil {
				tpl.Steps = []AppletPipelineStep{}
			}
			out = append(out, tpl)
		}
	}
	return out
}

func (s *Server) userAppletsLocked(user StoredUser) []AppletDefinition {
	now := time.Now().UTC()
	out := make([]AppletDefinition, 0)
	for i := range s.state.Applets {
		if s.state.Applets[i].UserID == user.ID {
			s.state.Applets[i].Quota = normalizeAppletQuota(s.state.Applets[i].Quota, now)
			app := s.state.Applets[i]
			if app.Steps == nil {
				app.Steps = []AppletPipelineStep{}
			}
			out = append(out, app)
		}
	}
	return out
}

// --- Execution Helpers (Template Ingredients, Filter, Local AI, Dispatch) ---

func renderIngredients(tmpl string, ctx map[string]map[string]string) string {
	if tmpl == "" {
		return ""
	}
	return reIngredientToken.ReplaceAllStringFunc(tmpl, func(match string) string {
		parts := reIngredientToken.FindStringSubmatch(match)
		if len(parts) != 3 {
			return ""
		}
		if bucket, ok := ctx[parts[1]]; ok {
			if val, ok2 := bucket[parts[2]]; ok2 {
				return val
			}
		}
		return ""
	})
}

func getConfigString(cfg map[string]any, key, fallback string) string {
	if cfg == nil {
		return fallback
	}
	v, ok := cfg[key]
	if !ok || v == nil {
		return fallback
	}
	switch t := v.(type) {
	case string:
		if strings.TrimSpace(t) == "" {
			return fallback
		}
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(t)
	default:
		return fmt.Sprintf("%v", v)
	}
}

func getConfigInt(cfg map[string]any, key string, fallback int) int {
	if cfg == nil {
		return fallback
	}
	v, ok := cfg[key]
	if !ok || v == nil {
		return fallback
	}
	switch t := v.(type) {
	case float64:
		return int(t)
	case int:
		return t
	case string:
		if n, err := strconv.Atoi(strings.TrimSpace(t)); err == nil {
			return n
		}
	}
	return fallback
}

func splitKeywords(raw string) []string {
	raw = strings.ReplaceAll(raw, "，", ",")
	raw = strings.ReplaceAll(raw, "\n", ",")
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if s := strings.ToLower(strings.TrimSpace(p)); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func parseHMMinutes(s string) (int, bool) {
	parts := strings.Split(strings.TrimSpace(s), ":")
	if len(parts) != 2 {
		return 0, false
	}
	h, err1 := strconv.Atoi(parts[0])
	m, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, false
	}
	return h*60 + m, true
}

func evaluateFilterGo(cfg map[string]any, title, content, priority string, now time.Time) (bool, string) {
	text := strings.ToLower(title + " " + content)

	if inc := splitKeywords(getConfigString(cfg, "includeKeywords", "")); len(inc) > 0 {
		matched := false
		for _, k := range inc {
			if strings.Contains(text, k) {
				matched = true
				break
			}
		}
		if !matched {
			return false, "未命中包含关键词 (" + strings.Join(inc, ", ") + ")"
		}
	}

	if exc := splitKeywords(getConfigString(cfg, "excludeKeywords", "")); len(exc) > 0 {
		for _, k := range exc {
			if strings.Contains(text, k) {
				return false, fmt.Sprintf(`命中屏蔽关键词 "%s"`, k)
			}
		}
	}

	minP := getConfigString(cfg, "minPriority", "low")
	if priorityRankMap[minP] > 0 && priorityRankMap[priority] < priorityRankMap[minP] {
		return false, fmt.Sprintf("优先级 %s 低于门槛 %s", priority, minP)
	}

	qStart := getConfigString(cfg, "quietHoursStart", "")
	qEnd := getConfigString(cfg, "quietHoursEnd", "")
	if sMin, ok1 := parseHMMinutes(qStart); ok1 {
		if eMin, ok2 := parseHMMinutes(qEnd); ok2 && sMin != eMin {
			curMin := now.Hour()*60 + now.Minute()
			inQuiet := false
			if sMin < eMin {
				inQuiet = curMin >= sMin && curMin < eMin
			} else {
				inQuiet = curMin >= sMin || curMin < eMin
			}
			if inQuiet && priority != "critical" {
				return false, fmt.Sprintf("当前处于静默时段 (%s–%s)，非 critical 消息已拦截", qStart, qEnd)
			}
		}
	}

	return true, "Filter 条件全部通过"
}

func runLocalAIProcessorGo(capID string, cfg map[string]any, title, content, priority string) map[string]string {
	lower := strings.ToLower(title + " " + content)
	sev := priority
	if sev == "" {
		sev = "normal"
	}
	for _, kw := range []string{"critical", "p0", "fatal", "down", "outage", "oom", "宕机", "严重", "故障", "502", "503"} {
		if strings.Contains(lower, kw) {
			sev = "critical"
			break
		}
	}
	if sev != "critical" {
		for _, kw := range []string{"warn", "warning", "high", "timeout", "slow", "超限", "告警", "磁盘", "cpu"} {
			if strings.Contains(lower, kw) {
				sev = "high"
				break
			}
		}
	}

	clean := strings.Join(strings.Fields(content), " ")
	maxLen := getConfigInt(cfg, "maxLength", 120)
	if maxLen < 40 {
		maxLen = 40
	}
	if maxLen > 260 {
		maxLen = 260
	}
	runes := []rune(clean)
	clipped := clean
	if len(runes) > maxLen {
		clipped = string(runes[:maxLen-1]) + "…"
	}

	style := getConfigString(cfg, "outputStyle", "concise")
	summary := ""
	if capID == "ai_classify" {
		cat := "常规事件"
		if strings.Contains(lower, "db") || strings.Contains(lower, "mysql") || strings.Contains(lower, "redis") {
			cat = "数据库/存储"
		} else if strings.Contains(lower, "cpu") || strings.Contains(lower, "disk") || strings.Contains(lower, "nas") {
			cat = "主机与基础设施"
		} else if strings.Contains(lower, "账单") || strings.Contains(lower, "生日") || strings.Contains(lower, "农历") {
			cat = "业务/日程提醒"
		}
		summary = fmt.Sprintf("[%s · %s] %s — %s", strings.ToUpper(sev), cat, title, clipped)
	} else if style == "bullet" {
		summary = fmt.Sprintf("• 事件：%s\n• 等级：%s\n• 摘要：%s", title, strings.ToUpper(sev), clipped)
	} else {
		summary = fmt.Sprintf("【AI 摘要 · %s】%s：%s", strings.ToUpper(sev), title, clipped)
	}

	suggestion := "常规知会，无需紧急介入"
	if sev == "critical" {
		suggestion = "建议立即排查核心节点并触发值班响应"
	} else if sev == "high" {
		suggestion = "建议在 30 分钟内确认指标趋势与日志"
	}

	return map[string]string{
		"summary":          summary,
		"severity":         sev,
		"actionSuggestion": suggestion,
		"rewrittenTitle":   fmt.Sprintf("[%s] %s", strings.ToUpper(sev), title),
	}
}

var automationHTTPClient = &http.Client{
	Timeout: 6 * time.Second,
	CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func extractFlatResponseData(rawBody []byte, statusCode int) (string, map[string]string) {
	out := map[string]string{"statusCode": strconv.Itoa(statusCode)}
	text := strings.TrimSpace(string(rawBody))
	summary := text
	if len(summary) > 220 {
		summary = summary[:220]
	}
	if summary == "" {
		summary = fmt.Sprintf("HTTP %d", statusCode)
	}
	if text != "" {
		var parsed map[string]any
		if err := json.Unmarshal(rawBody, &parsed); err == nil && parsed != nil {
			source := parsed
			if nested, ok := parsed["data"].(map[string]any); ok && nested != nil {
				source = nested
			}
			count := 0
			for k, v := range source {
				if count >= 24 {
					break
				}
				switch tv := v.(type) {
				case string:
					out[k] = tv
					count++
				case float64:
					out[k] = strconv.FormatFloat(tv, 'f', -1, 64)
					count++
				case bool:
					out[k] = strconv.FormatBool(tv)
					count++
				}
			}
			if s, ok := source["summary"].(string); ok && strings.TrimSpace(s) != "" {
				summary = strings.TrimSpace(s)
			} else if m, ok := parsed["message"].(string); ok && strings.TrimSpace(m) != "" {
				summary = strings.TrimSpace(m)
			}
		}
	}
	if len(summary) > 220 {
		summary = summary[:220]
	}
	out["summary"] = summary
	return summary, out
}

func sendSignedHTTPJSON(ctx context.Context, targetURL, secret string, payload map[string]any) (int, string, map[string]string, error) {
	if !isPublicHTTPURL(targetURL) {
		return 0, "", nil, fmt.Errorf("target URL blocked by SSRF guard (public http/https required)")
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return 0, "", nil, err
	}
	reqCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, targetURL, bytes.NewReader(body))
	if err != nil {
		return 0, "", nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Notify-Service-Protocol", "1.0")
	if strings.TrimSpace(secret) != "" {
		mac := hmac.New(sha256.New, []byte(strings.TrimSpace(secret)))
		mac.Write(body)
		req.Header.Set("X-Notify-Signature-256", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	}
	resp, err := automationHTTPClient.Do(req)
	if err != nil {
		return 0, "", nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 16384))
	summary, data := extractFlatResponseData(raw, resp.StatusCode)
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return resp.StatusCode, summary, data, nil
	}
	return resp.StatusCode, summary, data, fmt.Errorf("remote returned HTTP %d: %s", resp.StatusCode, summary)
}

func sendPublicGETQuery(ctx context.Context, targetURL string) (int, string, map[string]string, error) {
	if !isPublicHTTPURL(targetURL) {
		return 0, "", nil, fmt.Errorf("target URL blocked by SSRF guard (public http/https required)")
	}
	reqCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		return 0, "", nil, err
	}
	resp, err := automationHTTPClient.Do(req)
	if err != nil {
		return 0, "", nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 16384))
	summary, data := extractFlatResponseData(raw, resp.StatusCode)
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return resp.StatusCode, summary, data, nil
	}
	return resp.StatusCode, summary, data, fmt.Errorf("remote returned HTTP %d: %s", resp.StatusCode, summary)
}

// --- HTTP Handlers ---

func (s *Server) handleAutomationOverview(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, true)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.ensureAutomationStateLocked()

	services := s.visibleServicesLocked(user)
	applets := s.userAppletsLocked(user)
	templates := s.visibleTemplatesLocked(user)

	recentRuns := make([]AppletRunRecord, 0, 25)
	for _, run := range s.state.AppletRuns {
		if run.UserID == user.ID || isAdminUser(user) {
			recentRuns = append(recentRuns, run)
			if len(recentRuns) >= 25 {
				break
			}
		}
	}

	groupName, gQuota := s.groupAppQuotaLocked(user.GroupID)
	usedCustomSvc := 0
	for _, svc := range s.state.Services {
		if !svc.IsOfficial && svc.AuthorID == user.ID {
			usedCustomSvc++
		}
	}
	todayRuns, monthRuns, monthAI := 0, 0, 0
	for _, app := range applets {
		todayRuns += app.Quota.UsedToday
		monthRuns += app.Quota.UsedThisMonth
		monthAI += app.Quota.AIUsedThisMonth
	}

	writeJSON(w, http.StatusOK, AutomationOverviewPayload{
		Services:   services,
		Applets:    applets,
		Templates:  templates,
		RecentRuns: recentRuns,
		QuotaSummary: UserAutomationQuotaSummary{
			GroupName:                groupName,
			UsedApplets:              len(applets),
			MaxApplets:               gQuota.MaxAppletsPerUser,
			UsedCustomServices:       usedCustomSvc,
			MaxCustomServices:        gQuota.MaxCustomServicesPerUser,
			TodayAppletRuns:          todayRuns,
			MonthlyAppletRuns:        monthRuns,
			MonthlyAICalls:           monthAI,
			DefaultAppDailyRuns:      gQuota.DefaultAppDailyRuns,
			DefaultAppMonthlyRuns:    gQuota.DefaultAppMonthlyRuns,
			DefaultAppMonthlyAICalls: gQuota.DefaultAppMonthlyAICalls,
		},
	})
}

func (s *Server) handleServicesValidate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if _, _, ok := s.authenticateRequest(r, true); !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	var in StandardServiceManifestInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON manifest payload")
		return
	}
	valid, errs, warns := validateServiceManifest(in)
	status := http.StatusOK
	if !valid {
		status = http.StatusBadRequest
	}
	writeJSON(w, status, map[string]any{
		"valid":    valid,
		"errors":   errs,
		"warnings": warns,
	})
}

func (s *Server) handleServicesCollection(w http.ResponseWriter, r *http.Request) {
	user, _, ok := s.authenticateRequest(r, true)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}

	switch r.Method {
	case http.MethodGet:
		s.mu.Lock()
		s.ensureAutomationStateLocked()
		svcs := s.visibleServicesLocked(user)
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"services": svcs})

	case http.MethodPost:
		var in StandardServiceManifestInput
		if err := decodeJSON(r, &in); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		valid, errs, _ := validateServiceManifest(in)
		if !valid {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": errs[0], "errors": errs})
			return
		}

		s.mu.Lock()
		defer s.mu.Unlock()
		s.ensureAutomationStateLocked()

		isAdmin := isAdminUser(user)
		vis := "private"
		if in.Visibility == "official" && isAdmin {
			vis = "official"
		} else if in.Visibility == "shared" {
			vis = "shared"
		}

		_, gQuota := s.groupAppQuotaLocked(user.GroupID)
		myCustom := 0
		for _, svc := range s.state.Services {
			if !svc.IsOfficial && svc.AuthorID == user.ID {
				myCustom++
			}
		}
		if !isAdmin && gQuota.MaxCustomServicesPerUser > 0 && myCustom >= gQuota.MaxCustomServicesPerUser {
			writeError(w, http.StatusForbidden, fmt.Sprintf("Custom service limit reached (%d/%d).", myCustom, gQuota.MaxCustomServicesPerUser))
			return
		}

		cleanSlug := strings.ToLower(strings.TrimSpace(in.Slug))
		for _, existing := range s.state.Services {
			if existing.Slug == cleanSlug {
				writeError(w, http.StatusConflict, fmt.Sprintf(`Service slug "%s" already exists.`, cleanSlug))
				return
			}
		}

		// Enforce standard protocol endpoint path per capability type + ID
		caps := make([]ServiceCapabilityDef, 0, len(in.Capabilities))
		for _, c := range in.Capabilities {
			c.ID = strings.ToLower(strings.TrimSpace(c.ID))
			c.EndpointPath = buildStandardCapabilityEndpoint(c.Type, c.ID)
			if c.HTTPMethod == "" {
				c.HTTPMethod = "POST"
			}
			if c.ConfigSchema == nil {
				c.ConfigSchema = []ServiceFieldSchema{}
			}
			if c.OutputIngredients == nil {
				c.OutputIngredients = []ServiceIngredient{}
			}
			if strings.TrimSpace(c.NameEn) == "" {
				c.NameEn = c.NameZh
			}
			if strings.TrimSpace(c.DescriptionEn) == "" {
				c.DescriptionEn = c.DescriptionZh
			}
			caps = append(caps, c)
		}

		nowISO := time.Now().UTC().Format(time.RFC3339)
		idPrefix := "svc_custom_"
		if vis == "official" {
			idPrefix = "svc_official_"
		}
		nameEn := strings.TrimSpace(in.NameEn)
		if nameEn == "" {
			nameEn = strings.TrimSpace(in.NameZh)
		}
		descEn := strings.TrimSpace(in.DescriptionEn)
		if descEn == "" {
			descEn = strings.TrimSpace(in.DescriptionZh)
		}
		icon := strings.TrimSpace(in.Icon)
		if icon == "" {
			icon = "puzzle"
		}
		color := strings.TrimSpace(in.AccentColor)
		if color == "" {
			color = "blue"
		}
		ver := strings.TrimSpace(in.Version)
		if ver == "" {
			ver = "1.0.0"
		}
		authType := strings.TrimSpace(in.AuthType)
		if authType == "" {
			authType = "hmac_sha256"
		}
		tags := in.Tags
		if len(tags) == 0 {
			tags = []string{vis}
		}

		rec := StoredService{
			ServiceDefinition: ServiceDefinition{
				ID:              idPrefix + randomHex(4),
				Slug:            cleanSlug,
				ProtocolVersion: "1.0",
				NameZh:          strings.TrimSpace(in.NameZh),
				NameEn:          nameEn,
				DescriptionZh:   strings.TrimSpace(in.DescriptionZh),
				DescriptionEn:   descEn,
				Category:        in.Category,
				Icon:            icon,
				AccentColor:     color,
				Visibility:      vis,
				IsOfficial:      vis == "official",
				AuthorID:        user.ID,
				AuthorName:      user.DisplayName,
				Version:         ver,
				Tags:            tags,
				AuthType:        authType,
				BaseURL:         strings.TrimSpace(in.BaseURL),
				HasAuthSecret:   strings.TrimSpace(in.AuthSecret) != "",
				Capabilities:    caps,
				InstallCount:    0,
				CreatedAt:       nowISO,
				UpdatedAt:       nowISO,
			},
			AuthSecret: strings.TrimSpace(in.AuthSecret),
		}

		s.state.Services = append([]StoredService{rec}, s.state.Services...)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusCreated, map[string]any{"service": sanitizeServiceDTO(rec)})

	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleServiceItem(w http.ResponseWriter, r *http.Request) {
	user, _, ok := s.authenticateRequest(r, true)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}

	rel := strings.TrimPrefix(r.URL.Path, "/api/services/")
	parts := strings.Split(strings.Trim(rel, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeError(w, http.StatusNotFound, "Service ID required")
		return
	}
	serviceID := parts[0]
	action := ""
	if len(parts) > 1 {
		action = parts[1]
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.ensureAutomationStateLocked()

	idx := -1
	for i := range s.state.Services {
		if s.state.Services[i].ID == serviceID {
			idx = i
			break
		}
	}
	if idx < 0 {
		writeError(w, http.StatusNotFound, "Service not found")
		return
	}

	isAdmin := isAdminUser(user)
	svc := &s.state.Services[idx]

	switch {
	case action == "share" && r.Method == http.MethodPost:
		var body struct {
			Visibility string `json:"visibility"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		if !isAdmin && (svc.IsOfficial || svc.AuthorID != user.ID) {
			writeError(w, http.StatusForbidden, "Only the service author or admin can change visibility")
			return
		}
		if body.Visibility == "official" && !isAdmin {
			writeError(w, http.StatusForbidden, "Only administrators can publish official services")
			return
		}
		if body.Visibility != "official" && body.Visibility != "shared" && body.Visibility != "private" {
			writeError(w, http.StatusBadRequest, "Invalid visibility")
			return
		}
		svc.Visibility = body.Visibility
		svc.IsOfficial = body.Visibility == "official"
		svc.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusOK, map[string]any{"service": sanitizeServiceDTO(*svc)})

	case action == "clone" && r.Method == http.MethodPost:
		if svc.Visibility == "private" && svc.AuthorID != user.ID && !isAdmin {
			writeError(w, http.StatusForbidden, "Cannot clone private service")
			return
		}
		nowISO := time.Now().UTC().Format(time.RFC3339)
		cloned := *svc
		cloned.ID = "svc_custom_" + randomHex(4)
		cloned.Slug = fmt.Sprintf("%s_%s", svc.Slug, randomHex(2))
		cloned.NameZh = svc.NameZh + " (副本)"
		cloned.NameEn = svc.NameEn + " (Copy)"
		cloned.Visibility = "private"
		cloned.IsOfficial = false
		cloned.AuthorID = user.ID
		cloned.AuthorName = user.DisplayName
		cloned.AuthSecret = ""
		cloned.HasAuthSecret = false
		cloned.InstallCount = 0
		cloned.CreatedAt = nowISO
		cloned.UpdatedAt = nowISO
		svc.InstallCount++
		s.state.Services = append([]StoredService{cloned}, s.state.Services...)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusCreated, map[string]any{"service": sanitizeServiceDTO(cloned)})

	case action == "" && r.Method == http.MethodDelete:
		if !isAdmin && (svc.IsOfficial || svc.AuthorID != user.ID) {
			writeError(w, http.StatusForbidden, "Only the service author or admin can delete this service")
			return
		}
		s.state.Services = append(s.state.Services[:idx], s.state.Services[idx+1:]...)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleTemplatesCollection(w http.ResponseWriter, r *http.Request) {
	user, _, ok := s.authenticateRequest(r, true)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}

	switch r.Method {
	case http.MethodGet:
		s.mu.Lock()
		s.ensureAutomationStateLocked()
		list := s.visibleTemplatesLocked(user)
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"templates": list})

	case http.MethodPost:
		var body struct {
			FromAppletID string                `json:"fromAppletId"`
			Name         string                `json:"name"`
			Description  string                `json:"description"`
			Category     string                `json:"category"`
			Visibility   string                `json:"visibility"`
			Trigger      *AppletTriggerBinding `json:"trigger"`
			Steps        []AppletPipelineStep  `json:"steps"`
			Quota        *AppletQuotaConfig    `json:"quota"`
			Tags         []string              `json:"tags"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}

		s.mu.Lock()
		defer s.mu.Unlock()
		s.ensureAutomationStateLocked()

		var trig AppletTriggerBinding
		var steps []AppletPipelineStep
		name := strings.TrimSpace(body.Name)
		desc := strings.TrimSpace(body.Description)
		var quota *AppletQuotaConfig = body.Quota

		if strings.TrimSpace(body.FromAppletID) != "" {
			found := false
			for _, app := range s.state.Applets {
				if app.ID == body.FromAppletID && (app.UserID == user.ID || isAdminUser(user)) {
					trig = app.Trigger
					steps = app.Steps
					if name == "" {
						name = app.Name
					}
					if desc == "" {
						desc = app.Description
					}
					qCopy := app.Quota
					quota = &qCopy
					found = true
					break
				}
			}
			if !found {
				writeError(w, http.StatusNotFound, "Source applet not found")
				return
			}
		} else {
			if body.Trigger == nil || strings.TrimSpace(body.Trigger.ServiceID) == "" || len(body.Steps) == 0 {
				writeError(w, http.StatusBadRequest, "Template requires a trigger and at least one step")
				return
			}
			trig = *body.Trigger
			steps = body.Steps
		}

		if name == "" {
			writeError(w, http.StatusBadRequest, "Template name is required")
			return
		}

		isAdmin := isAdminUser(user)
		vis := "shared"
		if body.Visibility == "official" && isAdmin {
			vis = "official"
		} else if body.Visibility == "private" {
			vis = "private"
		}

		cat := strings.TrimSpace(body.Category)
		if cat == "" {
			cat = "general"
		}
		tags := body.Tags
		if tags == nil {
			tags = []string{}
		}
		nowISO := time.Now().UTC().Format(time.RFC3339)

		tpl := AppletTemplate{
			ID:          "tpl_" + randomHex(4),
			Name:        name,
			Description: desc,
			Category:    cat,
			Visibility:  vis,
			IsOfficial:  vis == "official",
			AuthorID:    user.ID,
			AuthorName:  user.DisplayName,
			Trigger:     trig,
			Steps:       steps,
			Quota:       quota,
			UsageCount:  0,
			Tags:        tags,
			CreatedAt:   nowISO,
			UpdatedAt:   nowISO,
		}
		s.state.Templates = append([]AppletTemplate{tpl}, s.state.Templates...)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusCreated, map[string]any{"template": tpl})

	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleTemplateItem(w http.ResponseWriter, r *http.Request) {
	user, _, ok := s.authenticateRequest(r, true)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}

	rel := strings.TrimPrefix(r.URL.Path, "/api/templates/")
	parts := strings.Split(strings.Trim(rel, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeError(w, http.StatusNotFound, "Template ID required")
		return
	}
	tplID := parts[0]
	action := ""
	if len(parts) > 1 {
		action = parts[1]
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.ensureAutomationStateLocked()

	idx := -1
	for i := range s.state.Templates {
		if s.state.Templates[i].ID == tplID {
			idx = i
			break
		}
	}
	if idx < 0 {
		writeError(w, http.StatusNotFound, "Template not found")
		return
	}

	isAdmin := isAdminUser(user)
	tpl := &s.state.Templates[idx]

	switch {
	case action == "visibility" && r.Method == http.MethodPost:
		var body struct {
			Visibility string `json:"visibility"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		if !isAdmin && (tpl.IsOfficial || tpl.AuthorID != user.ID) {
			writeError(w, http.StatusForbidden, "Only template author or admin can change visibility")
			return
		}
		if body.Visibility == "official" && !isAdmin {
			writeError(w, http.StatusForbidden, "Only administrators can publish official templates")
			return
		}
		if body.Visibility != "official" && body.Visibility != "shared" && body.Visibility != "private" {
			writeError(w, http.StatusBadRequest, "Invalid visibility")
			return
		}
		tpl.Visibility = body.Visibility
		tpl.IsOfficial = body.Visibility == "official"
		tpl.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusOK, map[string]any{"template": *tpl})

	case action == "use" && r.Method == http.MethodPost:
		if tpl.Visibility == "private" && tpl.AuthorID != user.ID && !isAdmin {
			writeError(w, http.StatusForbidden, "Private template cannot be accessed")
			return
		}
		var body struct {
			Name string `json:"name"`
		}
		_ = decodeJSON(r, &body)
		name := strings.TrimSpace(body.Name)
		if name == "" {
			name = tpl.Name
		}
		app, statusCode, errMsg := s.createAppletLocked(user, name, tpl.Description, true, tpl.Trigger, tpl.Steps, tpl.Quota)
		if errMsg != "" {
			writeError(w, statusCode, errMsg)
			return
		}
		tpl.UsageCount++
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusCreated, map[string]any{"applet": app, "template": *tpl})

	case action == "" && r.Method == http.MethodDelete:
		if !isAdmin && (tpl.IsOfficial || tpl.AuthorID != user.ID) {
			writeError(w, http.StatusForbidden, "Only template author or admin can delete this template")
			return
		}
		s.state.Templates = append(s.state.Templates[:idx], s.state.Templates[idx+1:]...)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) createAppletLocked(
	user StoredUser,
	name, desc string,
	enabled bool,
	trig AppletTriggerBinding,
	steps []AppletPipelineStep,
	quotaIn *AppletQuotaConfig,
) (AppletDefinition, int, string) {
	if strings.TrimSpace(name) == "" {
		return AppletDefinition{}, http.StatusBadRequest, "Applet name is required"
	}
	if strings.TrimSpace(trig.ServiceID) == "" || strings.TrimSpace(trig.CapabilityID) == "" {
		return AppletDefinition{}, http.StatusBadRequest, "Trigger service and capability are required"
	}
	if len(steps) == 0 {
		return AppletDefinition{}, http.StatusBadRequest, "At least one pipeline step (action/filter/ai) is required"
	}

	_, gQuota := s.groupAppQuotaLocked(user.GroupID)
	used := 0
	for _, a := range s.state.Applets {
		if a.UserID == user.ID {
			used++
		}
	}
	if !isAdminUser(user) && gQuota.MaxAppletsPerUser > 0 && used >= gQuota.MaxAppletsPerUser {
		return AppletDefinition{}, http.StatusForbidden, fmt.Sprintf("Applet limit reached (%d/%d) for your group.", used, gQuota.MaxAppletsPerUser)
	}

	now := time.Now().UTC()
	nowISO := now.Format(time.RFC3339)
	q := defaultAppletQuota(now, &AppletQuotaConfig{
		DailyRunLimit:   gQuota.DefaultAppDailyRuns,
		MonthlyRunLimit: gQuota.DefaultAppMonthlyRuns,
		RateLimitPerMin: 20,
		MonthlyAILimit:  gQuota.DefaultAppMonthlyAICalls,
		OnLimitReached:  "block",
	})
	if quotaIn != nil {
		q = defaultAppletQuota(now, quotaIn)
	}

	cleanSteps := make([]AppletPipelineStep, 0, len(steps))
	for i, st := range steps {
		if strings.TrimSpace(st.ID) == "" {
			st.ID = fmt.Sprintf("step_%d_%s", i+1, randomHex(2))
		}
		if st.Config == nil {
			st.Config = map[string]any{}
		}
		cleanSteps = append(cleanSteps, st)
	}
	if trig.Config == nil {
		trig.Config = map[string]any{}
	}

	nextSched := ""
	if isCalendarTriggerBinding(trig) {
		if sched, ok := parseCalendarScheduleFromConfig(trig.Config); ok {
			if occs := computeNextCalendarOccurrences(sched, 1, now); len(occs) > 0 {
				nextSched = occs[0].ISOTime
			}
		}
	}

	app := AppletDefinition{
		ID:              "app_" + randomHex(4),
		UserID:          user.ID,
		Name:            strings.TrimSpace(name),
		Description:     strings.TrimSpace(desc),
		Enabled:         enabled,
		Trigger:         trig,
		Steps:           cleanSteps,
		Quota:           q,
		NextScheduledAt: nextSched,
		TotalRuns:       0,
		CreatedAt:       nowISO,
		UpdatedAt:       nowISO,
	}

	// Increment install counts on referenced services
	usedSvc := map[string]bool{trig.ServiceID: true}
	for _, st := range cleanSteps {
		usedSvc[st.ServiceID] = true
	}
	for i := range s.state.Services {
		if usedSvc[s.state.Services[i].ID] {
			s.state.Services[i].InstallCount++
		}
	}

	s.state.Applets = append([]AppletDefinition{app}, s.state.Applets...)
	return app, http.StatusCreated, ""
}

func (s *Server) handleAppletsCollection(w http.ResponseWriter, r *http.Request) {
	user, _, ok := s.authenticateRequest(r, true)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}

	switch r.Method {
	case http.MethodGet:
		s.mu.Lock()
		s.ensureAutomationStateLocked()
		list := s.userAppletsLocked(user)
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"applets": list})

	case http.MethodPost:
		var body struct {
			Name        string               `json:"name"`
			Description string               `json:"description"`
			Enabled     *bool                `json:"enabled"`
			Trigger     AppletTriggerBinding `json:"trigger"`
			Steps       []AppletPipelineStep `json:"steps"`
			Quota       *AppletQuotaConfig   `json:"quota"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		enabled := true
		if body.Enabled != nil {
			enabled = *body.Enabled
		}
		s.mu.Lock()
		s.ensureAutomationStateLocked()
		app, code, errMsg := s.createAppletLocked(user, body.Name, body.Description, enabled, body.Trigger, body.Steps, body.Quota)
		if errMsg == "" {
			_ = s.saveStateLocked()
		}
		s.mu.Unlock()
		if errMsg != "" {
			writeError(w, code, errMsg)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"applet": app})

	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleAppletFromRecipe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, _, ok := s.authenticateRequest(r, true)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}
	var body struct {
		TemplateID string `json:"templateId"`
		Name       string `json:"name"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "Invalid JSON payload")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ensureAutomationStateLocked()

	for i := range s.state.Templates {
		tpl := &s.state.Templates[i]
		if tpl.ID == body.TemplateID {
			if tpl.Visibility == "private" && tpl.AuthorID != user.ID && !isAdminUser(user) {
				writeError(w, http.StatusForbidden, "Private template cannot be accessed")
				return
			}
			name := strings.TrimSpace(body.Name)
			if name == "" {
				name = tpl.Name
			}
			app, code, errMsg := s.createAppletLocked(user, name, tpl.Description, true, tpl.Trigger, tpl.Steps, tpl.Quota)
			if errMsg != "" {
				writeError(w, code, errMsg)
				return
			}
			tpl.UsageCount++
			_ = s.saveStateLocked()
			writeJSON(w, http.StatusCreated, map[string]any{"applet": app})
			return
		}
	}
	writeError(w, http.StatusNotFound, "Template not found")
}

func (s *Server) handleAppletItem(w http.ResponseWriter, r *http.Request) {
	user, _, ok := s.authenticateRequest(r, true)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Authentication required")
		return
	}

	rel := strings.TrimPrefix(r.URL.Path, "/api/applets/")
	parts := strings.Split(strings.Trim(rel, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeError(w, http.StatusNotFound, "Applet ID required")
		return
	}
	appletID := parts[0]
	action := ""
	if len(parts) > 1 {
		action = parts[1]
	}

	// Test-run needs to release lock while calling executeDispatchForActor / HTTP requests
	if action == "test-run" && r.Method == http.MethodPost {
		s.handleAppletTestRun(w, r, user, appletID)
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.ensureAutomationStateLocked()

	idx := -1
	for i := range s.state.Applets {
		if s.state.Applets[i].ID == appletID {
			idx = i
			break
		}
	}
	if idx < 0 {
		writeError(w, http.StatusNotFound, "Applet not found")
		return
	}
	app := &s.state.Applets[idx]
	if app.UserID != user.ID && !isAdminUser(user) {
		writeError(w, http.StatusForbidden, "Forbidden")
		return
	}

	switch {
	case action == "toggle" && r.Method == http.MethodPost:
		var body struct {
			Enabled *bool `json:"enabled"`
		}
		_ = decodeJSON(r, &body)
		if body.Enabled != nil {
			app.Enabled = *body.Enabled
		} else {
			app.Enabled = !app.Enabled
		}
		app.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusOK, map[string]any{"applet": *app})

	case action == "reset-quota" && r.Method == http.MethodPost:
		now := time.Now().UTC()
		app.Quota.UsedToday = 0
		app.Quota.UsedThisMonth = 0
		app.Quota.AIUsedThisMonth = 0
		app.Quota.LastResetDay = now.Format("2006-01-02")
		app.Quota.LastResetMonth = now.Format("2006-01")
		app.UpdatedAt = now.Format(time.RFC3339)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusOK, map[string]any{"applet": *app})

	case action == "" && r.Method == http.MethodPut:
		var body struct {
			Name        string                `json:"name"`
			Description string                `json:"description"`
			Enabled     *bool                 `json:"enabled"`
			Trigger     *AppletTriggerBinding `json:"trigger"`
			Steps       []AppletPipelineStep  `json:"steps"`
			Quota       *AppletQuotaConfig    `json:"quota"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeError(w, http.StatusBadRequest, "Invalid JSON payload")
			return
		}
		if strings.TrimSpace(body.Name) != "" {
			app.Name = strings.TrimSpace(body.Name)
		}
		app.Description = strings.TrimSpace(body.Description)
		if body.Enabled != nil {
			app.Enabled = *body.Enabled
		}
		if body.Trigger != nil && strings.TrimSpace(body.Trigger.ServiceID) != "" {
			app.Trigger = *body.Trigger
		}
		if len(body.Steps) > 0 {
			app.Steps = body.Steps
		}
		if body.Quota != nil {
			app.Quota.DailyRunLimit = body.Quota.DailyRunLimit
			app.Quota.MonthlyRunLimit = body.Quota.MonthlyRunLimit
			app.Quota.RateLimitPerMin = body.Quota.RateLimitPerMin
			app.Quota.MonthlyAILimit = body.Quota.MonthlyAILimit
			if body.Quota.OnLimitReached != "" {
				app.Quota.OnLimitReached = body.Quota.OnLimitReached
			}
		}
		if isCalendarTriggerBinding(app.Trigger) {
			if sched, ok := parseCalendarScheduleFromConfig(app.Trigger.Config); ok {
				if occs := computeNextCalendarOccurrences(sched, 1, time.Now().UTC()); len(occs) > 0 {
					app.NextScheduledAt = occs[0].ISOTime
				} else {
					app.NextScheduledAt = ""
				}
			}
		} else {
			app.NextScheduledAt = ""
		}
		app.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusOK, map[string]any{"applet": *app})

	case action == "" && r.Method == http.MethodDelete:
		s.state.Applets = append(s.state.Applets[:idx], s.state.Applets[idx+1:]...)
		_ = s.saveStateLocked()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleAppletTestRun(w http.ResponseWriter, r *http.Request, user StoredUser, appletID string) {
	var body struct {
		Title          string `json:"title"`
		Content        string `json:"content"`
		Priority       string `json:"priority"`
		TriggerPayload *struct {
			Title    string `json:"title"`
			Content  string `json:"content"`
			Priority string `json:"priority"`
		} `json:"triggerPayload"`
	}
	_ = decodeJSON(r, &body)

	title := strings.TrimSpace(body.Title)
	content := strings.TrimSpace(body.Content)
	priority := strings.TrimSpace(body.Priority)
	if body.TriggerPayload != nil {
		if title == "" {
			title = strings.TrimSpace(body.TriggerPayload.Title)
		}
		if content == "" {
			content = strings.TrimSpace(body.TriggerPayload.Content)
		}
		if priority == "" {
			priority = strings.TrimSpace(body.TriggerPayload.Priority)
		}
	}

	s.mu.Lock()
	s.ensureAutomationStateLocked()
	var appCopy AppletDefinition
	found := false
	for i := range s.state.Applets {
		if s.state.Applets[i].ID == appletID {
			if s.state.Applets[i].UserID != user.ID && !isAdminUser(user) {
				s.mu.Unlock()
				writeError(w, http.StatusForbidden, "Forbidden")
				return
			}
			appCopy = s.state.Applets[i]
			found = true
			break
		}
	}
	svcMap := map[string]StoredService{}
	for _, sv := range s.state.Services {
		svcMap[sv.ID] = sv
	}
	s.mu.Unlock()

	if !found {
		writeError(w, http.StatusNotFound, "Applet not found")
		return
	}

	rec, okRun := s.executeApplet(r.Context(), user, appCopy, svcMap, "manual_test", title, content, priority, time.Now().UTC())
	writeJSON(w, http.StatusOK, map[string]any{"run": rec, "ok": okRun})
}

func resolveCapabilityEndpointPath(svcDef StoredService, kind, capID string) string {
	for _, c := range svcDef.Capabilities {
		if c.ID == capID && strings.TrimSpace(c.EndpointPath) != "" {
			return strings.TrimSpace(c.EndpointPath)
		}
	}
	return buildStandardCapabilityEndpoint(kind, capID)
}

func (s *Server) executeApplet(
	ctx context.Context,
	user StoredUser,
	appCopy AppletDefinition,
	svcMap map[string]StoredService,
	triggerSource string,
	rawTitle, rawContent, rawPriority string,
	now time.Time,
) (AppletRunRecord, bool) {
	startTime := now.UTC()
	q := normalizeAppletQuota(appCopy.Quota, startTime)

	hasAIStep := false
	for _, st := range appCopy.Steps {
		if st.Enabled && st.Kind == "ai" {
			hasAIStep = true
			break
		}
	}

	// Evaluate per-application quota
	blockedReason := ""
	skipAI := false
	if q.DailyRunLimit > 0 && q.UsedToday >= q.DailyRunLimit && q.OnLimitReached != "warn_only" {
		blockedReason = fmt.Sprintf("Application daily run limit exceeded (%d/%d).", q.UsedToday, q.DailyRunLimit)
	} else if q.MonthlyRunLimit > 0 && q.UsedThisMonth >= q.MonthlyRunLimit && q.OnLimitReached != "warn_only" {
		blockedReason = fmt.Sprintf("Application monthly run limit exceeded (%d/%d).", q.UsedThisMonth, q.MonthlyRunLimit)
	} else if hasAIStep && q.MonthlyAILimit > 0 && q.AIUsedThisMonth >= q.MonthlyAILimit {
		if q.OnLimitReached == "degrade_skip_ai" {
			skipAI = true
		} else if q.OnLimitReached != "warn_only" {
			blockedReason = fmt.Sprintf("Application monthly AI call quota exceeded (%d/%d).", q.AIUsedThisMonth, q.MonthlyAILimit)
		}
	}

	if blockedReason != "" {
		rec := AppletRunRecord{
			ID:              "run_" + randomHex(4),
			AppletID:        appCopy.ID,
			AppletName:      appCopy.Name,
			UserID:          user.ID,
			TriggerSource:   triggerSource,
			Status:          "quota_blocked",
			Summary:         blockedReason,
			DeliveryLogIDs:  []string{},
			StepTraces:      []AppletStepTrace{},
			StartedAt:       startTime.Format(time.RFC3339),
			CompletedAt:     time.Now().UTC().Format(time.RFC3339),
			TotalDurationMs: time.Since(startTime).Milliseconds(),
		}
		s.recordAppletRun(appCopy.ID, rec, false, false, "")
		return rec, false
	}

	tzName := "Asia/Shanghai"
	nextSched := appCopy.NextScheduledAt
	title := strings.TrimSpace(rawTitle)
	content := strings.TrimSpace(rawContent)
	if isCalendarTriggerBinding(appCopy.Trigger) {
		if sched, ok := parseCalendarScheduleFromConfig(appCopy.Trigger.Config); ok {
			tzName = sched.Timezone
			if title == "" {
				title = strings.TrimSpace(sched.ReminderTitle)
			}
			if content == "" {
				content = strings.TrimSpace(sched.ReminderContent)
			}
			if occs := computeNextCalendarOccurrences(sched, 1, startTime.Add(time.Minute)); len(occs) > 0 {
				nextSched = occs[0].ISOTime
			} else {
				nextSched = ""
			}
		}
	}

	calCtx := getTodayCalendarContextGo(startTime, tzName)
	if title == "" {
		if triggerSource == "schedule" {
			title = fmt.Sprintf("%s 定时提醒", appCopy.Name)
		} else {
			title = fmt.Sprintf("[%s] 测试触发通知", appCopy.Name)
		}
	}
	if content == "" {
		if triggerSource == "schedule" {
			content = fmt.Sprintf("公历 %s（农历 %s）日程已触发。", calCtx["solarDate"], calCtx["lunarDate"])
		} else {
			content = fmt.Sprintf("来自应用「%s」的手动试运行事件（时间：%s）。", appCopy.Name, startTime.Format("2006-01-02 15:04:05 UTC"))
		}
	}
	priority := strings.TrimSpace(rawPriority)
	if priority == "" {
		priority = "normal"
	}

	ingCtx := map[string]map[string]string{
		"meta": {
			"appName": appCopy.Name,
			"appId":   appCopy.ID,
		},
		"trigger": {
			"title":         title,
			"content":       content,
			"priority":      priority,
			"solarDate":     calCtx["solarDate"],
			"gregorianDate": calCtx["gregorianDate"],
			"lunarDate":     calCtx["lunarDate"],
			"lunarShort":    calCtx["lunarShort"],
			"festival":      calCtx["festival"],
		},
		"query": {},
		"ai":    {},
	}

	traces := make([]AppletStepTrace, 0, len(appCopy.Steps))
	deliveryLogIDs := make([]string, 0)
	finalStatus := "success"
	summary := "所有编排步骤执行完成"
	aiUsed := false

stepLoop:
	for _, st := range appCopy.Steps {
		if !st.Enabled {
			continue
		}
		stStart := time.Now()
		switch st.Kind {
		case "query":
			if st.ServiceID == "svc_calendar_lunar" && (st.CapabilityID == "query_today_lunar" || st.CapabilityID == "get_date_context") {
				stepTZ := getConfigString(st.Config, "timezone", tzName)
				qCal := getTodayCalendarContextGo(startTime, stepTZ)
				for k, v := range qCal {
					ingCtx["query"][k] = v
				}
				traces = append(traces, AppletStepTrace{
					StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
					Status: "success", DurationMs: time.Since(stStart).Milliseconds(),
					Detail: fmt.Sprintf("公历 %s / 农历 %s", qCal["solarDate"], qCal["lunarDate"]),
				})
			} else if st.ServiceID == "svc_http_connector" && st.CapabilityID == "http_json_query" {
				rawURL := strings.TrimSpace(getConfigString(st.Config, "url", ""))
				fallback := getConfigString(st.Config, "fallbackSummary", "200 OK")
				if rawURL == "" {
					ingCtx["query"]["statusCode"] = "0"
					ingCtx["query"]["summary"] = fallback
					traces = append(traces, AppletStepTrace{
						StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
						Status: "success", DurationMs: time.Since(stStart).Milliseconds(), Detail: "未配置目标 URL，使用兜底摘要",
					})
				} else {
					code, qSummary, qData, err := sendPublicGETQuery(ctx, rawURL)
					if err != nil {
						ingCtx["query"]["statusCode"] = strconv.Itoa(code)
						ingCtx["query"]["summary"] = fallback
						traces = append(traces, AppletStepTrace{
							StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
							Status: "failed", DurationMs: time.Since(stStart).Milliseconds(), Detail: err.Error(),
						})
					} else {
						for k, v := range qData {
							ingCtx["query"][k] = v
						}
						traces = append(traces, AppletStepTrace{
							StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
							Status: "success", DurationMs: time.Since(stStart).Milliseconds(), Detail: fmt.Sprintf("HTTP %d: %s", code, qSummary),
						})
					}
				}
			} else if svcDef, okSvc := svcMap[st.ServiceID]; okSvc && !svcDef.IsOfficial && strings.TrimSpace(svcDef.BaseURL) != "" {
				ep := resolveCapabilityEndpointPath(svcDef, st.Kind, st.CapabilityID)
				if !strings.HasPrefix(ep, "/") {
					ep = "/" + ep
				}
				fullURL := strings.TrimRight(svcDef.BaseURL, "/") + ep
				code, qSummary, qData, err := sendSignedHTTPJSON(ctx, fullURL, svcDef.AuthSecret, map[string]any{
					"appletId": appCopy.ID, "capabilityId": st.CapabilityID, "config": st.Config, "ingredients": ingCtx,
				})
				for k, v := range qData {
					ingCtx["query"][k] = v
				}
				if err != nil {
					traces = append(traces, AppletStepTrace{
						StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
						Status: "failed", DurationMs: time.Since(stStart).Milliseconds(), Detail: err.Error(),
					})
				} else {
					traces = append(traces, AppletStepTrace{
						StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
						Status: "success", DurationMs: time.Since(stStart).Milliseconds(), Detail: fmt.Sprintf("外部 Query HTTP %d: %s", code, qSummary),
					})
				}
			} else {
				for k, v := range calCtx {
					ingCtx["query"][k] = v
				}
				ingCtx["query"]["summary"] = "上下文查询完成（自定义服务未配置 baseUrl）"
				traces = append(traces, AppletStepTrace{
					StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
					Status: "success", DurationMs: time.Since(stStart).Milliseconds(), Detail: ingCtx["query"]["summary"],
				})
			}

		case "filter":
			passed, reason := evaluateFilterGo(st.Config, title, content, priority, nowInTimezone(startTime, tzName))
			if !passed {
				traces = append(traces, AppletStepTrace{
					StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
					Status: "filtered", DurationMs: time.Since(stStart).Milliseconds(), Detail: reason,
				})
				finalStatus = "filtered"
				summary = reason
				break stepLoop
			}
			traces = append(traces, AppletStepTrace{
				StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
				Status: "success", DurationMs: time.Since(stStart).Milliseconds(), Detail: reason,
			})

		case "ai":
			if skipAI {
				traces = append(traces, AppletStepTrace{
					StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
					Status: "skipped", DurationMs: 0, Detail: "AI 月度额度已满，已按降级策略跳过 AI 步骤",
				})
				continue
			}
			aiOut := runLocalAIProcessorGo(st.CapabilityID, st.Config, title, content, priority)
			for k, v := range aiOut {
				ingCtx["ai"][k] = v
			}
			if aiOut["severity"] != "" {
				priority = aiOut["severity"]
			}
			aiUsed = true
			traces = append(traces, AppletStepTrace{
				StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
				Status: "success", DurationMs: time.Since(stStart).Milliseconds(), Detail: aiOut["summary"],
			})

		case "action":
			renderedTitle := renderIngredients(getConfigString(st.Config, "titleTemplate", "{{trigger.title}}"), ingCtx)
			if strings.TrimSpace(renderedTitle) == "" {
				renderedTitle = title
			}
			renderedContent := renderIngredients(getConfigString(st.Config, "contentTemplate", "{{trigger.content}}"), ingCtx)
			if strings.TrimSpace(renderedContent) == "" {
				renderedContent = content
			}
			effPriority := getConfigString(st.Config, "priority", "inherit")
			if effPriority == "" || effPriority == "inherit" {
				effPriority = priority
			}

			if st.ServiceID == "svc_http_action" {
				targetURL := getConfigString(st.Config, "url", "")
				code, detail, _, err := sendSignedHTTPJSON(ctx, targetURL, "", map[string]any{
					"appletId": appCopy.ID, "title": renderedTitle, "content": renderedContent, "priority": effPriority,
				})
				if err != nil {
					finalStatus = "failed"
					summary = err.Error()
					traces = append(traces, AppletStepTrace{
						StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
						Status: "failed", DurationMs: time.Since(stStart).Milliseconds(), Detail: err.Error(),
					})
				} else {
					traces = append(traces, AppletStepTrace{
						StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
						Status: "success", DurationMs: time.Since(stStart).Milliseconds(), Detail: fmt.Sprintf("HTTP %d (%s)", code, detail),
					})
				}
				continue
			}

			// External custom service with baseUrl
			if svcDef, okSvc := svcMap[st.ServiceID]; okSvc && !svcDef.IsOfficial && strings.TrimSpace(svcDef.BaseURL) != "" {
				ep := resolveCapabilityEndpointPath(svcDef, st.Kind, st.CapabilityID)
				if !strings.HasPrefix(ep, "/") {
					ep = "/" + ep
				}
				fullURL := strings.TrimRight(svcDef.BaseURL, "/") + ep
				code, detail, _, err := sendSignedHTTPJSON(ctx, fullURL, svcDef.AuthSecret, map[string]any{
					"appletId": appCopy.ID, "capabilityId": st.CapabilityID, "title": renderedTitle, "content": renderedContent, "priority": effPriority, "config": st.Config, "ingredients": ingCtx,
				})
				if err != nil {
					finalStatus = "failed"
					summary = err.Error()
					traces = append(traces, AppletStepTrace{
						StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
						Status: "failed", DurationMs: time.Since(stStart).Milliseconds(), Detail: err.Error(),
					})
				} else {
					traces = append(traces, AppletStepTrace{
						StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
						Status: "success", DurationMs: time.Since(stStart).Milliseconds(), Detail: fmt.Sprintf("外部服务响应 %d (%s)", code, detail),
					})
				}
				continue
			}

			// Built-in Notify channel center / Email / WebPush / ChatOps dispatch
			var targets []string
			recipient := getConfigString(st.Config, "recipient", "")
			switch st.ServiceID {
			case "svc_action_email", "svc_channel_smtp":
				targets = []string{"smtp"}
			case "svc_action_webpush", "svc_channel_webpush":
				targets = []string{"webpush"}
			case "svc_action_chatops", "svc_channel_im_bots":
				botCh := getConfigString(st.Config, "channelType", "")
				if botCh == "" {
					botCh = getConfigString(st.Config, "botChannel", "wecom")
				}
				targets = []string{botCh}
			default:
				switch rawCh := st.Config["channels"].(type) {
				case []string:
					for _, ch := range rawCh {
						if chs := strings.ToLower(strings.TrimSpace(ch)); chs != "" {
							targets = append(targets, chs)
						}
					}
				case []any:
					for _, item := range rawCh {
						if ch, ok := item.(string); ok {
							if chs := strings.ToLower(strings.TrimSpace(ch)); chs != "" {
								targets = append(targets, chs)
							}
						}
					}
				case string:
					if strings.TrimSpace(rawCh) != "" {
						targets = splitKeywords(rawCh)
					}
				}
			}

			okDisp, _, logs, errMsg := s.executeDispatchForActor(ctx, user, "console", renderedTitle, renderedContent, effPriority, recipient, targets)
			for _, lg := range logs {
				deliveryLogIDs = append(deliveryLogIDs, lg.ID)
			}
			if !okDisp {
				finalStatus = "failed"
				if errMsg == "" {
					errMsg = "未匹配到可用通知渠道"
				}
				summary = errMsg
				traces = append(traces, AppletStepTrace{
					StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
					Status: "failed", DurationMs: time.Since(stStart).Milliseconds(), Detail: errMsg,
				})
			} else {
				traces = append(traces, AppletStepTrace{
					StepID: st.ID, Kind: st.Kind, ServiceID: st.ServiceID, CapabilityID: st.CapabilityID,
					Status: "success", DurationMs: time.Since(stStart).Milliseconds(), Detail: fmt.Sprintf("已投递 %d 条通知记录", len(logs)),
				})
			}
		}
	}

	rec := AppletRunRecord{
		ID:              "run_" + randomHex(4),
		AppletID:        appCopy.ID,
		AppletName:      appCopy.Name,
		UserID:          user.ID,
		TriggerSource:   triggerSource,
		Status:          finalStatus,
		Summary:         summary,
		DeliveryLogIDs:  deliveryLogIDs,
		StepTraces:      traces,
		StartedAt:       startTime.Format(time.RFC3339),
		CompletedAt:     time.Now().UTC().Format(time.RFC3339),
		TotalDurationMs: time.Since(startTime).Milliseconds(),
	}
	s.recordAppletRun(appCopy.ID, rec, true, aiUsed, nextSched)
	return rec, finalStatus == "success" || finalStatus == "filtered"
}

// RunDueCalendarApplets evaluates all enabled calendar/lunar applets in their configured timezone
// and fires any due reminder at most once per minute.
func (s *Server) RunDueCalendarApplets(ctx context.Context, now time.Time) int {
	type dueJob struct {
		applet AppletDefinition
		owner  StoredUser
	}

	s.mu.Lock()
	s.ensureAutomationStateLocked()
	if s.calendarLastMinute == nil {
		s.calendarLastMinute = make(map[string]string)
	}
	svcMap := map[string]StoredService{}
	for _, sv := range s.state.Services {
		svcMap[sv.ID] = sv
	}
	activeIDs := make(map[string]bool, len(s.state.Applets))
	jobs := make([]dueJob, 0)
	for _, app := range s.state.Applets {
		activeIDs[app.ID] = true
		if !app.Enabled || !isCalendarTriggerBinding(app.Trigger) {
			continue
		}
		sched, ok := parseCalendarScheduleFromConfig(app.Trigger.Config)
		if !ok {
			continue
		}
		wall := nowInTimezone(now, sched.Timezone)
		minuteKey := wall.Format("2006-01-02T15:04")
		if s.calendarLastMinute[app.ID] == minuteKey {
			continue
		}
		if len(app.LastRunAt) >= 16 && app.LastRunAt[:16] == now.UTC().Format("2006-01-02T15:04") {
			s.calendarLastMinute[app.ID] = minuteKey
			continue
		}
		occs := computeNextCalendarOccurrences(sched, 1, now.Add(-30*time.Second))
		if len(occs) > 0 && occs[0].ISOTime == minuteKey {
			for _, u := range s.state.Users {
				if u.ID == app.UserID {
					s.calendarLastMinute[app.ID] = minuteKey
					jobs = append(jobs, dueJob{applet: app, owner: u})
					break
				}
			}
		}
	}
	for id := range s.calendarLastMinute {
		if !activeIDs[id] {
			delete(s.calendarLastMinute, id)
		}
	}
	s.pruneEphemeralLocked(now)
	s.mu.Unlock()

	fired := 0
	for _, job := range jobs {
		if ctx.Err() != nil {
			break
		}
		s.executeApplet(ctx, job.owner, job.applet, svcMap, "schedule", "", "", "normal", now)
		fired++
	}
	return fired
}

func (s *Server) recordAppletRun(appletID string, rec AppletRunRecord, countRun bool, aiUsed bool, nextScheduledAt string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
	for i := range s.state.Applets {
		if s.state.Applets[i].ID == appletID {
			s.state.Applets[i].Quota = normalizeAppletQuota(s.state.Applets[i].Quota, now)
			if countRun {
				s.state.Applets[i].Quota.UsedToday++
				s.state.Applets[i].Quota.UsedThisMonth++
				s.state.Applets[i].TotalRuns++
			}
			if aiUsed {
				s.state.Applets[i].Quota.AIUsedThisMonth++
			}
			s.state.Applets[i].LastRunAt = rec.CompletedAt
			s.state.Applets[i].LastRunStatus = rec.Status
			if nextScheduledAt != "" || isCalendarTriggerBinding(s.state.Applets[i].Trigger) {
				s.state.Applets[i].NextScheduledAt = nextScheduledAt
			}
			break
		}
	}
	s.state.AppletRuns = append([]AppletRunRecord{rec}, s.state.AppletRuns...)
	if len(s.state.AppletRuns) > 200 {
		s.state.AppletRuns = s.state.AppletRuns[:200]
	}
	_ = s.saveStateLocked()
}
