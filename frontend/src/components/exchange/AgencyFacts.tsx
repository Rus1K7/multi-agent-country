import { useEffect, useState, type FormEvent } from 'react';
import {
  exchangeApi,
  type AgencyFact,
  type FactKind,
  type PlanChange,
  type PlanView,
} from '../../api/exchangeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { fieldLabel, fieldValue, isProject } from '../../lib/exchange';
import { FACT_HINTS, factFromText, factToText } from '../../lib/facts';
import { NumberField, SelectField, TextField } from '../fields';
import { Button, Card, CardHead } from '../ui';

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
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const key = useActionKey();
  const failure = useFormError(onError);

  useEffect(() => {
    if (planId === undefined) return;
    let active = true;
    exchangeApi
      .getPlan(planId)
      .then((next) => {
        if (!active) return;
        setPlan(next);
        setDraft({});
      })
      .catch((reason: unknown) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [planId, reload, onError]);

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

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!plan) return;
    setSaving(true);
    failure.clear();
    try {
      const reply = await exchangeApi.changePlan(plan.id, plan.revision, changes, key.current());
      key.reset();
      setSaved(reply.revision);
      onSaved();
    } catch (reason) {
      failure.report(reason);
    } finally {
      setSaving(false);
      setReload((value) => value + 1);
    }
  }

  function input(fact: AgencyFact, field: string, kind: FactKind) {
    const id = `${fact.object}/${field}`;
    const common = {
      label: fieldLabel(field),
      value: draft[id] ?? factToText(fact.editable[field], fact.values[field]),
      onValueChange: (value: string) => {
        key.reset();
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
    <Card>
      <CardHead
        title="Сведения вашего ведомства"
        subtitle={`План ${plan.id}, версия ${plan.revision}. Другие ведомства этих записей не видят. Правка создаёт новую версию плана, начатое согласование по прежней версии остановится.`}
      />
      <form onSubmit={(event) => void save(event)}>
        <div className="exchange-factlist">
          {plan.facts.map((fact) => (
            <section key={fact.object} className="exchange-fact">
              <h3>{fact.title}</h3>
              <p className="muted-text">
                {fact.projects.some(isProject) ? `${fact.projects.length > 1 ? 'Проекты' : 'Проект'} ${fact.projects.join(', ')} · ` : ''}
                {fact.source}
              </p>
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
              {Object.entries(fact.editable).map(([field, kind]) => input(fact, field, kind))}
            </section>
          ))}
        </div>
        {failure.error ? <p className="field-error" role="alert">{failure.error}</p> : null}
        {fields.length ? (
          <div className="card-footer-actions">
            <Button type="submit" disabled={disabled || saving || invalid || changes.length === 0}>
              {saving ? 'Сохраняем…' : 'Сохранить новую версию'}
            </Button>
            {saved ? (
              <span role="status">Создана версия {saved}. Минфин может начать согласование заново.</span>
            ) : null}
          </div>
        ) : null}
      </form>
    </Card>
  );
}
