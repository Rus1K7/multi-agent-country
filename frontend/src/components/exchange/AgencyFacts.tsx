import { useEffect, useState, type FormEvent } from 'react';
import {
  exchangeApi,
  type AgencyFact,
  type FactValue,
  type PlanChange,
  type PlanView,
} from '../../api/exchangeClient';
import { parseList, useActionKey, useFormError } from '../../lib/actions';
import { fieldLabel, fieldValue } from '../../lib/exchange';
import { parseDecimal } from '../../lib/money';
import { NumberField, SelectField, TextField } from '../fields';
import { Button, Card, CardHead } from '../ui';

function toText(value: AgencyFact['values'][string]): string {
  if (value === null) return '';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

/** undefined — введено неверно, null — сведений нет. */
function fromText(kind: string, text: string): FactValue | undefined {
  if (kind === 'list') return text.trim() ? parseList(text) : null;
  if (!text.trim()) return null;
  if (kind === 'flag') return text === 'yes';
  const value = parseDecimal(text);
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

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
    if (draft[id] === undefined || draft[id] === toText(fact.values[field])) continue;
    const value = fromText(kind, draft[id]);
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

  function input(fact: AgencyFact, field: string, kind: string) {
    const id = `${fact.object}/${field}`;
    const common = {
      label: fieldLabel(field),
      value: draft[id] ?? toText(fact.values[field]),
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
    if (kind === 'list') {
      return <TextField key={field} {...common} hint="Через запятую. Пустое поле — перечня нет." />;
    }
    return (
      <NumberField
        key={field}
        {...common}
        inputMode="numeric"
        hint="Пустое поле — сведений нет."
        error={fromText(kind, common.value) === undefined ? 'Укажите целое число.' : undefined}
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
                {fact.projects.length ? `${fact.projects.length > 1 ? 'Проекты' : 'Проект'} ${fact.projects.join(', ')} · ` : ''}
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
