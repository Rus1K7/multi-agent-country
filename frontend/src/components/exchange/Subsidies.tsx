import { useState, type FormEvent } from 'react';
import type { SubsidyTerms } from '../../api/exchangeClient';
import { agencyName } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { NumberField, SelectField, TextField } from '../fields';
import { Button, Card, CardHead } from '../ui';
import { usePlanEditor } from './usePlanEditor';

const EMPTY = { code: 'SUB-1', cost: '', share: '20', region: 'SOUTH', source: 'S-EDU' };

/** Субсидии регионам. Условия входят в план, поэтому правка создаёт его новую версию. */
export function Subsidies({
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
  const [draft, setDraft] = useState<typeof EMPTY | null>(null);
  const { plan, saving, save, error, touched, blocked } = usePlanEditor(planId, onSaved, onError);

  if (!plan) return <p role="status">Загружаем субсидии…</p>;
  const known = Object.entries(plan.inputs?.subsidies ?? {});
  const locked = disabled || saving || blocked;

  async function send(code: string, terms: SubsidyTerms | null): Promise<void> {
    if (await save([{ object: `subsidy:${code}`, field: 'terms', value: terms }])) setDraft(null);
  }

  function edit(field: keyof typeof EMPTY): (value: string) => void {
    return (value) => {
      touched();
      setDraft((previous) => (previous ? { ...previous, [field]: value } : previous));
    };
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (!draft) return;
    void send(draft.code.trim().toUpperCase(), {
      full_cost: draft.cost.trim().replace(',', '.'),
      share_pct: Number(draft.share),
      region: draft.region,
      source_code: draft.source,
    });
  }

  return (
    <Card>
      <CardHead
        title="Субсидии регионам"
        subtitle="Регион подтверждает свою долю. Лимит проектов уменьшается только на федеральную часть."
        actions={
          draft ? undefined : (
            <Button variant="secondary" size="sm" onClick={() => setDraft(EMPTY)} disabled={locked}>
              Добавить субсидию
            </Button>
          )
        }
      />
      {known.length ? (
        <ul className="kg-links">
          {known.map(([code, terms]) => (
            <li key={code}>
              {code}. {agencyName(terms.region)}, {formatNumber(terms.full_cost)} млн, доля региона {terms.share_pct} %{' '}
              <Button variant="ghost" size="sm" onClick={() => void send(code, null)} disabled={locked}>
                Убрать
              </Button>
            </li>
          ))}
        </ul>
      ) : draft ? null : (
        <p className="muted-text">В плане пока нет субсидий</p>
      )}
      {draft ? (
        <form className="exchange-riskform" onSubmit={submit}>
          <div className="form-grid form-grid--3">
            <TextField label="Код" value={draft.code} onValueChange={edit('code')} disabled={locked} hint="Например, SUB-1" />
            <NumberField label="Полная стоимость" unit="млн" value={draft.cost} onValueChange={edit('cost')} disabled={locked} required />
            <NumberField label="Доля региона" unit="%" value={draft.share} onValueChange={edit('share')} disabled={locked} inputMode="numeric" />
            <SelectField label="Регион" value={draft.region} onValueChange={edit('region')} disabled={locked}
              options={['NORTH', 'SOUTH'].map((value) => ({ value, label: agencyName(value) }))} />
            <SelectField label="Источник" value={draft.source} onValueChange={edit('source')} disabled={locked}
              options={['S-EDU', 'S-HEALTH', 'S-SCIENCE'].map((value) => ({ value, label: value }))} />
          </div>
          <div className="card-footer-actions">
            <Button type="submit" disabled={locked || !draft.cost.trim() || !draft.code.trim()}>
              {saving ? 'Сохраняем…' : 'Сохранить новую версию плана'}
            </Button>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={saving}>Отмена</Button>
          </div>
        </form>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </Card>
  );
}
