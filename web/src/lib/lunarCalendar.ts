import type { CalendarOccurrence, CalendarScheduleConfig } from '../types/automation';

/**
 * Standard Chinese Lunar Calendar compressed lookup table (1900–2100).
 * Each entry encodes:
 * - bits 0..3: leap month (1..12, 0 = no leap month)
 * - bits 4..15: 12 normal months (bit 15 = month 1 ... bit 4 = month 12; 1 = 30 days, 0 = 29 days)
 * - bit 16: leap month length (1 = 30 days, 0 = 29 days)
 */
const LUNAR_INFO: number[] = [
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
];

const HEAVENLY_STEMS = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
const EARTHLY_BRANCHES = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
const ZODIAC_ANIMALS = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪'];

export const LUNAR_MONTH_NAMES = [
  '正月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '冬月',
  '腊月',
];

export const LUNAR_DAY_NAMES = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
];

const WEEKDAY_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const LUNAR_FESTIVALS: Record<string, string> = {
  '1-1': '春节',
  '1-15': '元宵节',
  '2-2': '龙抬头',
  '5-5': '端午节',
  '7-7': '七夕节',
  '7-15': '中元节',
  '8-15': '中秋节',
  '9-9': '重阳节',
  '12-8': '腊八节',
  '12-23': '北方小年',
};

const SOLAR_FESTIVALS: Record<string, string> = {
  '1-1': '元旦',
  '5-1': '劳动节',
  '10-1': '国庆节',
};

export interface LunarDateInfo {
  lunarYear: number;
  lunarMonth: number; // 1..12
  lunarDay: number; // 1..30
  isLeapMonth: boolean;
  ganZhiYear: string;
  zodiacZh: string;
  monthNameZh: string;
  dayNameZh: string;
  shortLabelZh: string; // e.g. "八月十五" or "闰六月初三"
  fullLabelZh: string; // e.g. "丙午年(马)八月十五"
  festivalZh?: string;
}

const BASE_UTC_MS = Date.UTC(1900, 0, 31); // 1900-01-31 is Lunar 1900-01-01
const MS_PER_DAY = 86_400_000;

export function getLunarLeapMonth(year: number): number {
  const idx = year - 1900;
  if (idx < 0 || idx >= LUNAR_INFO.length) return 0;
  return LUNAR_INFO[idx] & 0xf;
}

export function getLunarLeapDays(year: number): number {
  const leapMonth = getLunarLeapMonth(year);
  if (!leapMonth) return 0;
  return (LUNAR_INFO[year - 1900] & 0x10000) !== 0 ? 30 : 29;
}

export function getLunarMonthDays(year: number, month: number): number {
  const idx = year - 1900;
  if (idx < 0 || idx >= LUNAR_INFO.length || month < 1 || month > 12) return 29;
  return (LUNAR_INFO[idx] & (0x10000 >> month)) !== 0 ? 30 : 29;
}

export function getLunarYearDays(year: number): number {
  const idx = year - 1900;
  if (idx < 0 || idx >= LUNAR_INFO.length) return 354;
  let sum = 348; // 12 * 29
  for (let bit = 0x8000; bit > 0x8; bit >>= 1) {
    if ((LUNAR_INFO[idx] & bit) !== 0) sum += 1;
  }
  return sum + getLunarLeapDays(year);
}

export function getGanZhiYear(lunarYear: number): string {
  const offset = ((lunarYear - 4) % 60 + 60) % 60;
  return `${HEAVENLY_STEMS[offset % 10]}${EARTHLY_BRANCHES[offset % 12]}`;
}

export function getZodiacZh(lunarYear: number): string {
  const offset = ((lunarYear - 4) % 12 + 12) % 12;
  return ZODIAC_ANIMALS[offset];
}

