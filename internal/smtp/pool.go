package smtp

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net/smtp"
	"sort"
	"strings"
	"sync"
	"time"
)

type Strategy string

const (
	StrategyFailover           Strategy = "failover"
	StrategyWeightedRoundRobin Strategy = "weighted_round_robin"
	StrategyLeastUsed          Strategy = "least_used"
)

type Relay struct {
	ID                  string
	Name                string
	Provider            string // brevo (300/day), mailersend (3000/mo), resend (100/day, 3000/mo), custom
	Host                string
	Port                int
	Username            string
	Password            string
	FromAddress         string
	FromName            string
	TLSMode             string // starttls | smtps | none
	Priority            int
	Weight              int
	DailyLimit          int
	MonthlyLimit        int
	UsedToday           int
	UsedThisMonth       int
	DailyResetHourUTC   int // 0-23 (e.g., Resend = 0 => 00:00 UTC / 08:00 Asia/Shanghai)
	DailyResetMinuteUTC int // 0-59
	MonthlyResetDay     int // 1-28 UTC
	LastDailyResetAt    time.Time
	LastMonthlyResetAt  time.Time
	MaxRetries          int
	RetryBackoffMs      int
	Enabled             bool
}

func mostRecentDailyResetUTC(now time.Time, hour, minute int) time.Time {
	u := now.UTC()
	if hour < 0 || hour > 23 {
		hour = 0
	}
	if minute < 0 || minute > 59 {
		minute = 0
	}
	anchor := time.Date(u.Year(), u.Month(), u.Day(), hour, minute, 0, 0, time.UTC)
	if !anchor.After(u) {
		return anchor
	}
	return anchor.AddDate(0, 0, -1)
}

func mostRecentMonthlyResetUTC(now time.Time, day, hour, minute int) time.Time {
	u := now.UTC()
	if day < 1 || day > 28 {
		day = 1
	}
	if hour < 0 || hour > 23 {
		hour = 0
	}
	if minute < 0 || minute > 59 {
		minute = 0
	}
	anchor := time.Date(u.Year(), u.Month(), day, hour, minute, 0, 0, time.UTC)
	if !anchor.After(u) {
		return anchor
	}
	prev := time.Date(u.Year(), u.Month(), 1, hour, minute, 0, 0, time.UTC).AddDate(0, -1, 0)
	return time.Date(prev.Year(), prev.Month(), day, hour, minute, 0, 0, time.UTC)
}

// ApplyScheduledResets automatically resets daily and monthly usage counters when UTC boundaries are crossed.
func (p *Pool) ApplyScheduledResets(now time.Time) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.applyScheduledResetsLocked(now)
}

func (p *Pool) applyScheduledResetsLocked(now time.Time) {
	for _, r := range p.relays {
		recentDaily := mostRecentDailyResetUTC(now, r.DailyResetHourUTC, r.DailyResetMinuteUTC)
		if r.LastDailyResetAt.IsZero() {
			r.LastDailyResetAt = recentDaily
		} else if r.LastDailyResetAt.Before(recentDaily) {
			r.UsedToday = 0
			r.LastDailyResetAt = recentDaily
		}

		recentMonthly := mostRecentMonthlyResetUTC(now, r.MonthlyResetDay, r.DailyResetHourUTC, r.DailyResetMinuteUTC)
		if r.LastMonthlyResetAt.IsZero() {
			r.LastMonthlyResetAt = recentMonthly
		} else if r.LastMonthlyResetAt.Before(recentMonthly) {
			r.UsedThisMonth = 0
			r.LastMonthlyResetAt = recentMonthly
		}
	}
}

type Attempt struct {
	Attempt   int    `json:"attempt"`
	Target    string `json:"target"`
	Status    string `json:"status"`
	LatencyMs int64  `json:"latencyMs"`
	Detail    string `json:"detail"`
}

type Pool struct {
	mu       sync.Mutex
	strategy Strategy
	relays   []*Relay
	cursor   int
}

func NewPool(strategy Strategy, relays []*Relay) *Pool {
	return &Pool{strategy: strategy, relays: relays}
}

func (p *Pool) orderedCandidatesLocked() []*Relay {
	enabled := make([]*Relay, 0, len(p.relays))
	for _, r := range p.relays {
		if r.Enabled {
			enabled = append(enabled, r)
		}
	}
	switch p.strategy {
	case StrategyLeastUsed:
		sort.SliceStable(enabled, func(i, j int) bool {
			return utilization(enabled[i]) < utilization(enabled[j])
		})
		return enabled
	case StrategyWeightedRoundRobin:
		sort.SliceStable(enabled, func(i, j int) bool { return enabled[i].Priority < enabled[j].Priority })
		if len(enabled) == 0 {
			return enabled
		}
		ring := make([]*Relay, 0)
		for _, r := range enabled {
			w := r.Weight
			if w < 1 {
				w = 1
			}
			for k := 0; k < w; k++ {
				ring = append(ring, r)
			}
		}
		start := p.cursor % len(ring)
		seen := make(map[string]bool)
		out := make([]*Relay, 0, len(enabled))
		for i := 0; i < len(ring); i++ {
			cand := ring[(start+i)%len(ring)]
			if !seen[cand.ID] {
				seen[cand.ID] = true
				out = append(out, cand)
			}
		}
		return out
	default: // Failover by priority
		sort.SliceStable(enabled, func(i, j int) bool { return enabled[i].Priority < enabled[j].Priority })
		return enabled
	}
}

