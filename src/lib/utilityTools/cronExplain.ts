import { t, uiLanguage } from '../i18n';

export type CronExplainResult = { ok: true; summary: string; parts: string[] } | { ok: false; error: string };

const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function describeField(
  value: string,
  kind: 'minute' | 'hour' | 'dom' | 'month' | 'dow',
): string {
  const v = value.trim();
  if (v === '*') {
    if (kind === 'minute') return 'every minute';
    if (kind === 'hour') return 'every hour';
    if (kind === 'dom') return 'every day of the month';
    if (kind === 'month') return 'every month';
    return 'every day of the week';
  }
  if (v.startsWith('*/')) {
    const step = v.slice(2);
    if (kind === 'minute') return `every ${step} minutes`;
    if (kind === 'hour') return `every ${step} hours`;
    if (kind === 'dom') return `every ${step} days of the month`;
    if (kind === 'month') return `every ${step} months`;
    return `every ${step} days of the week`;
  }
  if (v.includes(',')) {
    const bits = v.split(',').map((b) => describeField(b, kind).replace(/^at /, '').replace(/^on /, ''));
    return bits.join(', ');
  }
  if (v.includes('-')) {
    const [a, b] = v.split('-');
    if (kind === 'dow') {
      const da = DOW[normalizeDow(Number(a))] ?? a;
      const db = DOW[normalizeDow(Number(b))] ?? b;
      return `${da}–${db}`;
    }
    if (kind === 'month') {
      const ma = MON[Number(a) - 1] ?? a;
      const mb = MON[Number(b) - 1] ?? b;
      return `${ma}–${mb}`;
    }
    return `${a}–${b}`;
  }
  if (kind === 'minute') return `at minute ${v}`;
  if (kind === 'hour') return `at hour ${v}`;
  if (kind === 'dom') return `on day-of-month ${v}`;
  if (kind === 'month') return `in ${MON[Number(v) - 1] ?? `month ${v}`}`;
  return `on ${DOW[normalizeDow(Number(v))] ?? `weekday ${v}`}`;
}

/** Sunday may be 0 or 7 in classic cron. */
function normalizeDow(n: number): number {
  return n === 7 ? 0 : n;
}

function isValidCronToken(tok: string, min: number, max: number): boolean {
  if (tok === '*') return true;
  if (/^\*\/\d+$/.test(tok)) {
    const step = Number(tok.slice(2));
    return Number.isInteger(step) && step >= 1 && step <= max;
  }
  if (tok.includes(',')) return tok.split(',').every((p) => isValidCronToken(p, min, max));
  if (tok.includes('-')) {
    const [a, b] = tok.split('-').map(Number);
    return (
      Number.isInteger(a) &&
      Number.isInteger(b) &&
      a! >= min &&
      b! <= max &&
      a! <= b!
    );
  }
  const n = Number(tok);
  return Number.isInteger(n) && n >= min && n <= max;
}

/**
 * Explain a classic 5-field cron (minute hour dom month dow).
 * Not a full Quartz/6-field parser — fails loud on unsupported shapes.
 */
