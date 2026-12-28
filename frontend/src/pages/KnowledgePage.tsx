import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  knowledgeApi,
  type GraphEdge,
  type GraphNode,
  type GraphView as Graph,
  type NormView,
  type RuleView,
} from '../api/knowledgeClient';
import { DraftCard, type NamedChange } from '../components/knowledge/DraftCard';
import { ReviewCard } from '../components/knowledge/ReviewCard';
import { GraphView } from '../components/knowledge/GraphView';
import { GoalWeights } from '../components/knowledge/GoalWeights';
import { RuleEditions } from '../components/knowledge/RuleEditions';
import { NormCard } from '../components/knowledge/NormCard';
import { SelectField } from '../components/fields';
import { Button, Card, CardHead, InfoNote, PageHeader } from '../components/ui';
import { messageOf } from '../lib/actions';
import { formatDate } from '../lib/dates';
import { KINDS, codeOf, onlyPath, pathText } from '../lib/knowledge';
import { formatNumber } from '../lib/money';
import { ApiError } from '../types';
import { useSeat } from './SeatShell';
import '../knowledge.css';

const firstTopic: Record<string, string> = {
  FINANCE: 'NG-SELECT-01',
  CONTROL: 'NG-SELECT-01',
  PARLIAMENT: 'NG-SELECT-01',
  SCIENCE: 'NG-DATA-01',
  HEALTH: 'NG-HEALTH-01',
  BANK: 'NG-RATE-01',
  COURTS: 'NG-SUPPLY-01',
  LABOUR: 'NG-UNIQ-01',
  EDU: 'NG-SUPPLY-01',
  NORTH: 'NG-SUPPLY-01',
  SOUTH: 'NG-COFIN-01',
  TREASURY: 'NG-CASH-01',
  FUND: 'NG-FUND-01',
  EMERGENCY: 'NG-RESERVE-01',
};
const START = 'project:B';
const ATTRS: Record<string, string> = {
  unit: 'Единица',
  base: 'Сейчас',
  minimum: 'Минимум',
  target: 'Цель',
  ceiling: 'Предел',
  deadline: 'Срок',
  label: 'Обозначение в документах',
};

