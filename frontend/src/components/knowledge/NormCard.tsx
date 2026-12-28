import { useEffect, useState, type FormEvent } from 'react';
import { knowledgeApi, type NormEdition, type NormView, type RuleView } from '../../api/knowledgeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { formatDate } from '../../lib/dates';
import { agencyName, fieldLabel, fieldValue, messageName } from '../../lib/exchange';
import { actionText, conditionText, parseRefs } from '../../lib/knowledge';
import { useSeat } from '../../pages/SeatShell';
import { SelectField, TextAreaField, TextField } from '../fields';
import { Badge, Button } from '../ui';

function trigger(rule: RuleView) {
  return [rule.trigger]
    .flat()
    .map((event) =>
      event === 'fact.recorded' ? 'зарегистрирован фактический результат' : messageName(event),
    )
    .join(' или ');
}
const names: Record<string, string> = {
  F01: 'Учесть решение Минздрава',
  H01: 'Оценить нехватку охвата',
  H02: 'Запросить гарантию',
  H03: 'Допустить проект',
  H04: 'Отклонить проект',
  H05: 'Дождаться подтверждения',
  H06: 'Допустить без резерва',
  S01: 'Передать подтверждение',
  S02: 'Сообщить об отсутствии данных',
};
function titleOf(rule: RuleView) {
  return names[rule.code] ?? trigger(rule);
}
function conditionLabel(test: RuleView['conditions'][number]) {
  if (test.op === 'exists' && test.field) {
    const labels: Record<string, string> = {
      decision: 'Получено решение ведомства',
      guaranteed: 'Указан гарантированный охват',
      evidence_code: 'Есть код подтверждающего документа',
      reason_code: 'Указана причина',
      deficit: 'Известно, сколько не хватает до минимума',
    };
    return labels[test.field] ?? 'Есть сведения по полю «' + fieldLabel(test.field) + '»';
  }
  if (test.op === 'missing' && test.field === 'guaranteed') return 'Гарантия охвата пока не получена';
  if (test.op === 'eq' && test.field === 'depends_on_reserve' && test.value === true)
    return 'Для выполнения плана нужен резерв';
  if (test.op === 'eq' && test.field === 'confirmation' && test.value === 'confirmed')
    return 'Сведения подтверждены';
  if (
    test.right === 'minimum' &&
    (test.left === 'base' || test.left === 'guaranteed') &&
    (test.op === 'gte' || test.op === 'lt')
  ) {
    return (
      (test.left === 'base' ? 'Текущий' : 'Гарантированный') +
      ' охват ' +
      (test.op === 'gte' ? 'не ниже минимума' : 'ниже минимума')
    );
  }
  return conditionText(test);
}
function actionLabel(item: RuleView['actions'][number]) {
  if (item.action === 'derive' && item.field) {
    if (item.field === 'health_admission') {
      if (item.value === 'allowed') return 'Допустить проект к отбору';
      if (item.value === 'denied') return 'Не допустить проект к отбору';
      if (item.value === 'unknown') return 'Оставить вопрос о допуске открытым';
    }
    if (item.field === 'admission' && item.value == null) return 'Учесть решение о допуске проекта';
    if (item.field === 'confirmed_guarantee' && item.value == null)
      return 'Сохранить подтверждённую гарантию';
    if (item.field === 'shortage' && item.value == null) return 'Рассчитать, сколько не хватает';
    if (item.field === 'answer' && item.value === 'sent') return 'Отметить запрос как обработанный';
    if (item.field === 'answer' && item.value === 'awaiting_evidence')
      return 'Оставить запрос в ожидании подтверждения';
    const value = item.value == null ? '' : ' — ' + fieldValue(item.value);
    return 'Записать результат «' + fieldLabel(item.field) + '»' + value;
  }
  return actionText(item).replace(': по графу', ' · адресат определяется по связям').replace(': ', ' → ');
}
export function RuleText({ rule }: { rule: RuleView }) {
  return (
    <article className="kb-rule">
      <div className="kb-controls">
        <h3>Правило {rule.code}</h3>
        <Badge tone="info">{rule.owner === '*' ? 'Любое ведомство' : agencyName(rule.owner)}</Badge>
      </div>
      <ol className="kb-steps">
        <li>
          <b>Что произошло</b>
          <p>{trigger(rule)}</p>
        </li>
        <li>
          <b>Что нужно проверить</b>
          {rule.conditions.map((condition, index) => (
            <p key={index}>{conditionLabel(condition)}</p>
          ))}
          {!!rule.any_of.length && (
            <p>Хотя бы одно условие — {rule.any_of.map(conditionLabel).join(' или ')}</p>
          )}
          {!rule.conditions.length && !rule.any_of.length && <p>Дополнительных условий нет</p>}
        </li>
        <li>
          <b>Что сделает агент</b>
          {rule.actions.map((action, index) => (
            <p key={index}>{actionLabel(action)}</p>
          ))}
        </li>
      </ol>
      <small>
        Версия правила {rule.version}
        {rule.math_ref ? ' · Формула модели ' + rule.math_ref : ''}
      </small>
    </article>
  );
}
function Edition({ edition, upcoming = false }: { edition: NormEdition; upcoming?: boolean }) {
  return (
    <>
      {upcoming && <p>{edition.body}</p>}
      <p className="muted-text">
        {edition.clause} · {edition.issued_by} · действует с {formatDate(edition.effective_from)}
      </p>
      {edition.refs.length ? (
        <div className="kb-references">
          <strong>Источники для сравнения</strong>
          {edition.refs.map((ref, index) => (
            <a key={index} href={ref.url} target="_blank" rel="noopener noreferrer">
              {ref.title}
            </a>
          ))}
          {edition.comparison && <p>{edition.comparison}</p>}
        </div>
      ) : (
        <p>
          <Badge tone="warning">Правовой ориентир не подобран</Badge>
        </p>
      )}
    </>
  );
}

