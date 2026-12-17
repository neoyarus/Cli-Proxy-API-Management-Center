import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useNow } from '@/hooks/useNow';
import type { ManualCooldownRequest } from '@/services/api/authFiles';
import type { AuthFileItem } from '@/types';
import {
  MAX_COOLDOWN_DAYS,
  cooldownChoices,
  cooldownProblem,
  cooldownRequest,
  customLengthSeconds,
  localDateTimeMs,
  toLocalDateTimeValue,
  untilRequest,
  type CustomLength,
} from '../cooldownChoices';
import styles from './AuthFileCooldownDialog.module.scss';

export type AuthFileCooldownDialogProps = {
  open: boolean;
  file: AuthFileItem;
  busy: boolean;
  onConfirm: (pause: ManualCooldownRequest) => void;
  onClose: () => void;
};

const CUSTOM_LENGTH = 'custom-length';
const UNTIL_DATE = 'until-date';
const LENGTH_FIELDS = [
  ['days', 'auth_files.manual_cooldown_unit_days', 999],
  ['hours', 'auth_files.manual_cooldown_unit_hours', 999],
  ['minutes', 'auth_files.manual_cooldown_unit_minutes', 9999],
] as const;

export function AuthFileCooldownDialog({
  open,
  file,
  busy,
  onConfirm,
  onClose,
}: AuthFileCooldownDialogProps) {
  const { t, i18n } = useTranslation();
  const name = useId();
  const problemId = useId();
  const now = useNow(open);
  // Recomputed when the dialog opens so the offered end times start from now.
  const choices = useMemo(() => (open ? cooldownChoices(file) : []), [file, open]);
  const [selectedId, setSelectedId] = useState<string>('hours-1');
  const [length, setLength] = useState<CustomLength>({ days: '', hours: '', minutes: '' });
  // Starts a day out, on the hour.
  const [untilDate, setUntilDate] = useState(() =>
    toLocalDateTimeValue(Math.ceil((now + 86_400_000) / 3_600_000) * 3_600_000)
  );

  const lengthSeconds = customLengthSeconds(length);
  const lengthUntilMs = lengthSeconds === null ? null : now + lengthSeconds * 1000;
  const dateUntilMs = localDateTimeMs(untilDate);
  const fixed = choices.find((choice) => choice.id === selectedId);

  let untilMs: number | null = null;
  let request: ManualCooldownRequest | null = null;
  if (selectedId === CUSTOM_LENGTH) {
    untilMs = lengthUntilMs;
    // A length is sent as a duration so the proxy's clock decides when it ends.
    if (lengthSeconds !== null) request = { durationSeconds: lengthSeconds };
  } else if (selectedId === UNTIL_DATE) {
    untilMs = dateUntilMs;
    if (dateUntilMs !== null) request = untilRequest(dateUntilMs);
  } else {
    const choice = fixed ?? choices[0];
    if (choice && choice.untilMs !== null) {
      untilMs = choice.untilMs;
      request = cooldownRequest({ ...choice, untilMs: choice.untilMs });
    }
  }
  const problem = untilMs === null ? null : cooldownProblem(untilMs, now);
  const customSelected = selectedId === CUSTOM_LENGTH || selectedId === UNTIL_DATE;
  const canConfirm = request !== null && problem === null;

  const formatTime = (ms: number) =>
    new Date(ms).toLocaleString(i18n.resolvedLanguage, {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  const formatDateTime = (ms: number) =>
    new Date(ms).toLocaleString(i18n.resolvedLanguage, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  const selectedRadio = fixed?.id ?? (customSelected ? selectedId : choices[0]?.id);

  return (
    <Modal
      open={open}
      title={t('auth_files.manual_cooldown_title', { name: file.note || file.name })}
      onClose={onClose}
      closeDisabled={busy}
      width={440}
      footer={
        <div className={styles.actions}>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            disabled={!canConfirm}
            onClick={() => canConfirm && request && onConfirm(request)}
          >
            {t('auth_files.manual_cooldown_confirm')}
          </Button>
        </div>
      }
    >
      <fieldset className={styles.choices}>
        {choices.map((choice) => (
          <label
            key={choice.id}
            className={`${styles.choice} ${choice.untilMs === null ? styles.unavailable : ''}`}
          >
            <input
              type="radio"
              name={name}
              value={choice.id}
              checked={selectedRadio === choice.id}
              disabled={choice.untilMs === null}
              onChange={() => setSelectedId(choice.id)}
            />
            <span>{t(choice.labelKey, choice.labelOptions)}</span>
            <span className={styles.when}>
              {choice.untilMs !== null
                ? formatTime(choice.untilMs)
                : t(choice.missingKey ?? 'auth_files.manual_cooldown_reset_unknown')}
            </span>
          </label>
        ))}

        <div className={`${styles.choice} ${styles.custom}`}>
          <label className={styles.customHead}>
            <input
              type="radio"
              name={name}
              value={CUSTOM_LENGTH}
              checked={selectedRadio === CUSTOM_LENGTH}
              onChange={() => setSelectedId(CUSTOM_LENGTH)}
            />
            <span>{t('auth_files.manual_cooldown_custom_length')}</span>
            <span className={styles.when}>
              {lengthUntilMs !== null ? formatDateTime(lengthUntilMs) : '—'}
            </span>
          </label>
          <div className={styles.fields}>
            {LENGTH_FIELDS.map(([key, unitKey, max]) => (
              <label key={key} className={styles.lengthField}>
                <input
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={max}
                  step={1}
                  placeholder="0"
                  value={length[key]}
                  aria-describedby={selectedId === CUSTOM_LENGTH && problem ? problemId : undefined}
                  onFocus={() => setSelectedId(CUSTOM_LENGTH)}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSelectedId(CUSTOM_LENGTH);
                    setLength((current) => ({ ...current, [key]: value }));
                  }}
                />
                <span>{t(unitKey)}</span>
              </label>
            ))}
          </div>
        </div>

        <div className={`${styles.choice} ${styles.custom}`}>
          <label className={styles.customHead}>
            <input
              type="radio"
              name={name}
              value={UNTIL_DATE}
              checked={selectedRadio === UNTIL_DATE}
              onChange={() => setSelectedId(UNTIL_DATE)}
            />
            <span>{t('auth_files.manual_cooldown_until_date')}</span>
          </label>
          <div className={styles.fields}>
            <input
              className={`input ${styles.dateField}`}
              type="datetime-local"
              aria-label={t('auth_files.manual_cooldown_until_date')}
              min={toLocalDateTimeValue(now)}
              max={toLocalDateTimeValue(now + MAX_COOLDOWN_DAYS * 86_400_000)}
              value={untilDate}
              aria-describedby={selectedId === UNTIL_DATE && problem ? problemId : undefined}
              onFocus={() => setSelectedId(UNTIL_DATE)}
              onChange={(event) => {
                setSelectedId(UNTIL_DATE);
                setUntilDate(event.target.value);
              }}
            />
          </div>
        </div>
      </fieldset>
      {customSelected && problem && (
        <p id={problemId} className={styles.problem} role="alert">
          {problem === 'past'
            ? t('auth_files.manual_cooldown_error_past')
            : t('auth_files.manual_cooldown_error_too_long', { days: MAX_COOLDOWN_DAYS })}
        </p>
      )}
    </Modal>
  );
}
