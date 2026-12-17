/**
 * Pause lengths offered when cooling a credential down by hand. React- and style-free
 * so tests can import it.
 */
import type { ManualCooldownRequest } from '@/services/api/authFiles';
import type { AuthFileItem } from '@/types';
import { isClaudeFile } from '@/utils/quota';

const HOUR_OPTIONS = [1, 3, 5, 12, 24] as const;
const WEEK_MS = 7 * 86_400_000;

export type CooldownChoice = {
  id: string;
  labelKey: string;
  labelOptions?: Record<string, unknown>;
  /** End time, used for the request and shown beside the label; null when unknown. */
  untilMs: number | null;
  /** Why untilMs is null, shown in place of the time. */
  missingKey?: string;
};

/** A reset time from Claude's rate-limit headers in the auth file's quota snapshot. */
function claudeResetMs(file: AuthFileItem, window: '5h' | '7d'): number | null {
  const quota = (file as Record<string, unknown>).quota as { signals?: unknown } | undefined;
  const signals = quota?.signals;
  if (!signals || typeof signals !== 'object') return null;
  const name = `anthropic-ratelimit-unified-${window}-reset`;
  for (const [key, value] of Object.entries(signals as Record<string, unknown>)) {
    if (key.toLowerCase() !== name) continue;
    const seconds = typeof value === 'number' ? value : Number(String(value).trim());
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
  }
  return null;
}

/**
 * Fixed hours and, for Claude credentials, the next 5-hour and weekly resets from the
 * rate-limit headers the proxy last saw. The weekly reset is a fixed slot per account,
 * so a past one moves forward by whole weeks. The 5-hour window only starts with the
 * next request, so once its reset has passed there is no 5-hour reset to wait for.
 */
export function cooldownChoices(file: AuthFileItem, nowMs: number = Date.now()): CooldownChoice[] {
  const choices: CooldownChoice[] = HOUR_OPTIONS.map((hours) => ({
    id: `hours-${hours}`,
    labelKey: 'auth_files.manual_cooldown_hours',
    labelOptions: { count: hours },
    untilMs: nowMs + hours * 3_600_000,
  }));
  if (!isClaudeFile(file)) return choices;

  const fiveHour = claudeResetMs(file, '5h');
  choices.push({
    id: 'five_hour',
    labelKey: 'auth_files.manual_cooldown_until_5h_reset',
    ...(fiveHour === null
      ? { untilMs: null, missingKey: 'auth_files.manual_cooldown_reset_unknown' }
      : fiveHour > nowMs
        ? { untilMs: fiveHour }
        : { untilMs: null, missingKey: 'auth_files.manual_cooldown_reset_5h_idle' }),
  });

  let weekly = claudeResetMs(file, '7d');
  if (weekly !== null && weekly <= nowMs) {
    weekly += (Math.floor((nowMs - weekly) / WEEK_MS) + 1) * WEEK_MS;
  }
  choices.push({
    id: 'seven_day',
    labelKey: 'auth_files.manual_cooldown_until_weekly_reset',
    ...(weekly === null
      ? { untilMs: null, missingKey: 'auth_files.manual_cooldown_reset_unknown' }
      : { untilMs: weekly }),
  });
  return choices;
}

/** The API request for a pause ending at untilMs, as RFC 3339 without milliseconds. */
export const untilRequest = (untilMs: number): ManualCooldownRequest => ({
  until: new Date(untilMs).toISOString().replace(/\.\d{3}Z$/, 'Z'),
});

/** The API request for a choice with a known end time. */
export const cooldownRequest = (
  choice: CooldownChoice & { untilMs: number }
): ManualCooldownRequest => untilRequest(choice.untilMs);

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
