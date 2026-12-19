package api

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
)

var validRoutingSources = map[string]bool{
	"api":          true,
	"mcp":          true,
	"sendkey":      true,
	"webhook":      true,
	"smtp_inbound": true,
	"console":      true,
	"test":         true,
}

var validRoutingPriorities = map[string]bool{
	"low":    true,
	"normal": true,
	"high":   true,
	"urgent": true,
}

func sanitizeRoutingRules(rules []NotificationRoutingRule) []NotificationRoutingRule {
	out := make([]NotificationRoutingRule, 0, len(rules))
	for _, r := range rules {
		id := strings.TrimSpace(r.ID)
		if id == "" {
			id = "rule_" + randomHex(4)
		}
		name := strings.TrimSpace(r.Name)
		if name == "" {
			name = "Untitled Rule"
		}
		sources := make([]string, 0, len(r.MatchSources))
		for _, src := range r.MatchSources {
			s := strings.ToLower(strings.TrimSpace(src))
			if validRoutingSources[s] {
				sources = append(sources, s)
			}
		}
		keywords := make([]string, 0, len(r.Keywords))
		for _, kw := range r.Keywords {
			k := strings.TrimSpace(kw)
			if k != "" {
				keywords = append(keywords, k)
			}
		}
		priorities := make([]string, 0, len(r.Priorities))
		for _, pr := range r.Priorities {
			p := strings.ToLower(strings.TrimSpace(pr))
			if validRoutingPriorities[p] {
				priorities = append(priorities, p)
			}
		}
		targets := make([]string, 0, len(r.TargetChannelIDs))
		seenTarget := make(map[string]bool)
		for _, t := range r.TargetChannelIDs {
			tid := strings.TrimSpace(t)
			if tid != "" && !seenTarget[tid] {
				seenTarget[tid] = true
				targets = append(targets, tid)
			}
		}
		out = append(out, NotificationRoutingRule{
			ID:               id,
			Name:             name,
			Enabled:          r.Enabled,
			MatchSources:     sources,
			Keywords:         keywords,
			SourceTag:        strings.TrimSpace(r.SourceTag),
			Priorities:       priorities,
			TargetChannelIDs: targets,
			StopOnMatch:      r.StopOnMatch,
		})
	}
	return out
}

func evaluateRoutingRules(
	rules []NotificationRoutingRule,
	source, title, content, priority, sourceTag string,
	enabledChannelIDs []string,
) (targetIDs []string, matchedNames []string, usedFallback bool) {
	enabledSet := make(map[string]bool, len(enabledChannelIDs))
	for _, id := range enabledChannelIDs {
		enabledSet[id] = true
	}

	normSource := strings.ToLower(strings.TrimSpace(source))
	normPriority := strings.ToLower(strings.TrimSpace(priority))
	if normPriority == "" {
		normPriority = "normal"
	}
	haystack := strings.ToLower(strings.Join([]string{title, content, sourceTag}, " "))
	tagHaystack := strings.ToLower(strings.Join([]string{sourceTag, title, content}, " "))

	selected := make([]string, 0)
	selectedSet := make(map[string]bool)
	matchedNames = make([]string, 0)

	for _, rule := range rules {
		if !rule.Enabled || len(rule.TargetChannelIDs) == 0 {
			continue
		}
		if len(rule.MatchSources) > 0 {
			found := false
			for _, s := range rule.MatchSources {
				if strings.EqualFold(s, normSource) {
					found = true
					break
				}
			}
			if !found {
				continue
			}
		}
		if len(rule.Priorities) > 0 {
			found := false
			for _, p := range rule.Priorities {
				if strings.EqualFold(p, normPriority) {
					found = true
					break
				}
			}
			if !found {
				continue
			}
		}
		if strings.TrimSpace(rule.SourceTag) != "" {
			if !strings.Contains(tagHaystack, strings.ToLower(strings.TrimSpace(rule.SourceTag))) {
				continue
			}
		}
		if len(rule.Keywords) > 0 {
			kwMatched := false
			for _, kw := range rule.Keywords {
				k := strings.ToLower(strings.TrimSpace(kw))
				if k != "" && strings.Contains(haystack, k) {
					kwMatched = true
					break
				}
			}
			if !kwMatched {
				continue
			}
		}

		matchedAnyTarget := false
		for _, tid := range rule.TargetChannelIDs {
			if enabledSet[tid] {
				matchedAnyTarget = true
				if !selectedSet[tid] {
					selectedSet[tid] = true
					selected = append(selected, tid)
				}
			}
		}
		if matchedAnyTarget {
			matchedNames = append(matchedNames, rule.Name)
			if rule.StopOnMatch {
				break
			}
		}
	}

	if len(selected) == 0 {
		fallback := make([]string, len(enabledChannelIDs))
		copy(fallback, enabledChannelIDs)
		return fallback, []string{}, true
	}
	return selected, matchedNames, false
}

