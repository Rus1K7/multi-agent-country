import { useEffect, useState, type FormEvent } from 'react';
import { exchangeApi, type PlanView, type SubsidyTerms } from '../../api/exchangeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { agencyName } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { NumberField, SelectField, TextField } from '../fields';
import { Button, Card, CardHead } from '../ui';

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
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [draft, setDraft] = useState<typeof EMPTY | null>(null);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const key = useActionKey();
  const failure = useFormError(onError);

  useEffect(() => {
    if (planId === undefined) return;
    let active = true;
    exchangeApi
      .getPlan(planId)
      .then((next) => {
        if (active) setPlan(next);
      })
      .catch((reason: unknown) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [planId, reload, onError]);

  if (planId === undefined || !plan || plan.id !== planId) return null;
  const known = Object.entries(plan.inputs?.subsidies ?? {});
  const locked = disabled || saving;

  async function send(code: string, terms: SubsidyTerms | null): Promise<void> {
    setSaving(true);
    failure.clear();
    try {
      // Версию могли изменить в соседнем разделе, поэтому берём текущую.
      const { revision } = await exchangeApi.getPlan(planId!);
      await exchangeApi.changePlan(planId!, revision, [{ object: `subsidy:${code}`, field: 'terms', value: terms }], key.current());
      key.reset();
      setDraft(null);
      onSaved();
    } catch (reason) {
      failure.report(reason);
    } finally {
      setSaving(false);
      setReload((value) => value + 1);
    }
  }

  function edit(field: keyof typeof EMPTY): (value: string) => void {
    return (value) => {
      key.reset();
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
        subtitle="Казначейство спросит у региона его долю. Разрешённая федеральная часть вычитается из лимита проектов один раз."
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
        <p className="muted-text">Субсидий в плане нет.</p>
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
      {failure.error ? <p className="field-error" role="alert">{failure.error}</p> : null}
    </Card>
  );
}
