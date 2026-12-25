package api

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Standard Chinese Lunar Calendar compressed lookup table (1900-2100).
// Matches src/lib/lunarCalendar.ts bit-for-bit.
var lunarInfoTable = []uint32{
	0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
	0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
	0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
	0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
	0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
	0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
	0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
	0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
	0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
	0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0,
	0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
	0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
	0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
	0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
	0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
	0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
	0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
	0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
	0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
	0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
	0x0d520,
}

var (
	heavenlyStems   = []string{"甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"}
	earthlyBranches = []string{"子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"}
	zodiacAnimals   = []string{"鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"}
	lunarMonthNames = []string{"正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"}
	lunarDayNames   = []string{
		"初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
		"十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
		"廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
	}
	lunarFestivals = map[string]string{
		"1-1":   "春节",
		"1-15":  "元宵节",
		"2-2":   "龙抬头",
		"5-5":   "端午节",
		"7-7":   "七夕节",
		"7-15":  "中元节",
		"8-15":  "中秋节",
		"9-9":   "重阳节",
		"12-8":  "腊八节",
		"12-23": "北方小年",
	}
	solarFestivals = map[string]string{
		"1-1":  "元旦",
		"5-1":  "劳动节",
		"10-1": "国庆节",
	}
	lunarBaseUTC = time.Date(1900, 1, 31, 0, 0, 0, 0, time.UTC)
)

type CalendarScheduleConfig struct {
	CalendarSystem     string `json:"calendarSystem"`
	Recurrence         string `json:"recurrence"`
	TimeOfDay          string `json:"timeOfDay"`
	Timezone           string `json:"timezone"`
	OnceDate           string `json:"onceDate,omitempty"`
	IntervalDays       int    `json:"intervalDays,omitempty"`
	Weekdays           []int  `json:"weekdays,omitempty"`
	DayOfMonth         int    `json:"dayOfMonth,omitempty"`
	Month              int    `json:"month,omitempty"`
	LunarYear          int    `json:"lunarYear,omitempty"`
	IsLeapMonth        bool   `json:"isLeapMonth,omitempty"`
	QuarterMonthOffset int    `json:"quarterMonthOffset,omitempty"`
	AdvanceDays        int    `json:"advanceDays,omitempty"`
	ReminderTitle      string `json:"reminderTitle,omitempty"`
	ReminderContent    string `json:"reminderContent,omitempty"`
}

type LunarDateInfo struct {
	LunarYear   int
	LunarMonth  int
	LunarDay    int
	IsLeapMonth bool
	GanZhiYear  string
	ZodiacZh    string
	MonthNameZh string
	DayNameZh   string
	ShortZh     string
	FullZh      string
	FestivalZh  string
}

type CalendarOccurrence struct {
	SolarDate string
	ISOTime   string
	Lunar     LunarDateInfo
}

func isCalendarTriggerBinding(trig AppletTriggerBinding) bool {
	return trig.ServiceID == "svc_calendar_lunar" ||
		trig.CapabilityID == "calendar_schedule" ||
		trig.CapabilityID == "calendar_reminder_trigger"
}

func parseCalendarScheduleFromConfig(cfg map[string]any) (CalendarScheduleConfig, bool) {
	if cfg == nil {
		return CalendarScheduleConfig{}, false
	}
	raw, ok := cfg["schedule"]
	if !ok || raw == nil {
		return CalendarScheduleConfig{}, false
	}
	if _, isStr := raw.(string); isStr {
		return CalendarScheduleConfig{}, false
	}
	b, err := json.Marshal(raw)
	if err != nil {
		return CalendarScheduleConfig{}, false
	}
	var sched CalendarScheduleConfig
	if err := json.Unmarshal(b, &sched); err != nil {
		return CalendarScheduleConfig{}, false
	}
	if sched.CalendarSystem != "lunar" {
		sched.CalendarSystem = "solar"
	}
	if sched.Recurrence == "" {
		sched.Recurrence = "monthly"
	}
	if sched.TimeOfDay == "" {
		sched.TimeOfDay = "09:00"
	}
	if strings.TrimSpace(sched.Timezone) == "" {
		sched.Timezone = "Asia/Shanghai"
	}
	return sched, true
}

func nowInTimezone(now time.Time, tzName string) time.Time {
	tz := strings.TrimSpace(tzName)
	if tz == "" {
		tz = "Asia/Shanghai"
	}
	if loc, err := time.LoadLocation(tz); err == nil {
		return now.In(loc)
	}
	if tz == "Asia/Shanghai" || tz == "Asia/Hong_Kong" {
		return now.In(time.FixedZone("CST", 8*3600))
	}
	if tz == "Asia/Tokyo" {
		return now.In(time.FixedZone("JST", 9*3600))
	}
	return now.UTC()
}