func verifyWebhookSecret(expectedSecret, headerSecret, signatureHeader string, rawBody []byte) bool {
	expected := strings.TrimSpace(expectedSecret)
	if expected == "" {
		return true
	}
	if strings.TrimSpace(headerSecret) != "" {
		if subtle.ConstantTimeCompare([]byte(strings.TrimSpace(headerSecret)), []byte(expected)) == 1 {
			return true
		}
	}
	sig := strings.TrimSpace(signatureHeader)
	if sig != "" {
		sig = strings.TrimPrefix(sig, "sha256=")
		mac := hmac.New(sha256.New, []byte(expected))
		_, _ = mac.Write(rawBody)
		computed := hex.EncodeToString(mac.Sum(nil))
		if subtle.ConstantTimeCompare([]byte(strings.ToLower(sig)), []byte(computed)) == 1 {
			return true
		}
	}
	return false
}

func strFromMap(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			switch s := v.(type) {
			case string:
				if strings.TrimSpace(s) != "" {
					return strings.TrimSpace(s)
				}
			case fmt.Stringer:
				if strings.TrimSpace(s.String()) != "" {
					return strings.TrimSpace(s.String())
				}
			}
		}
	}
	return ""
}

func mapFromMap(m map[string]any, key string) map[string]any {
	if v, ok := m[key]; ok {
		if sub, ok := v.(map[string]any); ok {
			return sub
		}
	}
	return nil
}

func sliceFromMap(m map[string]any, key string) []any {
	if v, ok := m[key]; ok {
		if arr, ok := v.([]any); ok {
			return arr
		}
	}
	return nil
}

func normalizePriorityValue(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "urgent", "critical", "fatal", "p0", "emergency":
		return "urgent"
	case "high", "error", "firing", "alerting", "warn", "warning", "p1":
		return "high"
	case "low", "info", "debug", "resolved", "ok", "p3":
		return "low"
	default:
		return "normal"
	}
}

