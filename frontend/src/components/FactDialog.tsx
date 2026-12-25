import { useMemo, useState } from 'react';
import { ApiError, type Fact, type FactInput, type Run } from '../types';
import { useApp } from '../state/AppContext';
import { formatMoney, formatNumber, parseDecimal, round, sumNumbers } from '../lib/money';
import { formatDate } from '../lib/dates';
import { formatCount } from '../lib/units';
import { Button, InfoNote, Modal } from './ui';
import { DateField, NumberField, SelectField, TextField } from './fields';

function forecastFor(run: Run, indicator: FactInput['indicator'], scenario: string): number {
  if (indicator === 'service') {
    const increments = sumNumbers(
      run.result.selected.map((code) => {
        const project = run.snapshot.projects.find((entry) => entry.code === code);
        return project ? project.serviceIncrement : 0;
      }),
    );
    return round((parseDecimal(run.snapshot.service.base) || 0) + increments, 2);
  }
  if (run.result.effectByScenario[scenario] !== undefined) {
    return parseDecimal(run.result.effectByScenario[scenario]);
  }
  if (run.result.selected.length === 0) return 0;
  return Number.NaN;
}

export function FactDialog({
  run,
  initial,
  onClose,
  onSaved,
}: {
  run: Run;
  initial?: Partial<FactInput>;
  onClose: () => void;
  onSaved?: (run: Run, fact: Fact) => void;
}) {
  const { addFact } = useApp();
  const [indicator, setIndicator] = useState<FactInput['indicator']>(
    initial?.indicator ?? 'service',
  );
  const [scenario, setScenario] = useState(
    initial?.scenario ?? run.scenarioCodes[0] ?? 'S1',
  );
  const [territory, setTerritory] = useState(
    initial?.territory ?? run.snapshot.service.territory,
  );
  const [date, setDate] = useState(initial?.date ?? run.snapshot.service.date);
  const [value, setValue] = useState(initial?.value ?? '');
  const [source, setSource] = useState(initial?.source ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState<Fact | null>(null);

  const forecast = useMemo(
    () => forecastFor(run, indicator, scenario),
    [run, indicator, scenario],
  );
  const forecastValid = Number.isFinite(forecast);
  const unit = indicator === 'service' ? run.snapshot.service.unit : 'млн';
  const valueNumber = parseDecimal(value);
  const localDeviation =
    Number.isFinite(valueNumber) && forecastValid ? round(valueNumber - forecast, 2) : Number.NaN;

  function clearError(field: string): void {
    setErrors((previous) => {
      if (!(field in previous)) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
    setMessage(null);
  }

  async function submit(): Promise<void> {
    if (submitting) return;
    setSubmitting(true);
    setErrors({});
    setMessage(null);
    try {
      const response = await addFact(run.id, {
        indicator,
        scenario,
        territory,
        date,
        value,
        source,
      });
      setSaved(response.fact);
      onSaved?.(response.run, response.fact);
    } catch (caught) {
      if (caught instanceof ApiError) {
        const map: Record<string, string> = {};
        for (const entry of caught.errors) {
          map[entry.path] = entry.message;
        }
        setErrors(map);
        setMessage(caught.message);
      } else {
        setMessage(caught instanceof Error ? caught.message : 'Не удалось сохранить факт.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (saved) {
    return (
      <Modal
        title="Факт сохранён"
        kicker={`Расчёт № ${run.id} · ${saved.indicatorLabel}`}
        onClose={onClose}
        size="md"
        footer={
          <Button onClick={onClose}>Закрыть</Button>
        }
      >
        <InfoNote tone="success" title="Прогноз зафиксирован">
          Исходный прогноз сохранён отдельно от факта. Новый расчёт создаст отдельный запуск и не
          перезапишет эту запись.
        </InfoNote>
        <div className="fact-saved-grid">
          <div>
            <span>Прогноз</span>
            <strong>
              {saved.unit === 'млн'
                ? formatMoney(saved.forecast)
                : formatCount(Number(saved.forecast), saved.unit)}
            </strong>
          </div>
          <div>
            <span>Факт</span>
            <strong>
              {saved.unit === 'млн'
                ? formatMoney(saved.value)
                : formatCount(Number(saved.value), saved.unit)}
            </strong>
          </div>
          <div>
            <span>Отклонение</span>
            <strong className={Number(saved.deviation) < 0 ? 'text-danger' : 'text-positive'}>
              {saved.unit === 'млн'
                ? `${Number(saved.deviation) > 0 ? '+' : ''}${formatMoney(saved.deviation)}`
                : `${Number(saved.deviation) > 0 ? '+' : ''}${formatNumber(saved.deviation)}`}
            </strong>
          </div>
        </div>
        <p className="muted-text">
          {saved.indicatorLabel} · сценарий {saved.scenario} · {saved.territory} ·{' '}
          {formatDate(saved.date)} · источник: {saved.source}.
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      title="Внести факт"
      kicker={`Расчёт № ${run.id}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Отмена
          </Button>
          <Button onClick={() => void submit()} disabled={submitting}>
            {submitting ? 'Сохраняем…' : 'Сохранить факт'}
          </Button>
        </>
      }
    >
      <p className="dialog-text">
        Факт привязывается к запуску, показателю, сценарию, территории и дате. Исходный прогноз
        сохраняется рядом с фактом; отклонение считает сервер.
      </p>
      {message ? <InfoNote tone="danger">{message}</InfoNote> : null}
      <div className="forecast-preview">
        <span>Зафиксированный прогноз по запуску</span>
        <strong>
          {forecastValid
            ? indicator === 'service'
              ? formatCount(forecast, unit)
              : formatMoney(forecast)
            : '—'}
        </strong>
        <small>
          {indicator === 'service'
            ? `${run.snapshot.service.base} база + приросты выбранных проектов`
            : `Эффект выбранного набора в сценарии ${scenario}`}
        </small>
      </div>
      <div className="form-grid form-grid--2">
        <SelectField
          label="Показатель"
          value={indicator}
          onValueChange={(value) => {
            setIndicator(value === 'effect' ? 'effect' : 'service');
            clearError('indicator');
          }}
          options={[
            { value: 'service', label: 'Пациенты, получившие услугу' },
            { value: 'effect', label: 'Чистый эффект, млн' },
          ]}
          error={errors.indicator}
        />
        <SelectField
          label="Сценарий"
          value={scenario}
          onValueChange={(value) => {
            setScenario(value);
            clearError('scenario');
          }}
          options={run.scenarioCodes.map((code) => ({ value: code, label: code }))}
          error={errors.scenario}
        />
        <TextField
          label="Территория"
          value={territory}
          onValueChange={(value) => {
            setTerritory(value);
            clearError('territory');
          }}
          error={errors.territory}
        />
        <DateField
          label="Дата факта"
          value={date}
          onValueChange={(value) => {
            setDate(value);
            clearError('date');
          }}
          error={errors.date}
        />
        <NumberField
          label="Фактическое значение"
          value={value}
          onValueChange={(next) => {
            setValue(next);
            clearError('value');
          }}
          unit={unit}
          error={errors.value}
          hint={Number.isFinite(localDeviation) && value ? `Предварительное отклонение: ${localDeviation > 0 ? '+' : ''}${formatNumber(localDeviation)}` : undefined}
          required
        />
        <TextField
          label="Источник"
          value={source}
          onValueChange={(next) => {
            setSource(next);
            clearError('source');
          }}
          hint="Реестр, выписка, акт или другой подтверждённый источник."
          error={errors.source}
          required
        />
      </div>
    </Modal>
  );
}
