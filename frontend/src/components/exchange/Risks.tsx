import { useEffect, useState, type FormEvent } from 'react';
import { exchangeApi, type RiskCard, type RiskInput, type RiskList } from '../../api/exchangeClient';
import { parseList, useActionKey, useFormError } from '../../lib/actions';
import { NEXT_STEPS, REACTIONS, agencyName } from '../../lib/exchange';
import { CheckboxField, NumberField, SelectField, TextAreaField, TextField } from '../fields';
import { Badge, Button, Card, CardHead } from '../ui';

const CATEGORIES = ['кадровый', 'технологический', 'инфраструктурный', 'спрос', 'ликвидность', 'финансовый'];

const EMPTY: RiskInput = {
  code: '',
  event: '',
  category: CATEGORIES[0],
  cause: null,
  consequence: null,
  project_code: null,
  territory: 'NG',
  probability_pct: null,
  probability_basis: null,
  impact_class: null,
  threatens_guarantee: false,
  stress_damages: [],
  owner_name: null,
  measure: null,
  review_date: null,
  residual: null,
  shared_summary: null,
};

function score(risk: { score: number | null; reaction: string }) {
  const { label, tone } = REACTIONS[risk.reaction];
  return <Badge tone={tone}>{risk.score === null ? label : `${risk.score} · ${label}`}</Badge>;
}