export default function KnowledgePage() {
  const { user, leave } = useSeat();
  const [params, setParams] = useSearchParams();
  const [versions, setVersions] = useState<Array<{ number: number; basis: string; published_at: string }>>(
    [],
  );
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [chosenDepth, setDepth] = useState(1);
  const [changes, setChanges] = useState<NamedChange[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const latest = versions[0]?.number;
  const pathParam = params.get('path');
  const path = useMemo(() => (pathParam ? pathParam.split(',') : null), [pathParam]);
  const root = path ? path[0] : (params.get('root') ?? START);
  const depth = path ? Math.min(3, Math.max(1, path.length - 1)) : chosenDepth;
  const version = Number(params.get('version')) || latest;
  const ruleCode = params.get('rule');
  const at = params.get('at') ?? undefined;
  const canEdit = user.actions.includes('edit_plan');

  const approves = user.agency === 'GOVERNMENT';
  const norms = nodes.filter((node) => node.kind === 'norm');
  const topic = params.get('topic') ?? firstTopic[user.agency] ?? 'NG-HEALTH-01';
  const section =
    params.get('section') ??
    (ruleCode || params.has('topic')
      ? 'rules'
      : path || params.has('root') || params.has('version')
        ? 'links'
        : approves
          ? 'review'
          : 'rules');
  const tabs = [
    ['rules', 'Как принимают решения'],
    ['links', 'Кого спрашивают'],
    ...(canEdit ? [['edit', 'Изменить связи']] : []),
    ...(canEdit || approves ? [['review', 'На утверждении']] : []),
    ...(canEdit || approves || user.agency === 'CONTROL'
      ? [['editions', 'Редакции правил'], ['weights', 'Веса целей']]
      : []),
  ];
  const activeSection = tabs.some(([id]) => id === section) ? section : 'rules';
  const update = (values: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setParams(next);
  };
  const showNorm = (code: string) => update({ section: 'rules', topic: code, rule: null, at: null });
  const open = (next: string) => update({ section: 'links', root: next, path: null });
  const chooseVersion = (value: string) => update({ version: value });
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    setError(null);
  }, [activeSection, pathParam, ruleCode, root, topic, version, depth, at]);
  const report = useCallback(
    (reason: unknown): void => {
      if (reason instanceof ApiError && reason.status === 401) leave();
      else setError(messageOf(reason));
    },
    [leave],
  );

  useEffect(() => {
    let active = true;
    Promise.all([knowledgeApi.versions(), knowledgeApi.nodes()])
      .then(([list, known]) => {
        if (!active) return;
        setVersions(list.items);
        setNodes(known.items);
      })
      .catch((reason: unknown) => {
        if (active) report(reason);
      });
    return () => {
      active = false;
    };
  }, [reload, report]);

  useEffect(() => {
    if (!version || activeSection !== 'links') return;
    let active = true;
    setGraph(null);
    knowledgeApi
      .read(root, version, depth)
      .then((next) => {
        if (active) setGraph(next);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setGraph(null);
        report(reason);
      });
    return () => {
      active = false;
    };
  }, [root, version, depth, activeSection, report]);

  return (
    <div className="knowledge-page">
      <header className="kb-head">
        <PageHeader title="Правила" />
        <nav className="kb-tabs" aria-label="Разделы правил">
          {tabs.map(([id, title]) => (
            <button
              type="button"
              key={id}
              aria-current={activeSection === id ? 'page' : undefined}
              onClick={() => update({ section: id })}
            >
              {title}
              {id === 'edit' && changes.length > 0 ? ' · ' + changes.length : ''}
            </button>
          ))}
        </nav>
      </header>
      {error && (
        <InfoNote tone="danger" title="Не удалось открыть">
          {error}
        </InfoNote>
      )}
      {activeSection === 'editions' && <RuleEditions agency={user.agency} />}
      {activeSection === 'weights' && <GoalWeights government={approves} />}
      {activeSection === 'rules' && (
        <RuleBrowser
          key={(ruleCode ?? topic) + '-' + at}
          norms={norms}
          topic={topic}
          code={ruleCode}
          at={at}
          canEdit={canEdit}
          onError={report}
          onChange={showNorm}
          onOpen={open}
        />
      )}
      {activeSection === 'links' && (
        <>
          <Card className="kb-filters">
            <CardHead
              title="Кого спросит система"
              subtitle="Выберите проект или ведомство. Нажмите на соседний объект, чтобы проследить связь. Все прямые связи перечислены под схемой."
            />
            <div className="kg-bar">
              <SelectField
                label="Объект"
                value={nodes.some((node) => node.id === root) ? root : ''}
                onValueChange={open}
                options={[
                  ...(nodes.some((node) => node.id === root)
                    ? []
                    : [{ value: '', label: 'Выберите объект' }]),
                  ...nodes.map((node) => ({
                    value: node.id,
                    label: `${KINDS[node.kind] ?? node.kind} ${codeOf(node.id)}. ${node.title}`,
                  })),
                ]}
              />
              <SelectField
                label="Версия"
                value={String(version ?? '')}
                onValueChange={chooseVersion}
                options={versions.map((item) => ({
                  value: String(item.number),
                  label: `${item.number}${item.number === latest ? ', действует' : ''}. ${item.basis}`,
                }))}
              />
              <SelectField
                label="Показать связи"
                value={String(depth)}
                onValueChange={(value) => setDepth(Number(value))}
                disabled={Boolean(path)}
                options={[
                  { value: '1', label: 'Ближайшие' },
                  { value: '2', label: 'На два шага' },
                  { value: '3', label: 'На три шага' },
                ]}
              />
            </div>
          </Card>
          {graph ? (
            <>
              <Card>
                {path ? (
                  <CardHead
                    title="Почему спросили"
                    subtitle={pathText(path)}
                    actions={
                      <Button variant="secondary" size="sm" onClick={() => open(path[0])}>
                        Показать все связи
                      </Button>
                    }
                  />
                ) : null}
                <p className="kb-pan">Прокрутите схему вбок или откройте нужную связь в списке ниже</p>
                <GraphView graph={path ? onlyPath(graph, path) : graph} chain={Boolean(path)} onOpen={open} />
                {graph.complete || path ? null : (
                  <p className="muted-text">
                    Чтобы увидеть больше связей, откройте соседний объект или увеличьте число шагов.
                  </p>
                )}
              </Card>
              <NodeCard
                graph={graph}
                canEdit={canEdit && version === latest}
                pending={changes}
                onOpen={open}
                onClose={(edge, text) =>
                  setChanges((previous) => [
                    ...previous,
                    { change: { op: 'close', edge_id: edge.id }, text: `Убрать: ${text}` },
                  ])
                }
                onNorm={showNorm}
                onEdit={() => update({ section: 'edit' })}
              />
            </>
          ) : null}
        </>
      )}
      {canEdit && latest ? (
        <div hidden={activeSection !== 'edit'}>
          <DraftCard
            version={latest}
            nodes={nodes}
            changes={changes}
            onChanges={setChanges}
            onSubmitted={(draft) => {
              setReload((value) => value + 1);
              update({ section: 'review', draft: String(draft) });
            }}
            onError={report}
            onBrowse={() => update({ section: 'links' })}
          />
        </div>
      ) : null}
      {activeSection === 'review' && (canEdit || approves) && (
        <ReviewCard
          approver={approves}
          initialId={params.get('draft') ?? ''}
          reload={reload}
          onPublished={(next) => {
            setReload((value) => value + 1);
            chooseVersion(String(next));
          }}
          onError={report}
        />
      )}
    </div>
  );
}