func getLunarLeapMonth(year int) int {
	idx := year - 1900
	if idx < 0 || idx >= len(lunarInfoTable) {
		return 0
	}
	return int(lunarInfoTable[idx] & 0xf)
}

func getLunarLeapDays(year int) int {
	if getLunarLeapMonth(year) == 0 {
		return 0
	}
	if (lunarInfoTable[year-1900] & 0x10000) != 0 {
		return 30
	}
	return 29
}

func getLunarMonthDays(year, month int) int {
	idx := year - 1900
	if idx < 0 || idx >= len(lunarInfoTable) || month < 1 || month > 12 {
		return 29
	}
	if (lunarInfoTable[idx] & (uint32(0x10000) >> uint(month))) != 0 {
		return 30
	}
	return 29
}

func getLunarYearDays(year int) int {
	idx := year - 1900
	if idx < 0 || idx >= len(lunarInfoTable) {
		return 354
	}
	sum := 348
	for bit := uint32(0x8000); bit > 0x8; bit >>= 1 {
		if (lunarInfoTable[idx] & bit) != 0 {
			sum++
		}
	}
	return sum + getLunarLeapDays(year)
}

func getSolarMonthDays(year, month int) int {
	return time.Date(year, time.Month(month)+1, 0, 0, 0, 0, 0, time.UTC).Day()
}

func solarToLunar(year, month, day int) LunarDateInfo {
	target := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	offset := int(target.Sub(lunarBaseUTC).Hours() / 24)
	if offset < 0 {
		offset = 0
	}
	lunarYear := 1900
	for lunarYear < 2100 {
		yd := getLunarYearDays(lunarYear)
		if offset < yd {
			break
		}
		offset -= yd
		lunarYear++
	}

	type mEntry struct {
		month  int
		isLeap bool
		days   int
	}
	leapMonth := getLunarLeapMonth(lunarYear)
	months := make([]mEntry, 0, 13)
	for m := 1; m <= 12; m++ {
		months = append(months, mEntry{month: m, isLeap: false, days: getLunarMonthDays(lunarYear, m)})
		if leapMonth == m {
			months = append(months, mEntry{month: m, isLeap: true, days: getLunarLeapDays(lunarYear)})
		}
	}
	lunarMonth := 1
	isLeap := false
	for _, entry := range months {
		if offset < entry.days {
			lunarMonth = entry.month
			isLeap = entry.isLeap
			break
		}
		offset -= entry.days
	}
	lunarDay := offset + 1

	gzIdx := ((lunarYear-4)%60 + 60) % 60
	ganZhi := heavenlyStems[gzIdx%10] + earthlyBranches[gzIdx%12]
	zodiac := zodiacAnimals[((lunarYear-4)%12+12)%12]
	mName := lunarMonthNames[lunarMonth-1]
	if isLeap {
		mName = "闰" + mName
	}
	dName := fmt.Sprintf("%d日", lunarDay)
	if lunarDay >= 1 && lunarDay <= len(lunarDayNames) {
		dName = lunarDayNames[lunarDay-1]
	}
	shortZh := mName + dName
	fest := ""
	if !isLeap {
		fest = lunarFestivals[fmt.Sprintf("%d-%d", lunarMonth, lunarDay)]
		if fest == "" && lunarMonth == 12 && lunarDay == getLunarMonthDays(lunarYear, 12) {
			fest = "除夕"
		}
	}
	if fest == "" {
		fest = solarFestivals[fmt.Sprintf("%d-%d", month, day)]
	}
	return LunarDateInfo{
		LunarYear:   lunarYear,
		LunarMonth:  lunarMonth,
		LunarDay:    lunarDay,
		IsLeapMonth: isLeap,
		GanZhiYear:  ganZhi,
		ZodiacZh:    zodiac,
		MonthNameZh: mName,
		DayNameZh:   dName,
		ShortZh:     shortZh,
		FullZh:      fmt.Sprintf("%s年(%s)%s", ganZhi, zodiac, shortZh),
		FestivalZh:  fest,
	}
}

func lunarToSolar(lunarYear, lunarMonth, lunarDay int, isLeapMonth bool) (int, int, int, bool) {
	if lunarYear < 1900 || lunarYear > 2099 || lunarMonth < 1 || lunarMonth > 12 || lunarDay < 1 {
		return 0, 0, 0, false
	}
	leapMonth := getLunarLeapMonth(lunarYear)
	effLeap := isLeapMonth && leapMonth == lunarMonth
	maxDay := getLunarMonthDays(lunarYear, lunarMonth)
	if effLeap {
		maxDay = getLunarLeapDays(lunarYear)
	}
	clampedDay := lunarDay
	if clampedDay > maxDay {
		clampedDay = maxDay
	}

	offsetDays := 0
	for y := 1900; y < lunarYear; y++ {
		offsetDays += getLunarYearDays(y)
	}
	for m := 1; m < lunarMonth; m++ {
		offsetDays += getLunarMonthDays(lunarYear, m)
		if leapMonth == m {
			offsetDays += getLunarLeapDays(lunarYear)
		}
	}
	if effLeap {
		offsetDays += getLunarMonthDays(lunarYear, lunarMonth)
	}
	offsetDays += clampedDay - 1
	dt := lunarBaseUTC.AddDate(0, 0, offsetDays)
	return dt.Year(), int(dt.Month()), dt.Day(), true
}

