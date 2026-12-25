import React, { useMemo, useState } from 'react';
import { BellRing, Calendar, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import type { CalendarRecurrence, CalendarScheduleConfig, CalendarSystem } from '../types/automation';
import type { Locale } from '../types/notify';
import {
  computeNextCalendarOccurrences,
  describeScheduleHuman,
  formatSolarYmd,
  getSolarMonthDays,
  getTodayCalendarContext,
  LUNAR_DAY_NAMES,
  LUNAR_MONTH_NAMES,
  lunarToSolar,
  parseSolarYmd,
  solarToLunar,
} from '../lib/lunarCalendar';

interface CalendarScheduleEditorProps {
  value: CalendarScheduleConfig;
  onChange: (next: CalendarScheduleConfig) => void;
  locale: Locale;
}

const RECURRENCE_OPTIONS: Array<{ value: CalendarRecurrence; zh: string; en: string }> = [
  { value: 'once', zh: '一次性', en: 'Once' },
  { value: 'daily', zh: '按日', en: 'Daily' },
  { value: 'weekly', zh: '按周', en: 'Weekly' },
  { value: 'monthly', zh: '按月', en: 'Monthly' },
  { value: 'quarterly', zh: '按季', en: 'Quarterly' },
  { value: 'yearly', zh: '按年', en: 'Yearly' },
];

const WEEKDAYS = [
  { num: 1, zh: '周一', en: 'Mon' },
  { num: 2, zh: '周二', en: 'Tue' },
  { num: 3, zh: '周三', en: 'Wed' },
  { num: 4, zh: '周四', en: 'Thu' },
  { num: 5, zh: '周五', en: 'Fri' },
  { num: 6, zh: '周六', en: 'Sat' },
  { num: 0, zh: '周日', en: 'Sun' },
];

const GRID_HEADERS_ZH = ['一', '二', '三', '四', '五', '六', '日'];
const GRID_HEADERS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const TIME_PRESETS = ['08:00', '09:00', '12:00', '18:00', '20:00', '22:00'];

const ADVANCE_PRESETS = [
  { days: 0, zh: '当天', en: 'On day' },
  { days: 1, zh: '提前1天', en: '-1d' },
  { days: 3, zh: '提前3天', en: '-3d' },
  { days: 7, zh: '提前7天', en: '-7d' },
];

const TIMEZONE_OPTIONS = [
  { value: 'Asia/Shanghai', label: 'Asia/Shanghai (UTC+8)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (UTC+9)' },
  { value: 'Asia/Hong_Kong', label: 'Asia/Hong_Kong (UTC+8)' },
  { value: 'UTC', label: 'UTC (UTC+0)' },
  { value: 'America/New_York', label: 'America/New_York' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles' },
  { value: 'Europe/London', label: 'Europe/London' },
];

interface CalendarCell {
  year: number;
  month: number;
  day: number;
  ymd: string;
  weekday: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  lunarYear: number;
  lunarMonth: number;
  lunarDay: number;
  isLeapMonth: boolean;
  lunarSubLabel: string;
  festivalZh?: string;
}

function resolveInitialAnchor(value: CalendarScheduleConfig, todayYmd: string): { year: number; month: number; day: number } {
  const today = parseSolarYmd(todayYmd) || { year: new Date().getFullYear(), month: new Date().getMonth() + 1, day: new Date().getDate() };
  if (value.recurrence === 'once') {
    if (value.calendarSystem === 'lunar') {
      const ly = Number(value.lunarYear) || solarToLunar(today.year, today.month, today.day).lunarYear;
      const lm = Math.max(1, Math.min(12, Number(value.month) || 1));
      const ld = Math.max(1, Math.min(30, Number(value.dayOfMonth) || 1));
      const conv = lunarToSolar(ly, lm, ld, Boolean(value.isLeapMonth));
      if (conv) return conv;
    } else if (value.onceDate) {
      const parsed = parseSolarYmd(value.onceDate);
      if (parsed) return parsed;
    }
  }
  if (value.recurrence === 'yearly') {
    const m = Math.max(1, Math.min(12, Number(value.month) || today.month));
    const d = Math.max(1, Math.min(31, Number(value.dayOfMonth) || today.day));
    if (value.calendarSystem === 'lunar') {
      const ly = solarToLunar(today.year, today.month, today.day).lunarYear;
      const conv = lunarToSolar(ly, m, d, Boolean(value.isLeapMonth));
      if (conv) return conv;
    } else {
      return { year: today.year, month: m, day: Math.min(d, getSolarMonthDays(today.year, m)) };
    }
  }
  return today;
}

function buildMonthCells(viewYear: number, viewMonth: number, todayYmd: string): CalendarCell[] {
  const firstDt = new Date(Date.UTC(viewYear, viewMonth - 1, 1));
  const firstIsoWeekday = (firstDt.getUTCDay() + 6) % 7; // Mon=0..Sun=6
  const daysInMonth = getSolarMonthDays(viewYear, viewMonth);

  const prevMonth = viewMonth === 1 ? 12 : viewMonth - 1;
  const prevYear = viewMonth === 1 ? viewYear - 1 : viewYear;
  const prevDays = getSolarMonthDays(prevYear, prevMonth);

  const nextMonth = viewMonth === 12 ? 1 : viewMonth + 1;
  const nextYear = viewMonth === 12 ? viewYear + 1 : viewYear;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i += 1) {
    let year = viewYear;
    let month = viewMonth;
    let day = i - firstIsoWeekday + 1;
    let inCurrentMonth = true;

    if (day < 1) {
      year = prevYear;
      month = prevMonth;
      day = prevDays + day;
      inCurrentMonth = false;
    } else if (day > daysInMonth) {
      year = nextYear;
      month = nextMonth;
      day = day - daysInMonth;
      inCurrentMonth = false;
    }

    const ymd = formatSolarYmd(year, month, day);
    const wd = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const lunar = solarToLunar(year, month, day);
    const lunarSubLabel = lunar.festivalZh
      ? lunar.festivalZh
      : lunar.lunarDay === 1
        ? `${lunar.isLeapMonth ? '闰' : ''}${LUNAR_MONTH_NAMES[lunar.lunarMonth - 1]}`
        : lunar.dayNameZh;

    cells.push({
      year,
      month,
      day,
      ymd,
      weekday: wd,
      inCurrentMonth,
      isToday: ymd === todayYmd,
      lunarYear: lunar.lunarYear,
      lunarMonth: lunar.lunarMonth,
      lunarDay: lunar.lunarDay,
      isLeapMonth: lunar.isLeapMonth,
      lunarSubLabel,
      festivalZh: lunar.festivalZh,
    });
  }
  return cells;
}

export function CalendarScheduleEditor({ value, onChange, locale }: CalendarScheduleEditorProps) {
  const isEn = locale === 'en-US';
  const todayCtx = useMemo(() => getTodayCalendarContext(), []);
  const todayYmd = String(todayCtx.solarDate);

  const initialAnchor = useMemo(() => resolveInitialAnchor(value, todayYmd), []);
  const [viewYear, setViewYear] = useState(initialAnchor.year);
  const [viewMonth, setViewMonth] = useState(initialAnchor.month);

  const update = (patch: Partial<CalendarScheduleConfig>) => {
    onChange({ ...value, ...patch });
  };

  const isLunar = value.calendarSystem === 'lunar';
  const supportsCalendarChoice =
    value.recurrence === 'once' ||
    value.recurrence === 'monthly' ||
    value.recurrence === 'quarterly' ||
    value.recurrence === 'yearly';

  const occurrences = useMemo(() => computeNextCalendarOccurrences(value, 5), [value]);
  const triggerHighlightDates = useMemo(() => {
    const startOfView = new Date(viewYear, viewMonth - 1, 1, 0, 0, 0);
    const upcoming = computeNextCalendarOccurrences(value, 20, startOfView);
    return new Set(upcoming.map((o) => o.solarDate));
  }, [value, viewYear, viewMonth]);

  const summaryText = useMemo(() => describeScheduleHuman(value, isEn), [value, isEn]);

  const selectedYmd = useMemo(() => {
    if (value.recurrence === 'once') {
      if (isLunar) {
        const ly = Number(value.lunarYear) || Number(todayCtx.lunarYear);
        const lm = Math.max(1, Math.min(12, Number(value.month) || 1));
        const ld = Math.max(1, Math.min(30, Number(value.dayOfMonth) || 1));
        const conv = lunarToSolar(ly, lm, ld, Boolean(value.isLeapMonth));
        return conv ? formatSolarYmd(conv.year, conv.month, conv.day) : todayYmd;
      }
      return value.onceDate || todayYmd;
    }
    if (value.recurrence === 'yearly') {
      const m = Math.max(1, Math.min(12, Number(value.month) || 1));
      const d = Math.max(1, Math.min(isLunar ? 30 : 31, Number(value.dayOfMonth) || 1));
      if (isLunar) {
        const ly = Number(todayCtx.lunarYear);
        const conv = lunarToSolar(ly, m, d, Boolean(value.isLeapMonth));
        if (conv) return formatSolarYmd(conv.year, conv.month, conv.day);
      } else {
        return formatSolarYmd(viewYear, m, Math.min(d, getSolarMonthDays(viewYear, m)));
      }
    }
    return '';
  }, [value, isLunar, todayCtx.lunarYear, todayYmd, viewYear]);

  const cells = useMemo(() => buildMonthCells(viewYear, viewMonth, todayYmd), [viewYear, viewMonth, todayYmd]);

  const yearOptions = useMemo(() => {
    const base = Number(todayYmd.slice(0, 4)) || 2026;
    const list: number[] = [];
    for (let y = base - 2; y <= base + 15; y += 1) {
      list.push(y);
    }
    if (!list.includes(viewYear)) list.unshift(viewYear);
    return list;
  }, [todayYmd, viewYear]);

  const shiftMonth = (delta: number) => {
    let m = viewMonth + delta;
    let y = viewYear;
    while (m < 1) {
      m += 12;
      y -= 1;
    }
    while (m > 12) {
      m -= 12;
      y += 1;
    }
    setViewYear(y);
    setViewMonth(m);
  };

  const jumpToToday = () => {
    const parsed = parseSolarYmd(todayYmd);
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
    }
  };

  const handleRecurrenceChange = (nextRecurrence: CalendarRecurrence) => {
    const anchor = parseSolarYmd(selectedYmd) || parseSolarYmd(todayYmd)!;
    const anchorLunar = solarToLunar(anchor.year, anchor.month, anchor.day);
    if (nextRecurrence === 'once') {
      update({
        recurrence: 'once',
        onceDate: value.onceDate || formatSolarYmd(anchor.year, anchor.month, anchor.day),
        lunarYear: value.lunarYear || anchorLunar.lunarYear,
        month: value.month || anchorLunar.lunarMonth,
        dayOfMonth: value.dayOfMonth || anchorLunar.lunarDay,
      });
    } else if (nextRecurrence === 'weekly') {
      update({
        recurrence: 'weekly',
        weekdays: Array.isArray(value.weekdays) && value.weekdays.length > 0 ? value.weekdays : [1],
      });
    } else if (nextRecurrence === 'daily') {
      update({
        recurrence: 'daily',
        intervalDays: Math.max(1, Number(value.intervalDays) || 1),
      });
    } else if (nextRecurrence === 'quarterly') {
      update({
        recurrence: 'quarterly',
        quarterMonthOffset: value.quarterMonthOffset || 1,
        dayOfMonth: value.dayOfMonth || (isLunar ? anchorLunar.lunarDay : anchor.day),
      });
    } else if (nextRecurrence === 'monthly') {
      update({
        recurrence: 'monthly',
        dayOfMonth: value.dayOfMonth || (isLunar ? anchorLunar.lunarDay : anchor.day),
      });
    } else {
      update({
        recurrence: 'yearly',
        month: value.month || (isLunar ? anchorLunar.lunarMonth : anchor.month),
        dayOfMonth: value.dayOfMonth || (isLunar ? anchorLunar.lunarDay : anchor.day),
      });
    }
  };

  const handleCalendarSystemChange = (nextSys: CalendarSystem) => {
    if (nextSys === value.calendarSystem) return;
    if (nextSys === 'lunar') {
      const parsed = parseSolarYmd(value.onceDate || selectedYmd || todayYmd) || parseSolarYmd(todayYmd)!;
      const lunar = solarToLunar(parsed.year, parsed.month, parsed.day);
      update({
        calendarSystem: 'lunar',
        lunarYear: lunar.lunarYear,
        month: lunar.lunarMonth,
        dayOfMonth: lunar.lunarDay,
        isLeapMonth: lunar.isLeapMonth,
      });
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
    } else {
      const ly = Number(value.lunarYear) || Number(todayCtx.lunarYear);
      const lm = Math.max(1, Math.min(12, Number(value.month) || Number(todayCtx.lunarMonth)));
      const ld = Math.max(1, Math.min(30, Number(value.dayOfMonth) || Number(todayCtx.lunarDay)));
      const solar = lunarToSolar(ly, lm, ld, Boolean(value.isLeapMonth)) || parseSolarYmd(todayYmd)!;
      update({
        calendarSystem: 'solar',
        onceDate: formatSolarYmd(solar.year, solar.month, solar.day),
        month: solar.month,
        dayOfMonth: solar.day,
        isLeapMonth: false,
      });
      setViewYear(solar.year);
      setViewMonth(solar.month);
    }
  };

  const toggleWeekday = (wd: number) => {
    const prev = Array.isArray(value.weekdays) && value.weekdays.length > 0 ? value.weekdays : [1];
    const next = prev.includes(wd) ? prev.filter((d) => d !== wd) : [...prev, wd];
    update({ weekdays: next.length > 0 ? next : [wd] });
  };

  const handleCellClick = (cell: CalendarCell) => {
    if (!cell.inCurrentMonth) {
      setViewYear(cell.year);
      setViewMonth(cell.month);
    }
    if (value.recurrence === 'once') {
      if (isLunar) {
        update({
          lunarYear: cell.lunarYear,
          month: cell.lunarMonth,
          dayOfMonth: cell.lunarDay,
          isLeapMonth: cell.isLeapMonth,
        });
      } else {
        update({ onceDate: cell.ymd });
      }
    } else if (value.recurrence === 'weekly') {
      toggleWeekday(cell.weekday);
    } else if (value.recurrence === 'monthly') {
      update({
        dayOfMonth: isLunar ? cell.lunarDay : cell.day,
        isLeapMonth: isLunar ? cell.isLeapMonth : false,
      });
    } else if (value.recurrence === 'quarterly') {
      const m = isLunar ? cell.lunarMonth : cell.month;
      const offset = (((m - 1) % 3) + 1) as 1 | 2 | 3;
      update({
        quarterMonthOffset: offset,
        dayOfMonth: isLunar ? cell.lunarDay : cell.day,
      });
    } else if (value.recurrence === 'yearly') {
      if (isLunar) {
        update({
          month: cell.lunarMonth,
          dayOfMonth: cell.lunarDay,
          isLeapMonth: cell.isLeapMonth,
        });
      } else {
        update({
          month: cell.month,
          dayOfMonth: cell.day,
          isLeapMonth: false,
        });
      }
    }
  };

  const isCellRuleSelected = (cell: CalendarCell): boolean => {
    if (value.recurrence === 'once') {
      return cell.ymd === selectedYmd;
    }
    if (value.recurrence === 'weekly') {
      return (value.weekdays || [1]).includes(cell.weekday);
    }
    if (value.recurrence === 'monthly') {
      return isLunar
        ? cell.lunarDay === (value.dayOfMonth || 1)
        : cell.day === (value.dayOfMonth || 1);
    }
    if (value.recurrence === 'quarterly') {
      const offset = value.quarterMonthOffset || 1;
      const m = isLunar ? cell.lunarMonth : cell.month;
      const matchMonth = ((m - 1) % 3) + 1 === offset;
      const matchDay = isLunar
        ? cell.lunarDay === (value.dayOfMonth || 1)
        : cell.day === (value.dayOfMonth || 1);
      return matchMonth && matchDay;
    }
    if (value.recurrence === 'yearly') {
      if (isLunar) {
        const matchLeap = Boolean(value.isLeapMonth) ? cell.isLeapMonth : !cell.isLeapMonth;
        return cell.lunarMonth === (value.month || 1) && cell.lunarDay === (value.dayOfMonth || 1) && matchLeap;
      }
      return cell.month === (value.month || 1) && cell.day === (value.dayOfMonth || 1);
    }
    return false;
  };

  const clickHint = useMemo(() => {
    switch (value.recurrence) {
      case 'once':
        return isEn ? 'Click any date on the calendar to set the reminder date.' : '点击下方日历上的任意日期，即可设为提醒日期。';
      case 'weekly':
        return isEn ? 'Click any day on the calendar to toggle that weekday.' : '点击日历上的日期或右侧星期按钮，可切换每周触发日。';
      case 'monthly':
        return isEn
          ? `Click a date to pick the ${isLunar ? 'lunar' : 'solar'} day of each month.`
          : `点击日历上的日期，可设置每月${isLunar ? '农历' : '公历'}触发日。`;
      case 'quarterly':
        return isEn ? 'Click a date to pick the month-in-quarter and day.' : '点击日历上的日期，可设置每季第几个月及触发日。';
      case 'yearly':
        return isEn
          ? `Click a date to pick the annual ${isLunar ? 'lunar' : 'solar'} month and day.`
          : `点击日历上的日期，可设置每年${isLunar ? '农历' : '公历'}月日。`;
      default:
        return isEn ? 'Highlighted dates show upcoming scheduled triggers.' : '高亮标记表示未来将触发提醒的日期。';
    }
  }, [value.recurrence, isLunar, isEn]);

  return (
    <div
      data-testid="calendar-schedule-editor"
      className="space-y-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
          <Calendar className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <span>{isEn ? 'Calendar & Reminder Rules' : '日历选择与提醒规则'}</span>
        </div>
        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          <span>{isEn ? 'Today' : '今日'}</span>
          <span className="mx-1" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{todayYmd}</span>
          <span className="mx-1" aria-hidden="true">·</span>
          <span>{String(todayCtx.lunarDate)}</span>
        </div>
      </div>

      {/* Main Split: Visual Month Calendar + Reminder Time & Rules */}
      <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
        {/* Left: Interactive Dual-Calendar Month Picker */}
        <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={isEn ? 'Previous month' : '上个月'}
                onClick={() => shiftMonth(-1)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <select
                aria-label={isEn ? 'Select year' : '选择年份'}
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="h-7 rounded-md border border-slate-200 bg-white px-2 font-mono text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}{isEn ? '' : '年'}
                  </option>
                ))}
              </select>
              <select
                aria-label={isEn ? 'Select month' : '选择月份'}
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    {isEn ? `Month ${m}` : `${m}月`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label={isEn ? 'Next month' : '下个月'}
                onClick={() => shiftMonth(1)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={jumpToToday}
              className="h-7 rounded-md border border-slate-200 px-2.5 text-[11px] font-medium text-blue-600 hover:bg-blue-50 dark:border-slate-700 dark:text-blue-400 dark:hover:bg-slate-800"
            >
              {isEn ? 'Today' : '回到今天'}
            </button>
          </div>

          {/* Weekday Headers */}
          <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-slate-500 dark:text-slate-400">
            {(isEn ? GRID_HEADERS_EN : GRID_HEADERS_ZH).map((h, idx) => (
              <div key={h} className={`py-1 ${idx >= 5 ? 'text-amber-600 dark:text-amber-400' : ''}`}>
                {h}
              </div>
            ))}
          </div>

          {/* Calendar Day Cells */}
          <div className="grid grid-cols-7 gap-1" role="grid" aria-label={isEn ? 'Calendar picker' : '双历月历'}>
            {cells.map((cell) => {
              const selected = isCellRuleSelected(cell);
              const willTrigger = triggerHighlightDates.has(cell.ymd);
              return (
                <button
                  key={cell.ymd}
                  type="button"
                  data-date={cell.ymd}
                  onClick={() => handleCellClick(cell)}
                  title={`${cell.ymd} · 农历${cell.lunarMonth}月${cell.lunarDay}日${cell.festivalZh ? ` (${cell.festivalZh})` : ''}`}
                  className={`relative flex flex-col items-center justify-center rounded-md py-1.5 transition-colors ${
                    selected
                      ? 'bg-blue-600 text-white shadow-xs'
                      : willTrigger && cell.inCurrentMonth
                        ? 'bg-amber-50 text-slate-900 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-slate-100 dark:hover:bg-amber-500/25'
                        : cell.inCurrentMonth
                          ? 'text-slate-800 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                          : 'text-slate-400 hover:bg-slate-50 dark:text-slate-600 dark:hover:bg-slate-800/50'
                  } ${cell.isToday && !selected ? 'ring-1 ring-inset ring-blue-500' : ''}`}
                >
                  <span className="font-mono text-xs font-semibold leading-none tabular-nums">
                    {cell.day}
                  </span>
                  <span
                    className={`mt-0.5 max-w-full truncate px-0.5 text-[9px] leading-tight ${
                      selected
                        ? 'text-blue-100'
                        : cell.festivalZh
                          ? 'font-medium text-amber-600 dark:text-amber-400'
                          : cell.inCurrentMonth
                            ? 'text-slate-400 dark:text-slate-500'
                            : 'text-slate-300 dark:text-slate-600'
                    }`}
                  >
                    {cell.lunarSubLabel}
                  </span>
                  {willTrigger && (
                    <span
                      aria-hidden="true"
                      className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${
                        selected ? 'bg-amber-300' : 'bg-amber-500'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span>{clickHint}</span>
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-blue-600" aria-hidden="true" />
                {isEn ? 'Rule' : '规则日'}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />
                {isEn ? 'Notify' : '触发提醒'}
              </span>
            </div>
          </div>
        </div>

        {/* Right: Reminder Time & Reminder Rules */}
        <div className="space-y-3.5">
          {/* Recurrence Rules */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
              {isEn ? 'Reminder Rule (Recurrence)' : '提醒规则（重复周期）'}
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-200/70 p-1 sm:grid-cols-6 lg:grid-cols-3 dark:bg-slate-800">
              {RECURRENCE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleRecurrenceChange(opt.value)}
                  className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    value.recurrence === opt.value
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {isEn ? opt.en : opt.zh}
                </button>
              ))}
            </div>
          </div>

          {/* Calendar System (Solar / Lunar) */}
          {supportsCalendarChoice && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  {isEn ? 'Calendar System' : '历法模式'}
                </span>
                {isLunar && (value.recurrence === 'yearly' || value.recurrence === 'once' || value.recurrence === 'monthly') && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={Boolean(value.isLeapMonth)}
                      onChange={(e) => update({ isLeapMonth: e.target.checked })}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                    />
                    <span>{isEn ? 'Leap Month' : '匹配闰月'}</span>
                  </label>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
                {(
                  [
                    { id: 'solar', zh: '公历 (Solar)', en: 'Solar' },
                    { id: 'lunar', zh: '农历 (Lunar)', en: 'Chinese Lunar' },
                  ] as Array<{ id: CalendarSystem; zh: string; en: string }>
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleCalendarSystemChange(c.id)}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      value.calendarSystem === c.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    {isEn ? c.en : c.zh}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Mode-Specific Date Rule Inputs */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            {value.recurrence === 'once' && !isLunar && (
              <div className="sm:col-span-2">
                <label htmlFor="cal-once-date" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  {isEn ? 'Selected Date' : '已选公历日期'}
                </label>
                <input
                  id="cal-once-date"
                  type="date"
                  value={value.onceDate || todayYmd}
                  onChange={(e) => {
                    const nextYmd = e.target.value;
                    update({ onceDate: nextYmd });
                    const p = parseSolarYmd(nextYmd);
                    if (p) {
                      setViewYear(p.year);
                      setViewMonth(p.month);
                    }
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {value.recurrence === 'once' && isLunar && (
              <div className="sm:col-span-2">
                <label htmlFor="cal-lunar-year" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  {isEn ? 'Lunar Year' : '农历年份'}
                </label>
                <input
                  id="cal-lunar-year"
                  type="number"
                  min={2024}
                  max={2099}
                  value={value.lunarYear || Number(todayCtx.lunarYear)}
                  onChange={(e) => {
                    const ly = Number(e.target.value) || Number(todayCtx.lunarYear);
                    update({ lunarYear: ly });
                    const conv = lunarToSolar(ly, Number(value.month) || 1, Number(value.dayOfMonth) || 1, Boolean(value.isLeapMonth));
                    if (conv) {
                      setViewYear(conv.year);
                      setViewMonth(conv.month);
                    }
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {value.recurrence === 'daily' && (
              <div className="sm:col-span-2">
                <label htmlFor="cal-interval-days" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  {isEn ? 'Repeat Every N Days' : '每隔 N 天提醒一次'}
                </label>
                <input
                  id="cal-interval-days"
                  type="number"
                  min={1}
                  max={365}
                  value={value.intervalDays || 1}
                  onChange={(e) => update({ intervalDays: Math.max(1, Number(e.target.value) || 1) })}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {value.recurrence === 'quarterly' && (
              <div className="sm:col-span-2">
                <label htmlFor="cal-quarter-offset" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  {isEn ? 'Month Within Quarter' : '季度内月份'}
                </label>
                <select
                  id="cal-quarter-offset"
                  value={value.quarterMonthOffset || 1}
                  onChange={(e) => update({ quarterMonthOffset: Number(e.target.value) as 1 | 2 | 3 })}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value={1}>{isEn ? '1st Month (Jan/Apr/Jul/Oct)' : '每季第 1 个月 (1/4/7/10月)'}</option>
                  <option value={2}>{isEn ? '2nd Month (Feb/May/Aug/Nov)' : '每季第 2 个月 (2/5/8/11月)'}</option>
                  <option value={3}>{isEn ? '3rd Month (Mar/Jun/Sep/Dec)' : '每季第 3 个月 (3/6/9/12月)'}</option>
                </select>
              </div>
            )}

            {(value.recurrence === 'yearly' || (value.recurrence === 'once' && isLunar)) && (
              <div>
                <label htmlFor="cal-month" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  {isLunar ? (isEn ? 'Lunar Month' : '农历月份') : isEn ? 'Month' : '公历月份'}
                </label>
                <select
                  id="cal-month"
                  value={value.month || 8}
                  onChange={(e) => {
                    const m = Number(e.target.value);
                    update({ month: m });
                    if (!isLunar) {
                      setViewMonth(m);
                    } else {
                      const ly = value.recurrence === 'once' ? Number(value.lunarYear) || Number(todayCtx.lunarYear) : Number(todayCtx.lunarYear);
                      const conv = lunarToSolar(ly, m, Number(value.dayOfMonth) || 1, Boolean(value.isLeapMonth));
                      if (conv) {
                        setViewYear(conv.year);
                        setViewMonth(conv.month);
                      }
                    }
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>
                      {isLunar ? LUNAR_MONTH_NAMES[m - 1] : isEn ? `Month ${m}` : `${m} 月`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(value.recurrence === 'monthly' ||
              value.recurrence === 'quarterly' ||
              value.recurrence === 'yearly' ||
              (value.recurrence === 'once' && isLunar)) && (
              <div>
                <label htmlFor="cal-day" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  {isLunar ? (isEn ? 'Lunar Day' : '农历日期') : isEn ? 'Day of Month' : '公历日期'}
                </label>
                <select
                  id="cal-day"
                  value={Math.min(isLunar ? 30 : 31, value.dayOfMonth || 1)}
                  onChange={(e) => update({ dayOfMonth: Number(e.target.value) })}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {Array.from({ length: isLunar ? 30 : 31 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {isLunar ? LUNAR_DAY_NAMES[d - 1] : isEn ? `Day ${d}` : `${d} 日`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {value.recurrence === 'weekly' && (
              <div className="sm:col-span-2 space-y-1.5">
                <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  {isEn ? 'Select Weekdays' : '每周提醒日'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((wd) => {
                    const active = (value.weekdays || [1]).includes(wd.num);
                    return (
                      <button
                        key={wd.num}
                        type="button"
                        onClick={() => toggleWeekday(wd.num)}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {isEn ? wd.en : wd.zh}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Reminder Time & Timezone */}
          <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
              <Clock className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>{isEn ? 'Reminder Time & Timezone' : '提醒时间与时区'}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                id="cal-time"
                aria-label={isEn ? 'Trigger Time' : '提醒时间'}
                type="time"
                value={value.timeOfDay || '09:00'}
                onChange={(e) => update({ timeOfDay: e.target.value || '09:00' })}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <select
                id="cal-timezone"
                aria-label={isEn ? 'Timezone' : '时区'}
                value={value.timezone || 'Asia/Shanghai'}
                onChange={(e) => update({ timezone: e.target.value })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {TIMEZONE_OPTIONS.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-1">
              {TIME_PRESETS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => update({ timeOfDay: t })}
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                    (value.timeOfDay || '09:00') === t
                      ? 'border-blue-600 bg-blue-50 font-semibold text-blue-700 dark:bg-blue-500/20 dark:text-blue-300'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {/* Advance Reminder Notice */}
          <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                <BellRing className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                {isEn ? 'Advance Reminder' : '提前提醒规则'}
              </span>
              <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <span>{isEn ? 'Custom:' : '自定义:'}</span>
                <input
                  id="cal-advance"
                  aria-label={isEn ? 'Advance Notice (days)' : '提前提醒天数'}
                  type="number"
                  min={0}
                  max={30}
                  value={value.advanceDays ?? 0}
                  onChange={(e) => update({ advanceDays: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })}
                  className="w-12 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-center font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <span>{isEn ? 'd' : '天'}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              {ADVANCE_PRESETS.map((p) => (
                <button
                  key={p.days}
                  type="button"
                  onClick={() => update({ advanceDays: p.days })}
                  className={`rounded border px-2 py-0.5 text-[11px] transition-colors ${
                    (value.advanceDays ?? 0) === p.days
                      ? 'border-amber-600 bg-amber-50 font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  {isEn ? p.en : p.zh}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Reminder payload */}
      <div className="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2 dark:border-slate-800">
        <div>
          <label htmlFor="cal-rem-title" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {isEn ? 'Reminder Title ({{trigger.title}})' : '提醒标题（输出变量 {{trigger.title}}）'}
          </label>
          <input
            id="cal-rem-title"
            type="text"
            value={value.reminderTitle || ''}
            onChange={(e) => update({ reminderTitle: e.target.value })}
            placeholder={isEn ? 'e.g. Mom Lunar Birthday' : '例如：母亲农历生日 / 季度域名续费'}
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
        <div>
          <label htmlFor="cal-rem-content" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {isEn ? 'Reminder Content ({{trigger.content}})' : '提醒内容（输出变量 {{trigger.content}}）'}
          </label>
          <input
            id="cal-rem-content"
            type="text"
            value={value.reminderContent || ''}
            onChange={(e) => update({ reminderContent: e.target.value })}
            placeholder={isEn ? 'Notes sent when reminder fires...' : '到达日程时推送的详细备注...'}
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {/* Live Next-5 Occurrences Preview */}
      <div
        data-testid="calendar-occurrences-preview"
        className="rounded-md border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
            <Clock className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            {isEn ? 'Next Scheduled Trigger Times' : '未来触发时间预览（公历 / 农历双历对照）'}
          </span>
          <span className="font-medium text-blue-700 dark:text-blue-400">{summaryText}</span>
        </div>

        {occurrences.length === 0 ? (
          <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-400">
            {isEn
              ? 'No upcoming occurrences (selected one-time date is in the past).'
              : '所选一次性日期或时间已过，请在日历中选择未来日期或调整时间。'}
          </p>
        ) : (
          <div className="mt-2.5 divide-y divide-slate-100 dark:divide-slate-800">
            {occurrences.map((occ, idx) => (
              <div
                key={occ.isoTime}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[11px] first:pt-0 last:pb-0"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-slate-400 tabular-nums">#{idx + 1}</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    {occ.isoTime.replace('T', ' ')}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {isEn ? occ.weekdayLabelEn : occ.weekdayLabelZh}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                  <span>{occ.lunarDateZh}</span>
                  {occ.festivalZh && (
                    <>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-semibold text-amber-700 dark:text-amber-400">{occ.festivalZh}</span>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