function RuleBrowser({
  norms,
  topic,
  code,
  at,
  canEdit,
  onError,
  onChange,
  onOpen,
}: {
  norms: GraphNode[];
  topic: string;
  code: string | null;
  at?: string;
  canEdit: boolean;
  onError: (reason: unknown) => void;
  onChange: (code: string) => void;
  onOpen: (id: string) => void;
}) {
  const [rule, setRule] = useState<(RuleView & { norm: NormView }) | null>(null);
  useEffect(() => {
    if (!code) return;
    let active = true;
    knowledgeApi
      .rule(code, at)
      .then((next) => {
        if (active) setRule(next);
      })
      .catch((reason: unknown) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [code, at, onError]);
  const current = code ? rule?.basis_code : topic;
  const known = norms.some((node) => codeOf(node.id) === current);
  return (
    <Card className="kb-reader">
      <div className="kb-topic">
        <div>
          <h2>Как работает правило</h2>
          <p>
            Выберите тему и правило, чтобы увидеть входящее сообщение, условия проверки и действия агента.
          </p>
        </div>
        <SelectField
          label="Тема решения"
          value={known ? current! : ''}
          onValueChange={onChange}
          options={[
            ...(known ? [] : [{ value: '', label: norms.length ? 'Выберите тему' : 'Загружаем темы…' }]),
            ...norms.map((node) => ({ value: codeOf(node.id), label: node.title })),
          ]}
        />
      </div>
      {current && (
        <NormCard
          code={current}
          at={at}
          linkedRule={rule ?? undefined}
          canEdit={canEdit}
          onError={onError}
          onOpen={onOpen}
        />
      )}
    </Card>
  );
}

function NodeCard({
  graph,
  canEdit,
  pending,
  onOpen,
  onClose,
  onNorm,
  onEdit,
}: {
  graph: Graph;
  canEdit: boolean;
  onNorm: (code: string) => void;
  onEdit: () => void;
  pending: NamedChange[];
  onOpen: (id: string) => void;
  onClose: (edge: GraphEdge, text: string) => void;
}) {
  const node = graph.nodes.find((item) => item.id === graph.root);
  if (!node) return null;
  const titles = new Map(graph.nodes.map((item) => [item.id, item.title]));
  const own = graph.edges.filter((edge) => edge.from === node.id || edge.to === node.id);
  const norms =
    node.kind === 'norm'
      ? [codeOf(node.id)]
      : own
          .filter((edge) => edge.relation === 'regulates' && edge.to === node.id)
          .map((edge) => codeOf(edge.from));
  const closing = new Set(
    pending.flatMap((item) => (item.change.op === 'close' ? [item.change.edge_id] : [])),
  );
  return (
    <Card>
      <CardHead kicker={KINDS[node.kind] ?? node.kind} title={`${codeOf(node.id)}. ${node.title}`} />
      {Object.keys(node.attrs).length ? (
        <dl className="exchange-facts">
          {Object.entries(node.attrs).map(([name, value]) => (
            <div key={name}>
              <dt>{ATTRS[name] ?? name}</dt>
              <dd>
                {name === 'deadline'
                  ? formatDate(String(value))
                  : typeof value === 'number'
                    ? formatNumber(value)
                    : value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="kb-controls">
        <h3>Связи объекта</h3>
        {canEdit && (
          <Button variant="secondary" size="sm" onClick={onEdit}>
            Открыть черновик · {pending.length}
          </Button>
        )}
      </div>
      <ul className="kg-links">
        {own.map((edge) => {
          const outgoing = edge.from === node.id;
          const other = outgoing ? edge.to : edge.from;
          const label = outgoing ? edge.title : edge.reverse_title;
          return (
            <li key={edge.id}>
              <span>{label}</span>{' '}
              <button type="button" className="kg-link" onClick={() => onOpen(other)}>
                {codeOf(other)}. {titles.get(other)}
              </button>
              {edge.note ? <span className="muted-text"> {edge.note}</span> : null}
              {canEdit ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={closing.has(edge.id)}
                  onClick={() => onClose(edge, `${codeOf(edge.from)} ${edge.title} ${codeOf(edge.to)}`)}
                >
                  {closing.has(edge.id) ? 'В черновике' : 'Убрать'}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {norms.map((code) => (
        <Button variant="secondary" size="sm" key={code} onClick={() => onNorm(code)}>
          Открыть правила · {titles.get('norm:' + code) ?? code}
        </Button>
      ))}
    </Card>
  );
}