func normalizeWebhookPayload(raw map[string]any) (title, content, priority, sourceTag, detectedFormat string) {
	if raw == nil {
		return "Webhook Notification", "Empty webhook payload received.", "normal", "webhook", "generic"
	}

	// 1. Alertmanager / Grafana Alerts array
	if alerts := sliceFromMap(raw, "alerts"); len(alerts) > 0 {
		isGrafana := strFromMap(raw, "orgId", "ruleName", "state") != "" || strings.Contains(strings.ToLower(strFromMap(raw, "externalURL")), "grafana")
		detectedFormat = "alertmanager"
		sourceTag = "alertmanager"
		if isGrafana {
			detectedFormat = "grafana"
			sourceTag = "grafana"
		}
		status := strings.ToUpper(strFromMap(raw, "status", "state"))
		if status == "" {
			status = "FIRING"
		}
		commonLabels := mapFromMap(raw, "commonLabels")
		commonAnnotations := mapFromMap(raw, "commonAnnotations")
		alertName := strFromMap(raw, "title", "ruleName")
		if alertName == "" && commonLabels != nil {
			alertName = strFromMap(commonLabels, "alertname")
		}
		if alertName == "" {
			alertName = fmt.Sprintf("%d Alert(s)", len(alerts))
		}
		title = fmt.Sprintf("[%s] %s", status, alertName)

		lines := make([]string, 0, len(alerts)+2)
		if msg := strFromMap(raw, "message"); msg != "" {
			lines = append(lines, msg)
		} else if commonAnnotations != nil {
			if desc := strFromMap(commonAnnotations, "description", "summary"); desc != "" {
				lines = append(lines, desc)
			}
		}
		for i, item := range alerts {
			if i >= 5 {
				lines = append(lines, fmt.Sprintf("... and %d more alert(s)", len(alerts)-5))
				break
			}
			am, ok := item.(map[string]any)
			if !ok {
				continue
			}
			ann := mapFromMap(am, "annotations")
			lbl := mapFromMap(am, "labels")
			name := ""
			if lbl != nil {
				name = strFromMap(lbl, "alertname", "instance")
			}
			desc := ""
			if ann != nil {
				desc = strFromMap(ann, "summary", "description")
			}
			if name != "" && desc != "" {
				lines = append(lines, fmt.Sprintf("• %s: %s", name, desc))
			} else if desc != "" {
				lines = append(lines, "• "+desc)
			} else if name != "" {
				lines = append(lines, "• "+name)
			}
		}
		content = strings.Join(lines, "\n")
		if strings.TrimSpace(content) == "" {
			content = title
		}
		sev := ""
		if commonLabels != nil {
			sev = strFromMap(commonLabels, "severity")
		}
		if sev == "" {
			if strings.EqualFold(status, "RESOLVED") || strings.EqualFold(status, "OK") {
				priority = "low"
			} else {
				priority = "high"
			}
		} else {
			priority = normalizePriorityValue(sev)
		}
		return title, content, priority, sourceTag, detectedFormat
	}

	// 2. Uptime Kuma
	if hb := mapFromMap(raw, "heartbeat"); hb != nil {
		mon := mapFromMap(raw, "monitor")
		monName := "Monitor"
		monURL := ""
		if mon != nil {
			if n := strFromMap(mon, "name"); n != "" {
				monName = n
			}
			monURL = strFromMap(mon, "url")
		}
		statusVal := -1
		if sv, ok := hb["status"].(float64); ok {
			statusVal = int(sv)
		}
		stateLabel := "ALERT"
		priority = "high"
		if statusVal == 1 {
			stateLabel = "UP"
			priority = "low"
		} else if statusVal == 0 {
			stateLabel = "DOWN"
			priority = "urgent"
		}
		title = fmt.Sprintf("[Uptime Kuma · %s] %s", stateLabel, monName)
		msg := strFromMap(raw, "msg")
		if msg == "" {
			msg = strFromMap(hb, "msg")
		}
		parts := make([]string, 0, 3)
		if msg != "" {
			parts = append(parts, msg)
		}
		if monURL != "" {
			parts = append(parts, "URL: "+monURL)
		}
		if len(parts) == 0 {
			parts = append(parts, title)
		}
		return title, strings.Join(parts, "\n"), priority, "uptime-kuma", "uptime_kuma"
	}

	// 3. GitHub Webhook
	if repo := mapFromMap(raw, "repository"); repo != nil {
		repoName := strFromMap(repo, "full_name", "name")
		if repoName == "" {
			repoName = "repository"
		}
		action := strFromMap(raw, "action")
		if wf := mapFromMap(raw, "workflow_run"); wf != nil {
			wfName := strFromMap(wf, "name")
			concl := strFromMap(wf, "conclusion", "status")
			title = fmt.Sprintf("[GitHub · %s] Workflow %s (%s)", repoName, wfName, concl)
			content = fmt.Sprintf("Branch: %s\nURL: %s", strFromMap(wf, "head_branch"), strFromMap(wf, "html_url"))
			if strings.EqualFold(concl, "failure") {
				priority = "high"
			} else {
				priority = "normal"
			}
			return title, content, priority, "github", "github"
		}
		if pr := mapFromMap(raw, "pull_request"); pr != nil {
			title = fmt.Sprintf("[GitHub · %s] PR %s: %s", repoName, action, strFromMap(pr, "title"))
			content = strFromMap(pr, "body", "html_url")
			if content == "" {
				content = title
			}
			return title, content, "normal", "github", "github"
		}
		if issue := mapFromMap(raw, "issue"); issue != nil {
			title = fmt.Sprintf("[GitHub · %s] Issue %s: %s", repoName, action, strFromMap(issue, "title"))
			content = strFromMap(issue, "body", "html_url")
			if content == "" {
				content = title
			}
			return title, content, "normal", "github", "github"
		}
		if commits := sliceFromMap(raw, "commits"); len(commits) > 0 {
			ref := strFromMap(raw, "ref")
			title = fmt.Sprintf("[GitHub · %s] %d commit(s) pushed to %s", repoName, len(commits), ref)
			lines := make([]string, 0, len(commits))
			for i, c := range commits {
				if i >= 5 {
					break
				}
				if cm, ok := c.(map[string]any); ok {
					if m := strFromMap(cm, "message"); m != "" {
						lines = append(lines, "• "+m)
					}
				}
			}
			content = strings.Join(lines, "\n")
			if content == "" {
				content = title
			}
			return title, content, "normal", "github", "github"
		}
	}

	// 4. Generic JSON payload
	title = strFromMap(raw, "title", "subject", "event", "name", "summary", "ruleName")
	if title == "" {
		title = "Webhook Notification"
	}
	content = strFromMap(raw, "content", "body", "message", "msg", "desp", "text", "description", "detail")
	if content == "" {
		if encoded, err := json.MarshalIndent(raw, "", "  "); err == nil {
			content = string(encoded)
		} else {
			content = title
		}
	}
	priority = normalizePriorityValue(strFromMap(raw, "priority", "level", "severity"))
	sourceTag = strFromMap(raw, "sourceTag", "source", "service", "app", "tag")
	if sourceTag == "" {
		sourceTag = "webhook"
	}
	return title, content, priority, sourceTag, "generic"
}
