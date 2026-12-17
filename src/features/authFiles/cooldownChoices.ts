/**
 * Pause lengths offered when cooling a credential down by hand. React- and style-free
 * so tests can import it.
 */
import type { ManualCooldownRequest } from '@/services/api/authFiles';
import type { AuthFileItem } from '@/types';
import { readClaudeHeaderSnapshot } from '@/features/quota/providers/claude/data';

const HOUR_OPTIONS = [1, 3, 5, 12, 24] as const;

export type CooldownChoice = {
  id: string;
  labelKey: string;
  labelOptions?: Record<string, unknown>;
  /** End time, used for the request and shown beside the label. */
  untilMs: number;
};

/**
 * Fixed hours, plus the next 5-hour and weekly resets when the proxy has seen them in
 * Claude's rate-limit headers.
 */
export function cooldownChoices(file: AuthFileItem, nowMs: number = Date.now()): CooldownChoice[] {
  const choices: CooldownChoice[] = HOUR_OPTIONS.map((hours) => ({
    id: `hours-${hours}`,
    labelKey: 'auth_files.manual_cooldown_hours',
    labelOptions: { count: hours },
    untilMs: nowMs + hours * 3_600_000,
  }));
  const snapshot = readClaudeHeaderSnapshot(file, nowMs);
  for (const [key, labelKey] of [
    ['five_hour', 'auth_files.manual_cooldown_until_5h_reset'],
    ['seven_day', 'auth_files.manual_cooldown_until_weekly_reset'],
  ] as const) {
    const resetsAt = snapshot?.payload[key]?.resets_at;
    const untilMs = resetsAt ? Date.parse(resetsAt) : NaN;
    if (Number.isFinite(untilMs) && untilMs > nowMs) {
      choices.push({ id: key, labelKey, untilMs });
    }
  }
  return choices;
}

/** The API request for a pause ending at untilMs, as RFC 3339 without milliseconds. */
export const untilRequest = (untilMs: number): ManualCooldownRequest => ({
  until: new Date(untilMs).toISOString().replace(/\.\d{3}Z$/, 'Z'),
});

/** The API request for a choice. */
export const cooldownRequest = (choice: CooldownChoice): ManualCooldownRequest =>
  untilRequest(choice.untilMs);

/** The longest pause the proxy accepts (coreauth.MaxManualCooldown). */
export const MAX_COOLDOWN_DAYS = 31;
const MAX_COOLDOWN_MS = MAX_COOLDOWN_DAYS * 86_400_000;

export type CustomLength = { days: string; hours: string; minutes: string };

/**
 * Seconds in a typed length. Empty fields count as zero; null when a field is not a
 * whole non-negative number or the total is zero.
 */
export function customLengthSeconds(length: CustomLength): number | null {
  let total = 0;
  for (const [raw, unit] of [
    [length.days, 86_400],
    [length.hours, 3_600],
    [length.minutes, 60],
  ] as const) {
    const text = raw.trim();
    if (text === '') continue;
    if (!/^\d+$/.test(text)) return null;
    total += Number(text) * unit;
  }
  return total > 0 ? total : null;
}

/** The instant a `datetime-local` value names in the browser's time zone, or null. */
export function localDateTimeMs(value: string): number | null {
  // Without an offset, a date-time string is parsed as local time.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** A `datetime-local` value (minute precision, local time) for an instant. */
export function toLocalDateTimeValue(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

export type CooldownProblem = 'past' | 'too_long';

/** Why the proxy would reject a pause ending at untilMs, or null when it is fine. */
export function cooldownProblem(
  untilMs: number,
  nowMs: number = Date.now()
): CooldownProblem | null {
  if (untilMs <= nowMs) return 'past';
  if (untilMs - nowMs > MAX_COOLDOWN_MS) return 'too_long';
  return null;
}