func normalizeScheduleTime(raw string) (int, int, string) {
	parts := strings.Split(strings.TrimSpace(raw), ":")
	if len(parts) != 2 {
		return 9, 0, "09:00"
	}
	h, err1 := strconv.Atoi(parts[0])
	m, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil {
		return 9, 0, "09:00"
	}
	if h < 0 {
		h = 0
	} else if h > 23 {
		h = 23
	}
	if m < 0 {
		m = 0
	} else if m > 59 {
		m = 59
	}
	return h, m, fmt.Sprintf("%02d:%02d", h, m)
}

func parseSolarYMDGo(raw string) (int, int, int, bool) {
	parts := strings.Split(strings.TrimSpace(raw), "-")
	if len(parts) != 3 {
		return 0, 0, 0, false
	}
	y, e1 := strconv.Atoi(parts[0])
	m, e2 := strconv.Atoi(parts[1])
	d, e3 := strconv.Atoi(parts[2])
	if e1 != nil || e2 != nil || e3 != nil || m < 1 || m > 12 || d < 1 || d > 31 {
		return 0, 0, 0, false
	}
	return y, m, d, true
}

func computeNextCalendarOccurrences(cfg CalendarScheduleConfig, count int, now time.Time) []CalendarOccurrence {
	if count < 1 {
		count = 1
	} else if count > 20 {
		count = 20
	}
	hour, minute, timeText := normalizeScheduleTime(cfg.TimeOfDay)
	adv := cfg.AdvanceDays
	if adv < 0 {
		adv = 0
	} else if adv > 30 {
		adv = 30
	}

	wall := nowInTimezone(now, cfg.Timezone)
	nowUTC := time.Date(wall.Year(), wall.Month(), wall.Day(), wall.Hour(), wall.Minute(), 0, 0, time.UTC)

	results := make([]CalendarOccurrence, 0, count)
	seen := map[string]bool{}

	pushIfFuture := func(y, m, d int) {
		trig := time.Date(y, time.Month(m), d, 0, 0, 0, 0, time.UTC).AddDate(0, 0, -adv)
		cand := time.Date(trig.Year(), trig.Month(), trig.Day(), hour, minute, 0, 0, time.UTC)
		if !cand.Before(nowUTC) {
			solarStr := trig.Format("2006-01-02")
			isoStr := solarStr + "T" + timeText
			if !seen[isoStr] {
				seen[isoStr] = true
				results = append(results, CalendarOccurrence{
					SolarDate: solarStr,
					ISOTime:   isoStr,
					Lunar:     solarToLunar(trig.Year(), int(trig.Month()), trig.Day()),
				})
			}
		}
	}

	curY, curM, curD := wall.Year(), int(wall.Month()), wall.Day()
	curLunar := solarToLunar(curY, curM, curD)

	switch cfg.Recurrence {
	case "once":
		if cfg.CalendarSystem == "lunar" {
			ly := cfg.LunarYear
			if ly == 0 {
				ly = curLunar.LunarYear
			}
			lm := cfg.Month
			if lm < 1 || lm > 12 {
				lm = curLunar.LunarMonth
			}
			ld := cfg.DayOfMonth
			if ld < 1 || ld > 30 {
				ld = curLunar.LunarDay
			}
			if sy, sm, sd, ok := lunarToSolar(ly, lm, ld, cfg.IsLeapMonth); ok {
				pushIfFuture(sy, sm, sd)
			}
		} else if sy, sm, sd, ok := parseSolarYMDGo(cfg.OnceDate); ok {
			pushIfFuture(sy, sm, sd)
		} else {
			pushIfFuture(curY, curM, curD)
		}

	case "daily":
		step := cfg.IntervalDays
		if step < 1 {
			step = 1
		} else if step > 365 {
			step = 365
		}
		cursor := time.Date(curY, time.Month(curM), curD, 0, 0, 0, 0, time.UTC)
		for i := 0; i < 400 && len(results) < count; i++ {
			pushIfFuture(cursor.Year(), int(cursor.Month()), cursor.Day())
			cursor = cursor.AddDate(0, 0, step)
		}

	case "weekly":
		allowed := map[int]bool{}
		if len(cfg.Weekdays) == 0 {
			allowed[1] = true
		} else {
			for _, wd := range cfg.Weekdays {
				allowed[((wd%7)+7)%7] = true
			}
		}
		cursor := time.Date(curY, time.Month(curM), curD, 0, 0, 0, 0, time.UTC)
		for i := 0; i < 400 && len(results) < count; i++ {
			if allowed[int(cursor.Weekday())] {
				pushIfFuture(cursor.Year(), int(cursor.Month()), cursor.Day())
			}
			cursor = cursor.AddDate(0, 0, 1)
		}

	case "monthly":
		maxD := 31
		if cfg.CalendarSystem == "lunar" {
			maxD = 30
		}
		td := cfg.DayOfMonth
		if td < 1 {
			td = 1
		} else if td > maxD {
			td = maxD
		}
		if cfg.CalendarSystem == "lunar" {
			ly, lm := curLunar.LunarYear, curLunar.LunarMonth
			for i := 0; i < 48 && len(results) < count; i++ {
				if sy, sm, sd, ok := lunarToSolar(ly, lm, td, false); ok {
					pushIfFuture(sy, sm, sd)
				}
				if cfg.IsLeapMonth && getLunarLeapMonth(ly) == lm {
					if sy, sm, sd, ok := lunarToSolar(ly, lm, td, true); ok {
						pushIfFuture(sy, sm, sd)
					}
				}
				lm++
				if lm > 12 {
					lm = 1
					ly++
				}
			}
		} else {
			sy, sm := curY, curM
			for i := 0; i < 48 && len(results) < count; i++ {
				d := td
				if md := getSolarMonthDays(sy, sm); d > md {
					d = md
				}
				pushIfFuture(sy, sm, d)
				sm++
				if sm > 12 {
					sm = 1
					sy++
				}
			}
		}

	case "quarterly":
		off := cfg.QuarterMonthOffset
		if off != 2 && off != 3 {
			off = 1
		}
		qMonths := []int{off, off + 3, off + 6, off + 9}
		maxD := 31
		if cfg.CalendarSystem == "lunar" {
			maxD = 30
		}
		td := cfg.DayOfMonth
		if td < 1 {
			td = 1
		} else if td > maxD {
			td = maxD
		}
		if cfg.CalendarSystem == "lunar" {
			for ly := curLunar.LunarYear; ly <= curLunar.LunarYear+6 && len(results) < count; ly++ {
				for _, lm := range qMonths {
					if sy, sm, sd, ok := lunarToSolar(ly, lm, td, false); ok {
						pushIfFuture(sy, sm, sd)
					}
					if len(results) >= count {
						break
					}
				}
			}
		} else {
			for sy := curY; sy <= curY+6 && len(results) < count; sy++ {
				for _, sm := range qMonths {
					d := td
					if md := getSolarMonthDays(sy, sm); d > md {
						d = md
					}
					pushIfFuture(sy, sm, d)
					if len(results) >= count {
						break
					}
				}
			}
		}

	default: // yearly
		tm := cfg.Month
		if tm < 1 {
			tm = 1
		} else if tm > 12 {
			tm = 12
		}
		maxD := 31
		if cfg.CalendarSystem == "lunar" {
			maxD = 30
		}
		td := cfg.DayOfMonth
		if td < 1 {
			td = 1
		} else if td > maxD {
			td = maxD
		}
		if cfg.CalendarSystem == "lunar" {
			for ly := curLunar.LunarYear - 1; ly <= curLunar.LunarYear+count+3 && len(results) < count; ly++ {
				if ly < 1900 || ly > 2099 {
					continue
				}
				useLeap := cfg.IsLeapMonth && getLunarLeapMonth(ly) == tm
				if sy, sm, sd, ok := lunarToSolar(ly, tm, td, useLeap); ok {
					pushIfFuture(sy, sm, sd)
				}
			}
		} else {
			for sy := curY; sy <= curY+count+2 && len(results) < count; sy++ {
				d := td
				if md := getSolarMonthDays(sy, tm); d > md {
					d = md
				}
				pushIfFuture(sy, tm, d)
			}
		}
	}

	if len(results) > count {
		return results[:count]
	}
	return results
}

func getTodayCalendarContextGo(now time.Time, tzName string) map[string]string {
	wall := nowInTimezone(now, tzName)
	lunar := solarToLunar(wall.Year(), int(wall.Month()), wall.Day())
	fest := lunar.FestivalZh
	if fest == "" {
		fest = "无"
	}
	return map[string]string{
		"solarDate":     wall.Format("2006-01-02"),
		"gregorianDate": wall.Format("2006-01-02"),
		"lunarDate":     lunar.FullZh,
		"lunarFull":     lunar.FullZh,
		"lunarShort":    lunar.ShortZh,
		"ganZhiYear":    lunar.GanZhiYear,
		"zodiac":        lunar.ZodiacZh,
		"festival":      fest,
	}
}