export function formatSolarYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseSolarYmd(ymd: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(ymd.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function getSolarMonthDays(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function solarToLunar(year: number, month: number, day: number): LunarDateInfo {
  const targetMs = Date.UTC(year, month - 1, day);
  let offset = Math.floor((targetMs - BASE_UTC_MS) / MS_PER_DAY);
  if (offset < 0) {
    offset = 0;
  }

  let lunarYear = 1900;
  let yearDays = 0;
  while (lunarYear < 2100) {
    yearDays = getLunarYearDays(lunarYear);
    if (offset < yearDays) break;
    offset -= yearDays;
    lunarYear += 1;
  }

  const leapMonth = getLunarLeapMonth(lunarYear);
  const yearMonths: Array<{ month: number; isLeap: boolean; days: number }> = [];
  for (let m = 1; m <= 12; m += 1) {
    yearMonths.push({ month: m, isLeap: false, days: getLunarMonthDays(lunarYear, m) });
    if (leapMonth === m) {
      yearMonths.push({ month: m, isLeap: true, days: getLunarLeapDays(lunarYear) });
    }
  }

  let isLeapMonth = false;
  let lunarMonth = 1;
  for (const entry of yearMonths) {
    if (offset < entry.days) {
      lunarMonth = entry.month;
      isLeapMonth = entry.isLeap;
      break;
    }
    offset -= entry.days;
  }

  const lunarDay = offset + 1;
  const ganZhiYear = getGanZhiYear(lunarYear);
  const zodiacZh = getZodiacZh(lunarYear);
  const monthNameZh = `${isLeapMonth ? '闰' : ''}${LUNAR_MONTH_NAMES[lunarMonth - 1] || `${lunarMonth}月`}`;
  const dayNameZh = LUNAR_DAY_NAMES[lunarDay - 1] || `${lunarDay}日`;
  const shortLabelZh = `${monthNameZh}${dayNameZh}`;

  let festivalZh: string | undefined;
  if (!isLeapMonth) {
    festivalZh = LUNAR_FESTIVALS[`${lunarMonth}-${lunarDay}`];
    // Chinese New Year's Eve (除夕): last day of month 12
    if (!festivalZh && lunarMonth === 12 && lunarDay === getLunarMonthDays(lunarYear, 12)) {
      festivalZh = '除夕';
    }
  }
  if (!festivalZh) {
    festivalZh = SOLAR_FESTIVALS[`${month}-${day}`];
  }

  return {
    lunarYear,
    lunarMonth,
    lunarDay,
    isLeapMonth,
    ganZhiYear,
    zodiacZh,
    monthNameZh,
    dayNameZh,
    shortLabelZh,
    fullLabelZh: `${ganZhiYear}年(${zodiacZh})${shortLabelZh}`,
    festivalZh,
  };
}

/**
 * Convert a Chinese Lunar date to Gregorian Solar date (YYYY, M, D).
 * Clamps day to the actual lunar month length (e.g. day 30 in a 29-day month -> day 29).
 */
export function lunarToSolar(
  lunarYear: number,
  lunarMonth: number,
  lunarDay: number,
  isLeapMonth = false
): { year: number; month: number; day: number } | null {
  if (lunarYear < 1900 || lunarYear > 2099 || lunarMonth < 1 || lunarMonth > 12 || lunarDay < 1) {
    return null;
  }
  const leapMonth = getLunarLeapMonth(lunarYear);
  const effectiveLeap = isLeapMonth && leapMonth === lunarMonth;
  const maxDay = effectiveLeap
    ? getLunarLeapDays(lunarYear)
    : getLunarMonthDays(lunarYear, lunarMonth);
  const clampedDay = Math.min(lunarDay, maxDay);

  let offsetDays = 0;
  for (let y = 1900; y < lunarYear; y += 1) {
    offsetDays += getLunarYearDays(y);
  }
  for (let m = 1; m < lunarMonth; m += 1) {
    offsetDays += getLunarMonthDays(lunarYear, m);
    if (leapMonth === m) {
      offsetDays += getLunarLeapDays(lunarYear);
    }
  }
  if (effectiveLeap) {
    offsetDays += getLunarMonthDays(lunarYear, lunarMonth);
  }
  offsetDays += clampedDay - 1;

  const date = new Date(BASE_UTC_MS + offsetDays * MS_PER_DAY);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function normalizeTimeOfDay(raw?: string): { hour: number; minute: number; text: string } {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec((raw || '09:00').trim());
  if (!m) return { hour: 9, minute: 0, text: '09:00' };
  const hour = Math.max(0, Math.min(23, Number(m[1])));
  const minute = Math.max(0, Math.min(59, Number(m[2])));
  return {
    hour,
    minute,
    text: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

function addDaysUtc(year: number, month: number, day: number, delta: number): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + delta));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function buildOccurrence(
  year: number,
  month: number,
  day: number,
  timeText: string
): CalendarOccurrence {
  const solarDate = formatSolarYmd(year, month, day);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const wd = dt.getUTCDay();
  const lunar = solarToLunar(year, month, day);
  return {
    solarDate,
    isoTime: `${solarDate}T${timeText}`,
    weekdayLabelZh: WEEKDAY_ZH[wd],
    weekdayLabelEn: WEEKDAY_EN[wd],
    lunarDateZh: `${lunar.ganZhiYear}年${lunar.shortLabelZh}`,
    lunarShortZh: lunar.shortLabelZh,
    lunarYear: lunar.lunarYear,
    lunarMonth: lunar.lunarMonth,
    lunarDay: lunar.lunarDay,
    isLeapMonth: lunar.isLeapMonth,
    zodiacZh: lunar.zodiacZh,
    festivalZh: lunar.festivalZh,
  };
}

function compareDateTime(
  a: { year: number; month: number; day: number; hour: number; minute: number },
  b: { year: number; month: number; day: number; hour: number; minute: number }
): number {
  const ta = Date.UTC(a.year, a.month - 1, a.day, a.hour, a.minute);
  const tb = Date.UTC(b.year, b.month - 1, b.day, b.hour, b.minute);
  return ta - tb;
}

/**
 * Computes the next `count` scheduled trigger occurrences for a CalendarScheduleConfig
 * starting from `fromDate` (defaults to current date/time).
 * Supports Solar & Chinese Lunar calendars across once / daily / weekly / monthly / quarterly / yearly.
 */
export function computeNextCalendarOccurrences(
  config: CalendarScheduleConfig,
  count = 5,
  fromDate: Date = new Date()
): CalendarOccurrence[] {
  const limit = Math.max(1, Math.min(20, count));
  const time = normalizeTimeOfDay(config.timeOfDay);
  const advanceDays = Math.max(0, Math.min(30, Number(config.advanceDays) || 0));

  const nowParts = {
    year: fromDate.getFullYear(),
    month: fromDate.getMonth() + 1,
    day: fromDate.getDate(),
    hour: fromDate.getHours(),
    minute: fromDate.getMinutes(),
  };

  const results: CalendarOccurrence[] = [];
  const seen = new Set<string>();

  const pushIfFuture = (eventY: number, eventM: number, eventD: number) => {
    const trig = advanceDays > 0 ? addDaysUtc(eventY, eventM, eventD, -advanceDays) : { year: eventY, month: eventM, day: eventD };
    const cand = { ...trig, hour: time.hour, minute: time.minute };
    if (compareDateTime(cand, nowParts) >= 0) {
      const occ = buildOccurrence(trig.year, trig.month, trig.day, time.text);
      if (!seen.has(occ.isoTime)) {
        seen.add(occ.isoTime);
        results.push(occ);
      }
    }
  };

  if (config.recurrence === 'once') {
    if (config.calendarSystem === 'lunar') {
      const baseLunar = solarToLunar(nowParts.year, nowParts.month, nowParts.day);
      const ly = Number(config.lunarYear) || baseLunar.lunarYear;
      const lm = Math.max(1, Math.min(12, Number(config.month) || baseLunar.lunarMonth));
      const ld = Math.max(1, Math.min(30, Number(config.dayOfMonth) || baseLunar.lunarDay));
      const solar = lunarToSolar(ly, lm, ld, Boolean(config.isLeapMonth));
      if (solar) pushIfFuture(solar.year, solar.month, solar.day);
    } else {
      const parsed = config.onceDate ? parseSolarYmd(config.onceDate) : null;
      if (parsed) {
        pushIfFuture(parsed.year, parsed.month, parsed.day);
      } else {
        pushIfFuture(nowParts.year, nowParts.month, nowParts.day);
      }
    }
    return results.slice(0, limit);
  }

  if (config.recurrence === 'daily') {
    const step = Math.max(1, Math.min(365, Number(config.intervalDays) || 1));
    let cursor = { year: nowParts.year, month: nowParts.month, day: nowParts.day };
    for (let i = 0; i < 400 && results.length < limit; i += 1) {
      pushIfFuture(cursor.year, cursor.month, cursor.day);
      cursor = addDaysUtc(cursor.year, cursor.month, cursor.day, step);
    }
    return results.slice(0, limit);
  }

  if (config.recurrence === 'weekly') {
    const rawDays = Array.isArray(config.weekdays) && config.weekdays.length > 0 ? config.weekdays : [1];
    const allowed = new Set(rawDays.map((d) => ((Number(d) % 7) + 7) % 7));
    let cursor = { year: nowParts.year, month: nowParts.month, day: nowParts.day };
    for (let i = 0; i < 400 && results.length < limit; i += 1) {
      const wd = new Date(Date.UTC(cursor.year, cursor.month - 1, cursor.day)).getUTCDay();
      if (allowed.has(wd)) {
        pushIfFuture(cursor.year, cursor.month, cursor.day);
      }
      cursor = addDaysUtc(cursor.year, cursor.month, cursor.day, 1);
    }
    return results.slice(0, limit);
  }

  if (config.recurrence === 'monthly') {
    const targetDay = Math.max(1, Math.min(config.calendarSystem === 'lunar' ? 30 : 31, Number(config.dayOfMonth) || 1));
    if (config.calendarSystem === 'lunar') {
      const curLunar = solarToLunar(nowParts.year, nowParts.month, nowParts.day);
      let ly = curLunar.lunarYear;
      let lm = curLunar.lunarMonth;
      for (let i = 0; i < 48 && results.length < limit; i += 1) {
        const solar = lunarToSolar(ly, lm, targetDay, false);
        if (solar) pushIfFuture(solar.year, solar.month, solar.day);
        if (config.isLeapMonth && getLunarLeapMonth(ly) === lm) {
          const leapSolar = lunarToSolar(ly, lm, targetDay, true);
          if (leapSolar) pushIfFuture(leapSolar.year, leapSolar.month, leapSolar.day);
        }
        lm += 1;
        if (lm > 12) {
          lm = 1;
          ly += 1;
        }
      }
    } else {
      let sy = nowParts.year;
      let sm = nowParts.month;
      for (let i = 0; i < 48 && results.length < limit; i += 1) {
        const clamped = Math.min(targetDay, getSolarMonthDays(sy, sm));
        pushIfFuture(sy, sm, clamped);
        sm += 1;
        if (sm > 12) {
          sm = 1;
          sy += 1;
        }
      }
    }
    return results.slice(0, limit);
  }

  if (config.recurrence === 'quarterly') {
    const offset = config.quarterMonthOffset === 2 ? 2 : config.quarterMonthOffset === 3 ? 3 : 1;
    const quarterMonths = [offset, offset + 3, offset + 6, offset + 9];
    const targetDay = Math.max(1, Math.min(config.calendarSystem === 'lunar' ? 30 : 31, Number(config.dayOfMonth) || 1));

    if (config.calendarSystem === 'lunar') {
      const curLunar = solarToLunar(nowParts.year, nowParts.month, nowParts.day);
      for (let ly = curLunar.lunarYear; ly <= curLunar.lunarYear + 6 && results.length < limit; ly += 1) {
        for (const lm of quarterMonths) {
          const solar = lunarToSolar(ly, lm, targetDay, false);
          if (solar) pushIfFuture(solar.year, solar.month, solar.day);
          if (results.length >= limit) break;
        }
      }
    } else {
      for (let sy = nowParts.year; sy <= nowParts.year + 6 && results.length < limit; sy += 1) {
        for (const sm of quarterMonths) {
          const clamped = Math.min(targetDay, getSolarMonthDays(sy, sm));
          pushIfFuture(sy, sm, clamped);
          if (results.length >= limit) break;
        }
      }
    }
    return results.slice(0, limit);
  }

  // Yearly
  const targetMonth = Math.max(1, Math.min(12, Number(config.month) || 1));
  const targetDay = Math.max(1, Math.min(config.calendarSystem === 'lunar' ? 30 : 31, Number(config.dayOfMonth) || 1));

  if (config.calendarSystem === 'lunar') {
    const curLunar = solarToLunar(nowParts.year, nowParts.month, nowParts.day);
    for (let ly = curLunar.lunarYear - 1; ly <= curLunar.lunarYear + limit + 3 && results.length < limit; ly += 1) {
      if (ly < 1900 || ly > 2099) continue;
      const leapMatches = Boolean(config.isLeapMonth) && getLunarLeapMonth(ly) === targetMonth;
      const solar = lunarToSolar(ly, targetMonth, targetDay, leapMatches);
      if (solar) pushIfFuture(solar.year, solar.month, solar.day);
    }
  } else {
    for (let sy = nowParts.year; sy <= nowParts.year + limit + 2 && results.length < limit; sy += 1) {
      const clamped = Math.min(targetDay, getSolarMonthDays(sy, targetMonth));
      pushIfFuture(sy, targetMonth, clamped);
    }
  }

  return results.slice(0, limit);
}

export function describeScheduleHuman(config: CalendarScheduleConfig, isEn = false): string {
  const cal = config.calendarSystem === 'lunar' ? (isEn ? 'Lunar' : '农历') : (isEn ? 'Solar' : '公历');
  const time = normalizeTimeOfDay(config.timeOfDay).text;
  const monthLabel =
    config.calendarSystem === 'lunar'
      ? `${config.isLeapMonth ? '闰' : ''}${LUNAR_MONTH_NAMES[(Number(config.month) || 1) - 1] || '正月'}`
      : isEn
        ? `Month ${config.month || 1}`
        : `${config.month || 1}月`;
  const dayLabel =
    config.calendarSystem === 'lunar'
      ? LUNAR_DAY_NAMES[(Number(config.dayOfMonth) || 1) - 1] || '初一'
      : isEn
        ? `Day ${config.dayOfMonth || 1}`
        : `${config.dayOfMonth || 1}日`;

  const adv = Number(config.advanceDays) > 0
    ? isEn
      ? ` (${config.advanceDays}d early)`
      : `（提前 ${config.advanceDays} 天）`
    : '';

  switch (config.recurrence) {
    case 'once':
      if (config.calendarSystem === 'lunar') {
        return isEn
          ? `Once · Lunar ${config.lunarYear || new Date().getFullYear()} ${monthLabel}${dayLabel} ${time}${adv}`
          : `一次性 · 农历 ${config.lunarYear || new Date().getFullYear()}年${monthLabel}${dayLabel} ${time}${adv}`;
      }
      return isEn
        ? `Once · ${config.onceDate || 'Today'} ${time}${adv}`
        : `一次性 · ${config.onceDate || '今天'} ${time}${adv}`;
    case 'daily': {
      const n = Math.max(1, Number(config.intervalDays) || 1);
      return isEn
        ? `${n === 1 ? 'Daily' : `Every ${n} days`} · ${time}`
        : `${n === 1 ? '每日' : `每 ${n} 天`} · ${time}`;
    }
    case 'weekly': {
      const wds = (config.weekdays || [1]).map((d) => (isEn ? WEEKDAY_EN[d] : WEEKDAY_ZH[d])).join('/');
      return isEn ? `Weekly (${wds}) · ${time}` : `每周（${wds}）· ${time}`;
    }
    case 'monthly':
      return isEn
        ? `Monthly (${cal}) · ${dayLabel} ${time}${adv}`
        : `每月（${cal}）· ${dayLabel} ${time}${adv}`;
    case 'quarterly': {
      const qLabel = isEn
        ? `Q-Month ${config.quarterMonthOffset || 1}`
        : `每季第${config.quarterMonthOffset || 1}个月`;
      return isEn
        ? `Quarterly (${cal}) · ${qLabel} ${dayLabel} ${time}${adv}`
        : `每季（${cal}）· ${qLabel} ${dayLabel} ${time}${adv}`;
    }
    case 'yearly':
      return isEn
        ? `Yearly (${cal}) · ${monthLabel} ${dayLabel} ${time}${adv}`
        : `每年（${cal}）· ${monthLabel}${dayLabel} ${time}${adv}`;
  }
}

export function getTodayCalendarContext(now: Date = new Date()): Record<string, string | number | boolean> {
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const lunar = solarToLunar(y, m, d);
  return {
    solarDate: formatSolarYmd(y, m, d),
    weekdayZh: WEEKDAY_ZH[now.getDay()],
    weekdayEn: WEEKDAY_EN[now.getDay()],
    lunarDate: lunar.fullLabelZh,
    lunarShort: lunar.shortLabelZh,
    lunarYear: lunar.lunarYear,
    lunarMonth: lunar.lunarMonth,
    lunarDay: lunar.lunarDay,
    isLeapMonth: lunar.isLeapMonth,
    ganZhiYear: lunar.ganZhiYear,
    zodiac: lunar.zodiacZh,
    festival: lunar.festivalZh || '无',
  };
}

export function toTimezoneWallParts(
  date: Date,
  timeZone?: string
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  minuteKey: string;
} {
  const tz = (timeZone || 'Asia/Shanghai').trim() || 'Asia/Shanghai';
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
    const year = get('year');
    const month = get('month');
    const day = get('day');
    let hour = get('hour');
    if (hour === 24) hour = 0;
    const minute = get('minute');
    return {
      year,
      month,
      day,
      hour,
      minute,
      minuteKey: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    };
  } catch {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const hour = date.getHours();
    const minute = date.getMinutes();
    return {
      year,
      month,
      day,
      hour,
      minute,
      minuteKey: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    };
  }
}

export function toTimezoneWallDate(date: Date, timeZone?: string): Date {
  const p = toTimezoneWallParts(date, timeZone);
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, date.getSeconds(), 0);
}