func utilization(r *Relay) float64 {
	var d, m float64
	if r.DailyLimit > 0 {
		d = float64(r.UsedToday) / float64(r.DailyLimit)
	}
	if r.MonthlyLimit > 0 {
		m = float64(r.UsedThisMonth) / float64(r.MonthlyLimit)
	}
	if d > m {
		return d
	}
	return m
}

func (p *Pool) Send(ctx context.Context, to, subject, body string) (string, []Attempt, error) {
	p.mu.Lock()
	p.applyScheduledResetsLocked(time.Now().UTC())
	candidates := p.orderedCandidatesLocked()
	p.cursor++
	p.mu.Unlock()

	if len(candidates) == 0 {
		return "", nil, errors.New("no enabled SMTP relays available")
	}

	var attempts []Attempt
	attemptNo := 0

	for _, relay := range candidates {
		p.mu.Lock()
		overDaily := relay.DailyLimit > 0 && relay.UsedToday >= relay.DailyLimit
		overMonthly := relay.MonthlyLimit > 0 && relay.UsedThisMonth >= relay.MonthlyLimit
		p.mu.Unlock()

		if overDaily || overMonthly {
			attemptNo++
			attempts = append(attempts, Attempt{
				Attempt: attemptNo,
				Target:  fmt.Sprintf("%s (%s:%d)", relay.Name, relay.Host, relay.Port),
				Status:  "skipped_quota",
				Detail:  "quota reached — failing over to next relay",
			})
			continue
		}

		maxTries := relay.MaxRetries + 1
		if maxTries < 1 {
			maxTries = 1
		}

		for try := 1; try <= maxTries; try++ {
			attemptNo++
			start := time.Now()
			err := sendSingleSMTP(ctx, relay, to, subject, body)
			elapsed := time.Since(start).Milliseconds()

			if err == nil {
				p.mu.Lock()
				relay.UsedToday++
				relay.UsedThisMonth++
				p.mu.Unlock()
				attempts = append(attempts, Attempt{
					Attempt:   attemptNo,
					Target:    fmt.Sprintf("%s (%s:%d)", relay.Name, relay.Host, relay.Port),
					Status:    "success",
					LatencyMs: elapsed,
					Detail:    "250 OK",
				})
				return relay.Name, attempts, nil
			}

			status := "failed"
			if try < maxTries {
				status = "retrying"
			}
			attempts = append(attempts, Attempt{
				Attempt:   attemptNo,
				Target:    fmt.Sprintf("%s (%s:%d)", relay.Name, relay.Host, relay.Port),
				Status:    status,
				LatencyMs: elapsed,
				Detail:    err.Error(),
			})
			if try < maxTries {
				backoff := time.Duration(relay.RetryBackoffMs*try) * time.Millisecond
				select {
				case <-ctx.Done():
					return "", attempts, ctx.Err()
				case <-time.After(backoff):
				}
			}
		}
	}

	return "", attempts, errors.New("all SMTP relays failed or exhausted quota")
}

func sendSingleSMTP(ctx context.Context, r *Relay, to, subject, body string) error {
	addr := fmt.Sprintf("%s:%d", r.Host, r.Port)
	fromHeader := r.FromAddress
	cleanName := strings.TrimSpace(strings.NewReplacer("\r", "", "\n", "", "\"", "").Replace(r.FromName))
	if cleanName != "" {
		fromHeader = fmt.Sprintf("\"%s\" <%s>", cleanName, r.FromAddress)
	}
	msg := []byte(fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n",
		fromHeader, to, subject, body))

	var auth smtp.Auth
	if r.Username != "" {
		auth = smtp.PlainAuth("", r.Username, r.Password, r.Host)
	}

	if r.TLSMode == "smtps" {
		conn, err := tls.Dial("tcp", addr, &tls.Config{ServerName: r.Host, MinVersion: tls.VersionTLS12})
		if err != nil {
			return err
		}
		client, err := smtp.NewClient(conn, r.Host)
		if err != nil {
			return err
		}
		defer client.Close()
		if auth != nil {
			if err := client.Auth(auth); err != nil {
				return err
			}
		}
		if err := client.Mail(r.FromAddress); err != nil {
			return err
		}
		if err := client.Rcpt(to); err != nil {
			return err
		}
		w, err := client.Data()
		if err != nil {
			return err
		}
		if _, err := w.Write(msg); err != nil {
			return err
		}
		return w.Close()
	}

	_ = ctx
	return smtp.SendMail(addr, auth, r.FromAddress, []string{to}, msg)
}
