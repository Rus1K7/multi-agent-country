import { useEffect, useState, type FormEvent } from 'react';
import type { AgencyFact, FactKind, PlanChange } from '../../api/exchangeClient';
import { fieldLabel, fieldValue, isProject } from '../../lib/exchange';
import { FACT_HINTS, factFromText, factToText } from '../../lib/facts';
import { NumberField, SelectField, TextField } from '../fields';
import { Button, Card, CardHead } from '../ui';
import { usePlanChanges } from './usePlanEditor';

/** Поля о будущем решении ЦБ: пустота здесь значит, что решения нет. */
const OPTIONAL = new Set(['next_rate_pct', 'announced', 'effective']);

/** Сведения ведомства в плане. Правка создаёт новую версию плана. */
export function AgencyFacts({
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
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<number | null>(null);
  const { plan, saving, save, error, blocked, touched } = usePlanChanges(
    planId,
    (revision) => {
      setSaved(revision);
      onSaved();
    },
    onError,
  );

  useEffect(() => {
    setDraft({});
    setSaved(null);
  }, [planId]);

  if (planId === undefined || !plan || plan.id !== planId || plan.facts.length === 0) return null;

  const fields = plan.facts.flatMap((fact) =>
    Object.entries(fact.editable).map(([field, kind]) => ({ fact, field, kind, id: `${fact.object}/${field}` })));
  const changes: PlanChange[] = [];
  let invalid = false;
  for (const { fact, field, kind, id } of fields) {
    if (draft[id] === undefined || draft[id] === factToText(fact.editable[field], fact.values[field])) continue;
    const value = factFromText(kind, draft[id]);
    if (value === undefined) invalid = true;
    else changes.push({ object: fact.object, field, value });
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (disabled || invalid) return;
    if (await save(changes)) setDraft({});
  }

  function input(fact: AgencyFact, field: string, kind: FactKind) {
    const id = `${fact.object}/${field}`;
    const common = {
      label: fieldLabel(field),
      value: draft[id] ?? factToText(fact.editable[field], fact.values[field]),
      onValueChange: (value: string) => {
        touched();
        setSaved(null);
        setDraft((previous) => ({ ...previous, [id]: value }));
      },
      disabled: disabled || saving,
    };
    if (kind === 'flag') {
      return (
        <SelectField
          key={field}
          {...common}
          options={[
            { value: '', label: 'нет сведений' },
            { value: 'yes', label: 'да' },
            { value: 'no', label: 'нет' },
          ]}
        />
      );
    }
    const wrong = factFromText(kind, common.value) === undefined;
    const hint = OPTIONAL.has(field) ? 'Пусто, если нового решения нет.' : FACT_HINTS[kind];
    if (kind === 'day') {
      return (
        <div className="field" key={field}>
          <label htmlFor={id} className="field-label">{common.label}</label>
          <div className="input-wrap">
            <input id={id} type="date" className="input" value={common.value} disabled={common.disabled}
              onChange={(event) => common.onValueChange(event.target.value)} />
          </div>
          <span className="field-hint">{hint}</span>
        </div>
      );
    }
    if (kind === 'list' || kind === 'series' || kind === 'scenarios') {
      return (
        <TextField key={field} {...common} hint={FACT_HINTS[kind]} error={wrong ? 'Проверьте значения.' : undefined} />
      );
    }
    return (
      <NumberField
        key={field}
        {...common}
        inputMode={kind === 'count' ? 'numeric' : 'decimal'}
        hint={hint}
        error={wrong ? (kind === 'count' ? 'Укажите целое число.' : 'Укажите число.') : undefined}
      />
    );
  }

  return (
    <Card className="agency-facts">
      <CardHead
        title="Сведения вашего ведомства"
        subtitle={`План № ${plan.id} · Версия ${plan.revision} · Доступно только вашему ведомству`}
      />
      <form onSubmit={(event) => void submit(event)}>
        <div className="exchange-factlist">
          {plan.facts.map((fact) => (
            <section key={fact.object} className="exchange-fact">
              <div className="fact-source">
                <h3>{fact.title}</h3>
                <p className="muted-text">
                  {fact.projects.some(isProject) ? `${fact.projects.length > 1 ? 'Проекты' : 'Проект'} ${fact.projects.join(', ')} · ` : ''}
                  {fact.source}
                </p>
              </div>
              <dl className="exchange-facts">
                {Object.entries(fact.values)
                  .filter(([name]) => !(name in fact.editable) && name !== 'territory')
                  .map(([name, value]) => (
                    <div key={name}>
                      <dt>{fieldLabel(name)}</dt>
                      <dd>{fieldValue(value)}</dd>
                    </div>
                  ))}
              </dl>
              <div className="fact-values">
                {Object.entries(fact.editable).map(([field, kind]) => input(fact, field, kind))}
              </div>
            </section>
          ))}
        </div>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        {fields.length ? (
          <div className="card-footer-actions">
            <Button type="submit" disabled={disabled || saving || blocked || invalid || changes.length === 0}>
              {saving ? 'Сохраняем…' : 'Сохранить новую версию'}
            </Button>
            {!saved && (
              <span className="muted-text">
                После сохранения Минфину нужно заново отправить план на согласование. Если текущее ещё идёт, оно остановится.
              </span>
            )}
            {saved ? (
              <span role="status">Создана версия {saved}. Минфин может начать согласование заново.</span>
            ) : null}
          </div>
        ) : null}
      </form>
    </Card>
  );
}
