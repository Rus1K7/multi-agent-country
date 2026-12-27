import { useId, useState, type FormEvent } from 'react';
import type { ProjectInput } from '../../api/exchangeClient';
import { formatVolume, projectVolumes } from '../../lib/projectVolumes';
import '../../insights.css';
import { formatNumber } from '../../lib/money';
import { NumberField, SelectField } from '../fields';
import { Button, Card, CardHead, Modal } from '../ui';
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
  const formId = useId();
  const [draft, setDraft] = useState<Draft | null>(null);
  const { plan, saving, save, error, touched, blocked } = usePlanEditor(planId, onSaved, onError);

  const projects = plan?.inputs?.projects;
  if (!plan) return <p role="status">Загружаем заявки…</p>;
  if (!projects) return <p>В этом плане нет заявок</p>;
  const locked = disabled || saving || blocked;
  const preview = projectVolumes(
    draft?.mode === 'parts' ? { min_pct: draft.min, step_pct: draft.step } : null,
  );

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
    const { value } = preview;
    if (!draft || locked || value === undefined) return;
    if (await save([{ object: `project:${draft.code}`, field: 'volume', value }])) setDraft(null);
  }

  return (
    <Card>
      <CardHead
        title="Заявки на отбор"
        subtitle="Цена и часы указаны за весь проект. При частичном запуске затраты, часы и эффект уменьшаются пропорционально объёму."
      />
      <div className="table-scroll">
        <table className="data-table preparation-list">
          <thead>
            <tr>
              <th scope="col">Заявка</th>
              <th scope="col">Цена, млн</th>
              <th scope="col">Часы</th>
              <th scope="col">Допустимый объём</th>
              <th scope="col">
                <span className="visually-hidden">Действия</span>
              </th>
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
                <td data-label="Допустимый объём">
                  <span>{volumeSummary(row.volume)}</span>
                </td>
                <td>
                  <Button variant="ghost" size="sm" disabled={locked} onClick={() => open(code, row)}>
                    Изменить объём
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {draft && (
        <Modal
          title={`${draft.code}. ${projects[draft.code]?.name}`}
          onClose={() => {
            if (!saving) setDraft(null);
          }}
          footer={
            <div className="volume-actions">
              <Button variant="ghost" onClick={() => setDraft(null)} disabled={saving}>
                Отмена
              </Button>
              <Button type="submit" form={formId} disabled={locked || preview.value === undefined}>
                {saving ? 'Сохраняем…' : 'Сохранить новую версию плана'}
              </Button>
            </div>
          }
        >
          <form className="volume-editor" id={formId} onSubmit={(event) => void submit(event)}>
            <SelectField
              label="Объём проекта"
              value={draft.mode}
              onValueChange={(mode) => edit({ mode })}
              disabled={locked}
              options={[
                { value: 'whole', label: 'Только целиком' },
                { value: 'parts', label: 'Можно частями' },
              ]}
            />
            {draft.mode === 'parts' && (
              <div className="volume-fields">
                <NumberField
                  label="Наименьший объём"
                  unit="%"
                  value={draft.min}
                  onValueChange={(value) => edit({ min: value })}
                  disabled={locked}
                  error={preview.minError}
                />
                <NumberField
                  label="Шаг"
                  unit="%"
                  value={draft.step}
                  onValueChange={(value) => edit({ step: value })}
                  disabled={locked}
                  error={preview.stepError}
                />
              </div>
            )}
            <div role="status" className="project-volume-preview">
              {preview.value && <VolumeSeries values={preview.values} />}
              {preview.value?.min_pct === '0' && <p>При минимуме 0 % первый объём равен шагу.</p>}
              <p>
                {draft.mode === 'parts'
                  ? `Минфин выберет один из объёмов или исключит проект ${draft.code} из плана.`
                  : `Минфин включит проект ${draft.code} целиком (100 %) или исключит его из плана.`}
              </p>
            </div>
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
          </form>
        </Modal>
      )}
      {!draft && error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}

function VolumeSeries({ values }: { values: number[] }) {
  const visible = values.length <= 12 ? values : [...values.slice(0, 5), null, ...values.slice(-2)];
  const last = values[values.length - 1];
  return (
    <>
      <strong>Допустимые объёмы · {values.length}</strong>
      <div className="volume-series">
        {visible.map((n) => (
          <span key={n ?? 'skip'}>{n === null ? '…' : formatVolume(n)}</span>
        ))}
      </div>
      {last < 100 && <p>Максимум при таком шаге — {formatVolume(last)}. Следующий шаг превысит 100 %.</p>}
    </>
  );
}

function volumeSummary(volume: ProjectInput['volume']) {
  if (!volume) return '100 % · целиком';
  const { values, value } = projectVolumes(volume);
  if (!value) return 'Проверьте объём';
  const first = values[0];
  const last = values[values.length - 1];
  const range = first === last ? formatVolume(first) : `${formatVolume(first)} – ${formatVolume(last)}`;
  return `${range} · шаг ${formatVolume(Number(value.step_pct))}`;
}

function costText(row: ProjectInput): string {
  const known = Object.values(row.nominal_cost)
    .filter((value): value is string => value !== null)
    .map(Number);
  if (known.length === 0) return 'нет сметы';
  const [low, high] = [Math.min(...known), Math.max(...known)];
  return low === high ? formatNumber(low) : `${formatNumber(low)}–${formatNumber(high)}`;
}