export function explainCron(expression: string): CronExplainResult {
  const trimmed = expression.trim().replace(/\s+/g, ' ');
  if (!trimmed) return { ok: false, error: t('Enter a 5-field cron expression (e.g. 0 0 * * *).') };
  const parts = trimmed.split(' ');
  if (parts.length !== 5) {
    return { ok: false, error: t('Expected exactly 5 fields: minute hour day-of-month month day-of-week.') };
  }
  const [minute, hour, dom, month, dow] = parts as [string, string, string, string, string];
  if (!isValidCronToken(minute, 0, 59)) return { ok: false, error: t('Invalid minute field (0–59).') };
  if (!isValidCronToken(hour, 0, 23)) return { ok: false, error: t('Invalid hour field (0–23).') };
  if (!isValidCronToken(dom, 1, 31)) return { ok: false, error: t('Invalid day-of-month field (1–31).') };
  if (!isValidCronToken(month, 1, 12)) return { ok: false, error: t('Invalid month field (1–12).') };
  if (!isValidCronToken(dow, 0, 7)) return { ok: false, error: t('Invalid day-of-week field (0–7, Sunday=0 or 7).') };

  // Turkish is built as whole Turkish sentences, not from the English pieces (other word order and suffixes).
  if (uiLanguage === 'tr') return explainCronTurkish(minute, hour, dom, month, dow);

  // Special-case common “every day at midnight”
  if (minute === '0' && hour === '0' && dom === '*' && month === '*' && (dow === '*' || dow === '0-6')) {
    return {
      ok: true,
      summary: 'Every day at midnight (00:00).',
      parts: ['at minute 0', 'at hour 0', 'every day of the month', 'every month', 'every day of the week'],
    };
  }

  const described = [
    describeField(minute, 'minute'),
    describeField(hour, 'hour'),
    describeField(dom, 'dom'),
    describeField(month, 'month'),
    describeField(dow, 'dow'),
  ];

  // Friendly composition for */N * * * *
  let summary: string;
  if (minute.startsWith('*/') && hour === '*' && dom === '*' && month === '*' && dow === '*') {
    summary = `Every ${minute.slice(2)} minutes.`;
  } else if (minute === '0' && hour.startsWith('*/') && dom === '*' && month === '*' && dow === '*') {
    summary = `Every ${hour.slice(2)} hours, on the hour.`;
  } else if (dom !== '*' && dow !== '*') {
    summary = `Runs ${described.join('; ')}. Note: classic Vixie cron treats day-of-month and day-of-week as OR when both are restricted.`;
  } else {
    summary = `Runs ${described.join('; ')}.`;
  }

  return { ok: true, summary, parts: described };
}

// ---------------------------------------------------------------------------------------------------------------
// Turkish. The English path above stays as it is; this one says the same schedule in natural Turkish. The words
// here are Cadence's own (day and month names, units), so suffixes may follow them; numbers only take "." for
// ordinals ("5. dakika") and never a suffix.

type TrField = 'minute' | 'hour' | 'dom' | 'month' | 'dow';
type TrToken = { kind: 'star' } | { kind: 'step'; step: number } | { kind: 'set'; values: number[] };

const TR_RANGE: Record<TrField, readonly [number, number]> = {
  minute: [0, 59],
  hour: [0, 23],
  dom: [1, 31],
  month: [1, 12],
  dow: [0, 6],
};
const TR_DOW = ['pazar', 'pazartesi', 'salı', 'çarşamba', 'perşembe', 'cuma', 'cumartesi'];
/** "pazartesiden cumaya" */
const TR_DOW_FROM = ['pazardan', 'pazartesiden', 'salıdan', 'çarşambadan', 'perşembeden', 'cumadan', 'cumartesiden'];
const TR_DOW_TO = ['pazara', 'pazartesiye', 'salıya', 'çarşambaya', 'perşembeye', 'cumaya', 'cumartesiye'];
const TR_MON = ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık'];

function trValues(token: string, field: TrField): number[] {
  const [min, max] = TR_RANGE[field];
  const out = new Set<number>();
  for (const part of token.split(',')) {
    if (part === '*') {
      for (let v = min; v <= max; v++) out.add(v);
    } else if (part.startsWith('*/')) {
      const step = Number(part.slice(2));
      for (let v = min; v <= max; v += step) out.add(v);
    } else if (part.includes('-')) {
      const [a, b] = part.split('-').map(Number) as [number, number];
      for (let v = a; v <= b; v++) out.add(field === 'dow' ? normalizeDow(v) : v);
    } else {
      out.add(field === 'dow' ? normalizeDow(Number(part)) : Number(part));
    }
  }
  return [...out].sort((x, y) => x - y);
}

function trToken(token: string, field: TrField): TrToken {
  if (token === '*') return { kind: 'star' };
  if (/^\*\/\d+$/.test(token)) return { kind: 'step', step: Number(token.slice(2)) };
  const values = trValues(token, field);
  const [min, max] = TR_RANGE[field];
  // "0-6", "1-7" or "0,1,2,3,4,5,6" on weekdays: every day.
  if (values.length === max - min + 1) return { kind: 'star' };
  return { kind: 'set', values };
}

