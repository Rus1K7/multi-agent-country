import { useState, type FormEvent } from 'react';
import type { ProjectInput } from '../../api/exchangeClient';
import { moneyFromText } from '../../lib/facts';
import { formatNumber } from '../../lib/money';
import { NumberField, SelectField } from '../fields';
import { Button, Card, CardHead } from '../ui';
import { usePlanEditor } from './usePlanEditor';

interface Draft {
  code: string;
  mode: string;
  min: string;
  step: string;
}

/** Заявки на отбор: целиком или частями. */
export function ProjectsCard({
  planId,
  disabled,
  onSaved,
  onError,
}: {
  planId?: number;
  disabled: boolean;
  onSaved: () => void;
  onError: (reason: unknown) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const { plan, saving, save, error, touched, blocked } = usePlanEditor(planId, onSaved, onError);

  const projects = plan?.inputs?.projects;
  if(!plan)return <p role="status">Загружаем заявки…</p>;
  if (!projects) return <p>В этом плане нет заявок</p>;
  const locked = disabled || saving || blocked;
  const min = draft ? moneyFromText(draft.min) : undefined;
  const step = draft ? moneyFromText(draft.step) : undefined;
  const ready = draft?.mode === 'whole' || (min !== undefined && step !== undefined);

  function edit(patch: Partial<Draft>): void {
    touched();
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous));
  }

  function open(code: string, row: ProjectInput): void {
    touched();
    setDraft({
      code,
      mode: row.volume ? 'parts' : 'whole',
      min: row.volume?.min_pct.replace('.', ',') ?? '20',
      step: row.volume?.step_pct.replace('.', ',') ?? '5',
    });
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!draft || !ready) return;
    const value = draft.mode === 'whole' ? null : { min_pct: min!, step_pct: step! };
    if (await save([{ object: `project:${draft.code}`, field: 'volume', value }])) setDraft(null);
  }

  return (
    <Card>
      <CardHead
        title="Заявки на отбор"
        subtitle="При частичном запуске цена, часы и результат меняются пропорционально объёму"
      />
      {!draft && <div className="table-scroll">
        <table className="data-table preparation-list">
          <thead>
            <tr>
              <th scope="col">Заявка</th>
              <th scope="col">Цена, млн</th>
              <th scope="col">Часы</th>
              <th scope="col">Объём</th>
              <th scope="col"><span className="visually-hidden">Действия</span></th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(projects).map(([code, row]) => (
              <tr key={code}>
                <th scope="row">
                  {code}. {row.name}
                  <div className="muted-text">{row.agency}</div>
                </th>
                <td data-label="Цена, млн">{costText(row)}</td>
                <td data-label="Часы">{formatNumber(row.hours)}</td>
                <td data-label="Объём">
                  {row.volume
                    ? `От ${formatNumber(row.volume.min_pct)} %, шаг ${formatNumber(row.volume.step_pct)} %`
                    : 'Только целиком'}
                </td>
                <td>
                  <Button variant="ghost" size="sm" disabled={locked} onClick={() => open(code, row)}>Изменить объём</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
      {draft ? (
        <form className="exchange-riskform" onSubmit={(event) => void submit(event)}><h3>{draft.code} · {projects[draft.code]?.name}</h3>
          <div className="form-grid form-grid--3">
            <SelectField label="Объём проекта" value={draft.mode} onValueChange={(mode) => edit({ mode })} disabled={locked}
              options={[{ value: 'whole', label: 'Только целиком' }, { value: 'parts', label: 'Можно частями' }]} />
            {draft.mode === 'parts' ? (
              <>
                <NumberField label="Наименьший объём" unit="%" value={draft.min} onValueChange={(value) => edit({ min: value })} disabled={locked}
                  error={min === undefined ? 'Укажите число.' : undefined} />
                <NumberField label="Шаг" unit="%" value={draft.step} onValueChange={(value) => edit({ step: value })} disabled={locked}
                  error={step === undefined ? 'Укажите число.' : undefined} />
              </>
            ) : null}
          </div>
          <div className="card-footer-actions">
            <Button type="submit" disabled={locked || !ready}>{saving ? 'Сохраняем…' : 'Сохранить новую версию плана'}</Button>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={saving}>Отмена</Button>
          </div>
        </form>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </Card>
  );
}

function costText(row: ProjectInput): string {
  const known = Object.values(row.nominal_cost).filter((value): value is string => value !== null).map(Number);
  if (known.length === 0) return 'нет сметы';
  const [low, high] = [Math.min(...known), Math.max(...known)];
  return low === high ? formatNumber(low) : `${formatNumber(low)}–${formatNumber(high)}`;
}