export function NormCard({
  code,
  at,
  linkedRule,
  canEdit,
  onError,
  onOpen,
}: {
  code: string;
  at?: string;
  linkedRule?: RuleView;
  canEdit: boolean;
  onError: (reason: unknown) => void;
  onOpen: (id: string) => void;
}) {
  const { user } = useSeat();
  const [norm, setNorm] = useState<(NormView & { rules: RuleView[] }) | null>(null);
  const [mode, setMode] = useState<'rules' | 'document' | 'edit'>('rules');
  const [selected, select] = useState(linkedRule?.code ?? '');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    knowledgeApi
      .norm(code, at)
      .then((next) => {
        if (active) setNorm(next);
      })
      .catch((reason: unknown) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [code, at, reload, onError]);
  if (!norm) return null;
  const { current, upcoming } = norm;
  const choices = norm.rules.filter((r) => r.code !== linkedRule?.code);
  if (linkedRule) choices.unshift(linkedRule);
  const preferred: Record<string, string> = { 'NG-HEALTH-01': 'H03', 'NG-SELECT-01': 'F01' };
  const region: Record<string, string> = { NORTH: 'G01', SOUTH: 'G03' };
  const rule =
    choices.find((r) => r.code === (selected || preferred[code] || region[user.agency])) ??
    choices.find((r) => r.owner === user.agency) ??
    choices[0];
  function pick(value: string) {
    select(value);
    setMode('rules');
  }
  return (
    <>
      <div className="kb-summary">
        <div>
          <strong>{at ? 'На дату решения · ' + formatDate(at) : 'На чём основано решение'}</strong>
          <p>{current?.body ?? 'На ' + formatDate(norm.at) + ' норма ещё не вступила в силу.'}</p>
        </div>
        <div className="kb-actions">
          {rule && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setMode(mode === 'document' ? 'rules' : 'document')}
            >
              {mode === 'document' && rule ? 'К правилу' : 'Документ'}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => onOpen('norm:' + code)}>
            Связи
          </Button>
          {canEdit && current && (
            <Button variant="secondary" size="sm" onClick={() => setMode('edit')}>
              Новая редакция
            </Button>
          )}
        </div>
      </div>
      {mode === 'edit' && current ? (
        <div className="kb-document">
          <h3>Новая редакция · {current.title}</h3>
          <EditionForm
            code={code}
            base={upcoming.at(-1) ?? current}
            onClose={() => setMode('rules')}
            onSaved={() => {
              setMode('document');
              setReload((v) => v + 1);
            }}
            onError={onError}
          />
        </div>
      ) : mode === 'document' || !rule ? (
        <div className="kb-document">
          <h3>
            {code} · {current?.title ?? 'Норма'}
          </h3>
          {!rule && <p>Для этой темы автоматические правила не заданы.</p>}
          {current && (
            <>
              <Badge tone="info">Редакция {current.version}</Badge>
              <Edition edition={current} />
            </>
          )}
          {upcoming.map((edition) => (
            <section key={edition.version}>
              <h4>
                Редакция {edition.version} вступит в силу {formatDate(edition.effective_from)}
              </h4>
              <Edition edition={edition} upcoming />
            </section>
          ))}
        </div>
      ) : (
        <div className="kb-layout">
          <div className="kb-list">
            <h3>Правила по теме · {choices.length}</h3>
            <div>
              {choices.map((option) => (
                <button
                  type="button"
                  key={option.code}
                  aria-pressed={option.code === rule.code}
                  onClick={() => pick(option.code)}
                >
                  <b>{option.code}</b>
                  <span>{titleOf(option)}</span>
                </button>
              ))}
            </div>
          </div>
          <SelectField
            className="kb-mobile"
            label="Правило по теме"
            value={rule.code}
            onValueChange={pick}
            options={choices.map((option) => ({
              value: option.code,
              label: option.code + ' · ' + titleOf(option),
            }))}
          />
          <RuleText rule={rule} />
        </div>
      )}
    </>
  );
}
function EditionForm({
  code,
  base,
  onSaved,
  onClose,
  onError,
}: {
  code: string;
  base: NormEdition;
  onSaved: () => void;
  onClose: () => void;
  onError: (reason: unknown) => void;
}) {
  const [body, setBody] = useState(base.body);
  const [clause, setClause] = useState(base.clause);
  const [refs, setRefs] = useState(base.refs.map((ref) => `${ref.title} | ${ref.url}`).join('\n'));
  const [from, setFrom] = useState('');
  const [saving, setSaving] = useState(false);
  const key = useActionKey();
  const failure = useFormError(onError);

  function edit(setter: (value: string) => void): (value: string) => void {
    return (value) => {
      key.reset();
      setter(value);
    };
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSaving(true);
    failure.clear();
    try {
      await knowledgeApi.addEdition(
        code,
        {
          version: base.version,
          body: body.trim(),
          clause: clause.trim(),
          refs: parseRefs(refs),
          effective_from: from,
        },
        key.current(),
      );
      onSaved();
    } catch (reason) {
      failure.report(reason);
      setSaving(false);
    }
  }

  return (
    <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
      <TextAreaField label="Текст" value={body} onValueChange={edit(setBody)} disabled={saving} rows={3} />
      <TextField label="Статья или пункт" value={clause} onValueChange={edit(setClause)} disabled={saving} />
      <TextAreaField
        label="Правовые ориентиры"
        value={refs}
        onValueChange={edit(setRefs)}
        disabled={saving}
        rows={3}
        hint="По одному в строке: название | ссылка"
      />
      <div className="field">
        <label htmlFor={`from-${code}`} className="field-label">
          Вступает в силу
        </label>
        <div className="input-wrap">
          <input
            id={`from-${code}`}
            type="date"
            className="input"
            value={from}
            disabled={saving}
            onChange={(event) => edit(setFrom)(event.target.value)}
          />
        </div>
        <p className="field-hint">Только будущая дата: прежние решения сохраняют своё основание.</p>
      </div>
      {failure.error ? (
        <p className="field-error" role="alert">
          {failure.error}
        </p>
      ) : null}
      <div className="card-footer-actions">
        <Button type="submit" disabled={saving || !body.trim() || !clause.trim() || !from}>
          {saving ? 'Сохраняем…' : 'Сохранить редакцию'}
        </Button>
        <Button variant="ghost" onClick={onClose} disabled={saving}>
          Отмена
        </Button>
      </div>
    </form>
  );
}
