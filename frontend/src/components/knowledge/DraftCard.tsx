import { useEffect, useState } from 'react';
import {
  knowledgeApi,
  type DraftReport,
  type GraphChange,
  type GraphNode,
  type Relation,
} from '../../api/knowledgeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { KINDS, codeOf } from '../../lib/knowledge';
import { SelectField, TextField } from '../fields';
import { Badge, Button, Card, CardHead } from '../ui';

export interface NamedChange {
  change: GraphChange;
  text: string;
}

const EMPTY = { value: '', label: 'Выберите' };

/** Новая версия графа: собрать изменения, увидеть последствия, передать Правительству. */
export function DraftCard({
  version,
  nodes,
  changes,
  onChanges,
  onSubmitted,
  onBrowse,
  onError,
}: {
  version: number;
  nodes: GraphNode[];
  changes: NamedChange[];
  onChanges: (changes: NamedChange[]) => void;
  onSubmitted: (id: number) => void;
  onBrowse: () => void;
  onError: (reason: unknown) => void;
}) {
  const [relations, setRelations] = useState<Relation[]>([]);
  const [relation, setRelation] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [basis, setBasis] = useState('');
  const [report, setReport] = useState<DraftReport | null>(null);
  const [busy, setBusy] = useState(false);
  const draftKey = useActionKey();
  const submitKey = useActionKey();
  const failure = useFormError(onError);

  useEffect(() => {
    knowledgeApi
      .relations()
      .then((next) => setRelations(next.items))
      .catch(onError);
  }, [onError]);

  // Любая правка делает прежнюю проверку недействительной.
  useEffect(() => {
    setReport(null);
    draftKey.reset();
    submitKey.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changes, basis, version]);

  const pairs = relations.filter((row) => row.relation === relation);
  const start = nodes.find((node) => node.id === from);
  const option = (node: GraphNode) => ({
    value: node.id,
    label: `${KINDS[node.kind] ?? node.kind} ${codeOf(node.id)}. ${node.title}`,
  });
  const starts = nodes.filter((node) => pairs.some((pair) => pair.from_kind === node.kind));
  const ends = nodes.filter(
    (node) =>
      node.id !== from && pairs.some((pair) => pair.from_kind === start?.kind && pair.to_kind === node.kind),
  );
  const names = [...new Map(relations.map((row) => [row.relation, row.title])).entries()];

  function add(): void {
    const title = pairs.find((pair) => pair.from_kind === start?.kind)?.title ?? relation;
    onChanges([
      ...changes,
      {
        change: { op: 'add', relation, from, to, public: true },
        text: `Добавить: ${codeOf(from)} ${title} ${codeOf(to)}`,
      },
    ]);
    setTo('');
  }

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    failure.clear();
    try {
      await action();
    } catch (reason) {
      failure.report(reason);
    } finally {
      setBusy(false);
    }
  }

  const check = () =>
    run(async () => {
      setReport(
        await knowledgeApi.draft(
          version,
          basis.trim(),
          changes.map((item) => item.change),
          draftKey.current(),
        ),
      );
    });
  const submit = () =>
    run(async () => {
      await knowledgeApi.submit(report!.id!, submitKey.current());
      setBasis('');
      onChanges([]);
      onSubmitted(report!.id!);
    });

  return (
    <Card>
      <CardHead
        title="Изменить связи"
        subtitle={`Действует версия ${version}. Укажите связь и проверьте, кому будут приходить запросы. После утверждения Правительством изменения затронут только новые согласования.`}
      />
      <div className="form-grid form-grid--3">
        <SelectField
          label="Связь"
          value={relation}
          disabled={busy}
          onValueChange={(value) => {
            setRelation(value);
            setFrom('');
            setTo('');
          }}
          options={[EMPTY, ...names.map(([value, label]) => ({ value, label }))]}
        />
        <SelectField
          label="Откуда"
          value={from}
          disabled={busy || !relation}
          onValueChange={(value) => {
            setFrom(value);
            setTo('');
          }}
          options={[EMPTY, ...starts.map(option)]}
        />
        <SelectField
          label="Куда"
          value={to}
          disabled={busy || !from}
          onValueChange={setTo}
          options={[EMPTY, ...ends.map(option)]}
        />
      </div>
      <div className="card-footer-actions">
        <Button variant="secondary" size="sm" onClick={add} disabled={busy || !relation || !from || !to}>
          Добавить связь
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onBrowse}>
          Найти связь для удаления
        </Button>
      </div>
      {changes.length ? (
        <div className="kg-draft">
          <ul className="exchange-decisions">
            {changes.map((item, index) => (
              <li key={item.text + index}>
                {item.text}{' '}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => onChanges(changes.filter((_, other) => other !== index))}
                >
                  Отменить
                </Button>
              </li>
            ))}
          </ul>
          <TextField
            label="Основание изменения"
            value={basis}
            onValueChange={setBasis}
            disabled={busy}
            required
          />
          {report ? <Consequences report={report} /> : null}
          {failure.error ? (
            <p className="field-error" role="alert">
              {failure.error}
            </p>
          ) : null}
          <div className="card-footer-actions">
            {report?.id ? (
              <Button onClick={() => void submit()} disabled={busy}>
                {busy ? 'Передаём…' : 'Передать Правительству'}
              </Button>
            ) : (
              <Button onClick={() => void check()} disabled={busy || basis.trim().length < 3}>
                {busy ? 'Проверяем…' : 'Проверить'}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </Card>
  );
}

export function Consequences({ report }: { report: Pick<DraftReport, 'errors' | 'added' | 'removed'> }) {
  if (report.errors.length) {
    return (
      <div role="alert">
        <Badge tone="danger">Публиковать нельзя</Badge>
        <ul className="exchange-decisions">
          {report.errors.map((error) => (
            <li key={error.message}>{error.message}</li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div role="status">
      <Badge tone="success">Проверка пройдена</Badge>
      {report.added.length || report.removed.length ? (
        <ul className="exchange-decisions">
          {report.added.map((item) => (
            <li key={`+${item.agency}${item.question}`}>
              Начнём спрашивать. {item.agency}: {item.question}
            </li>
          ))}
          {report.removed.map((item) => (
            <li key={`-${item.agency}${item.question}`}>
              Перестанем спрашивать. {item.agency}: {item.question}
            </li>
          ))}
        </ul>
      ) : (
        <p>Круг тех, кого спрашивает система, не изменится.</p>
      )}
    </div>
  );
}
