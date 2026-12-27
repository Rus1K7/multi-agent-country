import { useEffect, useState, type FormEvent } from 'react';
import { knowledgeApi, type NormEdition, type NormView, type RuleView } from '../../api/knowledgeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { formatDate } from '../../lib/dates';
import { agencyName } from '../../lib/exchange';
import { actionText, conditionText, parseRefs } from '../../lib/knowledge';
import { TextAreaField, TextField } from '../fields';
import { Badge, Button } from '../ui';

export function RuleText({ rule }: { rule: RuleView }) {
  return (
    <div className="kg-rule">
      <strong>
        {rule.code}, версия {rule.version} · {rule.owner === '*' ? 'любое ведомство' : agencyName(rule.owner)}
      </strong>
      <p>
        Если: {[
          ...rule.conditions.map(conditionText),
          ...(rule.any_of.length ? [rule.any_of.map(conditionText).join(' или ')] : []),
        ].join('; ')}.
      </p>
      <p>То: {rule.actions.map(actionText).join('; ')}.</p>
      {rule.math_ref ? <p className="muted-text">Формула модели: {rule.math_ref}</p> : null}
    </div>
  );
}

function Edition({ edition }: { edition: NormEdition }) {
  return (
    <>
      <p>{edition.body}</p>
      <p className="muted-text">
        {edition.clause} · {edition.issued_by} · действует с {formatDate(edition.effective_from)}
      </p>
      {edition.refs.length ? (
        <p>
          Российский ориентир:{' '}
          {edition.refs.map((ref, index) => (
            <span key={ref.url}>
              {index ? ', ' : ''}
              <a href={ref.url} target="_blank" rel="noreferrer">{ref.title}</a>
            </span>
          ))}
        </p>
      ) : (
        <p><Badge tone="warning">Правовой ориентир не подобран</Badge></p>
      )}
    </>
  );
}

/** Основание правила: редакция на дату решения и те, что вступят в силу позже. */
export function NormCard({
  code,
  at,
  canEdit,
  onError,
}: {
  code: string;
  at?: string;
  canEdit: boolean;
  onError: (reason: unknown) => void;
}) {
  const [norm, setNorm] = useState<(NormView & { rules: RuleView[] }) | null>(null);
  const [editing, setEditing] = useState(false);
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

  if (!norm || norm.code !== code) return null;
  const { current, upcoming } = norm;
  return (
    <section className="kg-norm">
      <div className="exchange-run-head">
        <h3>{code}{current ? `. ${current.title}` : ''}</h3>
        {current ? <Badge tone="info">Редакция {current.version}</Badge> : <Badge tone="warning">Не действует</Badge>}
      </div>
      {current ? <Edition edition={current} /> : <p>На {formatDate(norm.at)} норма ещё не вступила в силу.</p>}
      {upcoming.map((edition) => (
        <section key={edition.version} className="report-group">
          <h4>Редакция {edition.version} вступит в силу {formatDate(edition.effective_from)}</h4>
          <Edition edition={edition} />
        </section>
      ))}
      <section className="report-group">
        <h4>Правила по этой норме · {norm.rules.length}</h4>
        {norm.rules.map((rule) => <RuleText key={rule.code} rule={rule} />)}
      </section>
      {canEdit && current ? (
        editing ? (
          <EditionForm
            code={code}
            base={upcoming.at(-1) ?? current}
            onClose={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              setReload((value) => value + 1);
            }}
            onError={onError}
          />
        ) : (
          <div><Button variant="secondary" size="sm" onClick={() => setEditing(true)}>Новая редакция</Button></div>
        )
      ) : null}
    </section>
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
        { version: base.version, body: body.trim(), clause: clause.trim(), refs: parseRefs(refs), effective_from: from },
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
      <TextAreaField label="Правовые ориентиры" value={refs} onValueChange={edit(setRefs)} disabled={saving} rows={3}
        hint="По одному в строке: название | ссылка" />
      <div className="field">
        <label htmlFor={`from-${code}`} className="field-label">Вступает в силу</label>
        <div className="input-wrap">
          <input id={`from-${code}`} type="date" className="input" value={from} disabled={saving}
            onChange={(event) => edit(setFrom)(event.target.value)} />
        </div>
        <p className="field-hint">Только будущая дата: прежние решения сохраняют своё основание.</p>
      </div>
      {failure.error ? <p className="field-error" role="alert">{failure.error}</p> : null}
      <div className="card-footer-actions">
        <Button type="submit" disabled={saving || !body.trim() || !clause.trim() || !from}>
          {saving ? 'Сохраняем…' : 'Сохранить редакцию'}
        </Button>
        <Button variant="ghost" onClick={onClose} disabled={saving}>Отмена</Button>
      </div>
    </form>
  );
}