/** Runs of 3 or more consecutive values become one range: [[9, 17]], [[0], [15], [30]]. */
function trRuns(values: readonly number[]): number[][] {
  const runs: number[][] = [];
  let start = 0;
  for (let i = 1; i <= values.length; i++) {
    if (i < values.length && values[i] === values[i - 1]! + 1) continue;
    const run = values.slice(start, i);
    if (run.length >= 3) runs.push([run[0]!, run[run.length - 1]!]);
    else for (const v of run) runs.push([v]);
    start = i;
  }
  return runs;
}

/** "a", "a ve b", "a, b ve c". */
function trList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} ve ${items[items.length - 1]}`;
}

function trSetText(values: readonly number[], name: (v: number) => string): string {
  return trList(trRuns(values).map((r) => (r.length === 2 ? `${name(r[0]!)}–${name(r[1]!)}` : name(r[0]!))));
}

const trOrdinal = (v: number) => `${v}.`;
const trPad = (v: number) => String(v).padStart(2, '0');
const trMonth = (v: number) => TR_MON[v - 1] ?? String(v);
const trDay = (v: number) => TR_DOW[v] ?? String(v);

/** One line per field, for the list under the summary. */
function trFieldLine(field: TrField, token: TrToken): string {
  const label = { minute: 'Dakika', hour: 'Saat', dom: 'Ayın günü', month: 'Ay', dow: 'Haftanın günü' }[field];
  let value: string;
  if (token.kind === 'star') {
    value = { minute: 'her dakika', hour: 'her saat', dom: 'her gün', month: 'her ay', dow: 'her gün' }[field];
  } else if (token.kind === 'step') {
    const unit = { minute: 'dakikada', hour: 'saatte', dom: 'günde', month: 'ayda', dow: 'günde' }[field];
    value = `${token.step} ${unit} bir`;
  } else {
    value = trSetText(token.values, field === 'month' ? trMonth : field === 'dow' ? trDay : String);
  }
  return `${label}: ${value}`;
}

/** The minutes of an hour: "her saat başında", "saatin 15. ve 45. dakikalarında". */
function trMinutesOfHour(values: readonly number[], every: boolean): string {
  if (values.length === 1 && values[0] === 0) return every ? 'her saat başında' : 'saat başında';
  const owner = every ? 'her saatin' : 'saatin';
  const which = trSetText(values, trOrdinal);
  return values.length === 1 ? `${owner} ${which} dakikasında` : `${owner} ${which} dakikalarında`;
}

/** The hours a schedule runs in: "saat 9 ile 17 arasında", "saat 09:00–09:59 arasında", "şu saatlerde: 9, 12 ve 18". */
function trHourScope(values: readonly number[], wholeHour: boolean): string {
  const runs = trRuns(values);
  if (values.length === 1 && wholeHour) return `saat ${trPad(values[0]!)}:00–${trPad(values[0]!)}:59 arasında`;
  if (runs.length === 1 && runs[0]!.length === 2) return `saat ${runs[0]![0]} ile ${runs[0]![1]} arasında`;
  return `şu saatlerde: ${trSetText(values, String)}`;
}

function trTime(minute: TrToken, hour: TrToken): string {
  if (hour.kind === 'star') {
    if (minute.kind === 'star') return 'her dakika';
    if (minute.kind === 'step') return `${minute.step} dakikada bir`;
    return trMinutesOfHour(minute.values, true);
  }
  if (hour.kind === 'step') {
    if (minute.kind === 'set') return `${hour.step} saatte bir, ${trMinutesOfHour(minute.values, false)}`;
    const each = minute.kind === 'star' ? 'her dakika' : `${minute.step} dakikada bir`;
    return `${hour.step} saatte bir gelen saatlerde ${each}`;
  }
  if (minute.kind === 'set' && minute.values.length * hour.values.length <= 6) {
    const times: string[] = [];
    for (const h of hour.values) for (const m of minute.values) times.push(`${trPad(h)}:${trPad(m)}`);
    return `saat ${trList(times)}`;
  }
  if (minute.kind === 'set') return `${trHourScope(hour.values, false)} ${trMinutesOfHour(minute.values, true)}`;
  const each = minute.kind === 'star' ? 'her dakika' : `${minute.step} dakikada bir`;
  return `${trHourScope(hour.values, true)} ${each}`;
}

/** "ayın 1. günü", "ocak ayının 1. ile 7. günleri arasında", "ayın 1. gününden başlayarak 2 günde bir". */
function trDaysOfMonth(dom: TrToken & { kind: 'set' | 'step' }, owner: string): string {
  if (dom.kind === 'step') return `${owner} 1. gününden başlayarak ${dom.step} günde bir`;
  const runs = trRuns(dom.values);
  if (dom.values.length === 1) return `${owner} ${dom.values[0]}. günü`;
  if (runs.length === 1 && runs[0]!.length === 2) return `${owner} ${runs[0]![0]}. ile ${runs[0]![1]}. günleri arasında`;
  return `${owner} ${trSetText(dom.values, trOrdinal)} günleri`;
}

/** "her pazartesi", "pazartesiden cumaya her gün", "pazartesi, çarşamba ve cuma günleri". */
function trWeekdays(dow: TrToken & { kind: 'set' | 'step' }): string {
  if (dow.kind === 'step') return `pazardan başlayarak ${dow.step} günde bir`;
  const runs = trRuns(dow.values);
  if (dow.values.length === 1) return `her ${trDay(dow.values[0]!)}`;
  if (runs.length === 1 && runs[0]!.length === 2) {
    return `${TR_DOW_FROM[runs[0]![0]!]} ${TR_DOW_TO[runs[0]![1]!]} her gün`;
  }
  return `${trSetText(dow.values, trDay)} günleri`;
}

function trDays(dom: TrToken, month: TrToken, dow: TrToken, domAndDow: boolean): string {
  const monthNames = month.kind === 'set' ? trSetText(month.values, trMonth) : '';
  const lead = month.kind === 'step' ? `${month.step} ayda bir, ` : '';
  if (dom.kind !== 'star') {
    const owner =
      month.kind === 'set' ? (month.values.length === 1 ? `${monthNames} ayının` : `${monthNames} aylarının`) : 'ayın';
    const days = trDaysOfMonth(dom, owner);
    // Both fields set (even to "every day"): classic cron runs when either one matches.
    if (!domAndDow) return lead + days;
    return lead + `${days} ya da ${dow.kind === 'star' ? 'haftanın her günü' : trWeekdays(dow)}`;
  }
  const core = dow.kind === 'star' ? 'her gün' : trWeekdays(dow);
  if (month.kind === 'set') return `${monthNames} ${month.values.length === 1 ? 'ayında' : 'aylarında'} ${core}`;
  return lead + core;
}

function trSentence(text: string): string {
  return text.charAt(0).toLocaleUpperCase('tr') + text.slice(1);
}

function explainCronTurkish(minute: string, hour: string, dom: string, month: string, dow: string): CronExplainResult {
  const m = trToken(minute, 'minute');
  const h = trToken(hour, 'hour');
  const d = trToken(dom, 'dom');
  const mo = trToken(month, 'month');
  const w = trToken(dow, 'dow');
  const parts = [trFieldLine('minute', m), trFieldLine('hour', h), trFieldLine('dom', d), trFieldLine('month', mo), trFieldLine('dow', w)];
  const everyDay = d.kind === 'star' && mo.kind === 'star' && w.kind === 'star';

  let summary: string;
  if (everyDay && minute === '0' && hour === '0') summary = 'Her gün gece yarısı (00:00).';
  else if (everyDay && m.kind === 'step' && h.kind === 'star') summary = `${m.step} dakikada bir.`;
  else if (everyDay && minute === '0' && h.kind === 'step') summary = `${h.step} saatte bir, saat başında.`;
  else summary = trSentence(`${trDays(d, mo, w, dom !== '*' && dow !== '*')}, ${trTime(m, h)}.`);

  if (dom !== '*' && dow !== '*') {
    summary +=
      ' Not: Klasik Vixie cron, ayın günü ile haftanın günü birlikte kısıtlandığında bunlardan birinin tutmasını yeterli sayar.';
  }
  return { ok: true, summary, parts };
}
