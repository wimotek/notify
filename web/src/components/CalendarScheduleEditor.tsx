import React, { useMemo } from 'react';
import { Calendar, Clock } from 'lucide-react';
import type { CalendarRecurrence, CalendarScheduleConfig, CalendarSystem } from '../types/automation';
import type { Locale } from '../types/notify';
import {
  computeNextCalendarOccurrences,
  describeScheduleHuman,
  getTodayCalendarContext,
  LUNAR_DAY_NAMES,
  LUNAR_MONTH_NAMES,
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

export function CalendarScheduleEditor({ value, onChange, locale }: CalendarScheduleEditorProps) {
  const isEn = locale === 'en-US';
  const todayCtx = useMemo(() => getTodayCalendarContext(), []);

  const update = (patch: Partial<CalendarScheduleConfig>) => {
    onChange({ ...value, ...patch });
  };

  const occurrences = useMemo(() => computeNextCalendarOccurrences(value, 5), [value]);
  const summaryText = useMemo(() => describeScheduleHuman(value, isEn), [value, isEn]);

  const toggleWeekday = (wd: number) => {
    const prev = Array.isArray(value.weekdays) && value.weekdays.length > 0 ? value.weekdays : [1];
    const next = prev.includes(wd) ? prev.filter((d) => d !== wd) : [...prev, wd];
    update({ weekdays: next.length > 0 ? next : [wd] });
  };

  const isLunar = value.calendarSystem === 'lunar';
  const supportsCalendarChoice =
    value.recurrence === 'once' ||
    value.recurrence === 'monthly' ||
    value.recurrence === 'quarterly' ||
    value.recurrence === 'yearly';

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
          <Calendar className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <span>{isEn ? 'Calendar & Lunar Schedule' : '日历与农历周期设置'}</span>
        </div>
        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          <span>{isEn ? 'Today' : '今日'}</span>
          <span className="mx-1" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{String(todayCtx.solarDate)}</span>
          <span className="mx-1" aria-hidden="true">·</span>
          <span>{String(todayCtx.lunarDate)}</span>
        </div>
      </div>

      {/* Recurrence selector */}
      <div className="space-y-2">
        <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
          {isEn ? 'Recurrence Mode' : '提醒周期'}
        </span>
        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
          {RECURRENCE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => update({ recurrence: opt.value })}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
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

      {/* Solar / Lunar selector */}
      {supportsCalendarChoice && (
        <div className="flex flex-wrap items-center gap-4">
          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              {isEn ? 'Calendar System' : '历法模式'}
            </span>
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
              {(
                [
                  { id: 'solar', zh: '公历 (Solar)', en: 'Solar' },
                  { id: 'lunar', zh: '农历 (Chinese Lunar)', en: 'Chinese Lunar' },
                ] as Array<{ id: CalendarSystem; zh: string; en: string }>
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => update({ calendarSystem: c.id })}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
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

          {isLunar && (value.recurrence === 'yearly' || value.recurrence === 'once' || value.recurrence === 'monthly') && (
            <label className="mt-5 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={Boolean(value.isLeapMonth)}
                onChange={(e) => update({ isLeapMonth: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
              />
              <span>{isEn ? 'Include / Match Leap Month (闰月)' : '匹配农历闰月（若当年存在）'}</span>
            </label>
          )}
        </div>
      )}

      {/* Mode-specific date fields */}
      <div className="grid gap-3 sm:grid-cols-3">
        {value.recurrence === 'once' && !isLunar && (
          <div>
            <label htmlFor="cal-once-date" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              {isEn ? 'Trigger Date' : '触发公历日期'}
            </label>
            <input
              id="cal-once-date"
              type="date"
              value={value.onceDate || String(todayCtx.solarDate)}
              onChange={(e) => update({ onceDate: e.target.value })}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        )}

        {value.recurrence === 'once' && isLunar && (
          <div>
            <label htmlFor="cal-lunar-year" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              {isEn ? 'Lunar Year' : '农历年份'}
            </label>
            <input
              id="cal-lunar-year"
              type="number"
              min={2024}
              max={2099}
              value={value.lunarYear || Number(todayCtx.lunarYear)}
              onChange={(e) => update({ lunarYear: Number(e.target.value) || Number(todayCtx.lunarYear) })}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        )}

        {value.recurrence === 'daily' && (
          <div>
            <label htmlFor="cal-interval-days" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              {isEn ? 'Repeat Every N Days' : '每隔 N 天触发'}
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
          <div>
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
              onChange={(e) => update({ month: Number(e.target.value) })}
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

        <div>
          <label htmlFor="cal-time" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {isEn ? 'Trigger Time' : '提醒时间 (HH:mm)'}
          </label>
          <input
            id="cal-time"
            type="time"
            value={value.timeOfDay || '09:00'}
            onChange={(e) => update({ timeOfDay: e.target.value || '09:00' })}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <div>
          <label htmlFor="cal-advance" className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {isEn ? 'Advance Notice (days)' : '提前提醒天数'}
          </label>
          <input
            id="cal-advance"
            type="number"
            min={0}
            max={30}
            value={value.advanceDays ?? 0}
            onChange={(e) => update({ advanceDays: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {value.recurrence === 'weekly' && (
        <div className="space-y-1.5">
          <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {isEn ? 'Select Weekdays' : '选择每周触发日'}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((wd) => {
              const active = (value.weekdays || [1]).includes(wd.num);
              return (
                <button
                  key={wd.num}
                  type="button"
                  onClick={() => toggleWeekday(wd.num)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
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

      {/* Reminder payload */}
      <div className="grid gap-3 sm:grid-cols-2">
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
          <span className="font-medium text-slate-500 dark:text-slate-400">{summaryText}</span>
        </div>

        {occurrences.length === 0 ? (
          <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-400">
            {isEn
              ? 'No upcoming occurrences (selected one-time date is in the past).'
              : '所选一次性日期已过，请调整为未来日期。'}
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