export function Risks({ disabled, onError }: { disabled: boolean; onError: (reason: unknown) => void }) {
  const [list, setList] = useState<RiskList | null>(null);
  const [editing, setEditing] = useState<{ risk: RiskInput; version: number } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    exchangeApi
      .listRisks()
      .then((next) => {
        if (active) setList(next);
      })
      .catch((reason: unknown) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [reload, onError]);

  if (!list) return null;

  function open(card: RiskCard): void {
    const { version, updated_at: _updatedAt, assessment: _assessment, ...risk } = card;
    setEditing({ risk, version });
  }

  return (
    <Card className="risk-register">
      <CardHead
        title="Риски ведомства"
        subtitle={`${list.method.name}. Баллы показывают срочность реакции и в расчёт бюджета не входят.`}
        actions={editing ? undefined : (
          <Button variant="secondary" size="sm" onClick={() => setEditing({ risk: EMPTY, version: 0 })} disabled={disabled}>
            Добавить риск
          </Button>
        )}
      />
      {editing ? (
        <RiskForm
          key={`${editing.risk.code}-${editing.version}`}
          initial={editing.risk}
          version={editing.version}
          disabled={disabled}
          onError={onError}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setReload((value) => value + 1);
          }}
        />
      ) : null}
      {!editing && list.items.length ? (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Риск</th>
                <th scope="col">Оценка</th>
                <th scope="col">Мера и срок</th>
                <th scope="col">Что дальше</th>
                <th scope="col"><span className="visually-hidden">Действия</span></th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((risk) => (
                <tr key={risk.code}>
                  <th scope="row">
                    {risk.event}
                    <div className="muted-text">
                      {risk.code} · {risk.category}{risk.project_code ? ` · проект ${risk.project_code}` : ''}
                    </div>
                  </th>
                  <td data-label="Оценка" className="exchange-score">{score(risk.assessment)}</td>
                  <td data-label="Мера и срок">
                    {risk.measure ?? '—'}
                    {risk.owner_name || risk.review_date ? <div className="muted-text">{[risk.owner_name, risk.review_date && `до ${risk.review_date.split('-').reverse().join('.')}`].filter(Boolean).join(' · ')}</div> : null}
                  </td>
                  <td data-label="Что дальше">
                    {NEXT_STEPS[risk.assessment.next_step]}
                    {risk.assessment.check_required ? <div>Угроза гарантии: проверка обязательна.</div> : null}
                  </td>
                  <td>
                    <Button variant="ghost" size="sm" onClick={() => open(risk)} disabled={disabled}>
                      Изменить
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : editing ? null : (
        <p className="muted-text">Рисков пока нет.</p>
      )}
      {!editing && list.shared?.length ? (
        <section className="exchange-shared">
          <h3>Сводки других ведомств</h3>
          <ul className="exchange-decisions">
            {list.shared.map((risk) => (
              <li key={`${risk.agency}-${risk.code}`}>
                {agencyName(risk.agency)}{risk.project_code ? `, проект ${risk.project_code}` : ''}: {risk.summary} {score(risk)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Card>
  );
}

function RiskForm({
  initial,
  version,
  disabled,
  onSaved,
  onClose,
  onError,
}: {
  initial: RiskInput;
  version: number;
  disabled: boolean;
  onSaved: () => void;
  onClose: () => void;
  onError: (reason: unknown) => void;
}) {
  const [risk, setRisk] = useState(initial);
  const [damages, setDamages] = useState(initial.stress_damages.join('; '));
  const [saving, setSaving] = useState(false);
  const key = useActionKey();
  const failure = useFormError(onError);
  const locked = disabled || saving;

  function patch(change: Partial<RiskInput>): void {
    key.reset();
    setRisk((previous) => ({ ...previous, ...change }));
  }
  const text = (field: 'cause' | 'consequence' | 'project_code' | 'probability_basis' | 'owner_name' | 'measure' | 'residual' | 'shared_summary') => ({
    value: risk[field] ?? '',
    onValueChange: (value: string) => patch({ [field]: value || null }),
    disabled: locked,
  });

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSaving(true);
    failure.clear();
    try {
      await exchangeApi.saveRisk({
        ...risk,
        probability_pct: risk.probability_pct?.trim().replace(',', '.') || null,
        // Дробная часть может быть через запятую, поэтому значения разделяет точка с запятой.
        stress_damages: parseList(damages.replace(/,/g, '.').replace(/;/g, ',')),
      }, version, key.current());
      onSaved();
    } catch (reason) {
      failure.report(reason);
      setSaving(false);
    }
  }

  return (
    <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
      <fieldset>
        <legend>{version ? 'Изменить риск' : 'Новый риск'}</legend>
        <div className="form-grid form-grid--3">
          <TextField label="Код" value={risk.code} onValueChange={(code) => patch({ code: code.toUpperCase() })}
            disabled={locked || version > 0} hint="Латинские буквы, цифры и дефис" required />
          <TextField label="Что может случиться" value={risk.event} onValueChange={(event) => patch({ event })} disabled={locked} required />
          <SelectField label="Категория" value={risk.category} onValueChange={(category) => patch({ category })}
            options={CATEGORIES.map((value) => ({ value, label: value }))} disabled={locked} />
        </div>
      </fieldset>
      <fieldset>
        <legend>Вероятность и ущерб</legend>
        <div className="form-grid form-grid--4">
          <NumberField label="Вероятность" unit="%" value={risk.probability_pct ?? ''}
            onValueChange={(value) => patch({ probability_pct: value || null })} disabled={locked}
            hint="Нет истории — оставьте пустым" />
          <TextField label="Основание вероятности" {...text('probability_basis')} />
          <SelectField label="Последствие" value={String(risk.impact_class ?? '')}
            onValueChange={(value) => patch({ impact_class: value ? Number(value) : null })} disabled={locked}
            options={[
              { value: '', label: 'не оценено' },
              { value: '1', label: '1 — в пределах запаса' },
              { value: '2', label: '2 — нужно перераспределение' },
              { value: '3', label: '3 — срывает гарантию или срок' },
            ]} />
          <TextField label="Ущерб по сценариям, млн" value={damages} disabled={locked}
            onValueChange={(value) => { key.reset(); setDamages(value); }} hint="Через точку с запятой: 10; 35" />
        </div>
        <CheckboxField label="Угрожает гарантированному минимуму" checked={risk.threatens_guarantee}
          onChange={(threatens_guarantee) => patch({ threatens_guarantee })} disabled={locked} />
      </fieldset>
      <fieldset>
        <legend>Как снизить риск</legend>
        <div className="form-grid form-grid--3">
        <TextField label="Ответственный" {...text('owner_name')} />
        <div className="field">
          <label htmlFor="risk-review" className="field-label">Срок пересмотра</label>
          <div className="input-wrap">
            <input id="risk-review" type="date" className="input" value={risk.review_date ?? ''} disabled={locked}
              onChange={(event) => patch({ review_date: event.target.value || null })} />
          </div>
        </div>
        <TextAreaField label="Мера" {...text('measure')} rows={2} />
        <TextAreaField label="Остаточный риск" {...text('residual')} rows={2} />
        <TextAreaField className="risk-summary" label="Сводка для Минфина" {...text('shared_summary')} rows={2} hint="Минфин получит сводку и оценку риска" />
      </div>
      </fieldset>
      {failure.error ? <p className="field-error" role="alert">{failure.error}</p> : null}
      <div className="card-footer-actions">
        <Button type="submit" disabled={locked || !risk.code || !risk.event}>{saving ? 'Сохраняем…' : 'Сохранить риск'}</Button>
        <Button variant="ghost" onClick={onClose} disabled={saving}>Отмена</Button>
      </div>
    </form>
  );
}
