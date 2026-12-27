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
import { NormCard, RuleText } from '../components/knowledge/NormCard';
import { SelectField } from '../components/fields';
import { Button, Card, CardHead, InfoNote, PageHeader } from '../components/ui';
import { messageOf } from '../lib/actions';
import { formatDate } from '../lib/dates';
import { KINDS, codeOf, onlyPath, pathText } from '../lib/knowledge';
import { formatNumber } from '../lib/money';
import { ApiError } from '../types';
import { useSeat } from './SeatShell';

const START = 'project:B';
const ATTRS: Record<string, string> = {
  unit: 'Единица', base: 'Сейчас', minimum: 'Минимум', target: 'Цель', ceiling: 'Предел', deadline: 'Срок',
  label: 'Обозначение в документах',
};

export default function KnowledgePage() {
  const { user, leave } = useSeat();
  const [params, setParams] = useSearchParams();
  const [versions, setVersions] = useState<Array<{ number: number; basis: string; published_at: string }>>([]);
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

  // По ссылке из решения нужное находится вверху страницы.
  useEffect(() => {
    if (ruleCode || pathParam) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [ruleCode, pathParam]);

  const report = useCallback((reason: unknown): void => {
    if (reason instanceof ApiError && reason.status === 401) leave();
    else setError(messageOf(reason));
  }, [leave]);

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
    if (!version) return;
    let active = true;
    setError(null);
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
  }, [root, version, depth, report]);

  const open = useCallback((next: string) => {
    setParams((previous) => {
      const updated = new URLSearchParams(previous);
      updated.set('root', next);
      for (const name of ['path', 'rule', 'at']) updated.delete(name);
      return updated;
    });
  }, [setParams]);

  function chooseVersion(value: string): void {
    setParams((previous) => {
      const updated = new URLSearchParams(previous);
      updated.set('version', value);
      return updated;
    });
  }

  return (
    <>
      <PageHeader
        title="База знаний"
        description="Как связаны цели, проекты, показатели и ведомства. По этим связям система решает, кого спросить. Показано только то, что открыто вашему ведомству."
      />
      {error ? <InfoNote tone="danger" title="Не удалось открыть">{error}</InfoNote> : null}
      {ruleCode ? <RuleCard code={ruleCode} at={at} canEdit={canEdit} onError={report} /> : null}
      <Card className="kg-bar">
        <SelectField label="Объект" value={nodes.some((node) => node.id === root) ? root : ''} onValueChange={open}
          options={[
            ...(nodes.some((node) => node.id === root) ? [] : [{ value: '', label: 'Выберите объект' }]),
            ...nodes.map((node) => ({
              value: node.id,
              label: `${KINDS[node.kind] ?? node.kind} ${codeOf(node.id)}. ${node.title}`,
            })),
          ]} />
        <SelectField label="Версия" value={String(version ?? '')} onValueChange={chooseVersion}
          options={versions.map((item) => ({
            value: String(item.number),
            label: `${item.number}${item.number === latest ? ', действует' : ''}. ${item.basis}`,
          }))} />
        <SelectField label="Показать связи" value={String(depth)} onValueChange={(value) => setDepth(Number(value))}
          disabled={Boolean(path)}
          options={[{ value: '1', label: 'Ближайшие' }, { value: '2', label: 'На два шага' }, { value: '3', label: 'На три шага' }]} />
      </Card>
      {graph ? (
        <>
          <Card>
            {path ? (
              <CardHead
                title="Почему спросили"
                subtitle={pathText(path)}
                actions={<Button variant="secondary" size="sm" onClick={() => open(path[0])}>Показать все связи</Button>}
              />
            ) : null}
            <GraphView graph={path ? onlyPath(graph, path) : graph} chain={Boolean(path)} onOpen={open} />
            {graph.complete || path ? null : (
              <p className="muted-text">Показана часть графа. Откройте соседний объект или увеличьте число шагов.</p>
            )}
          </Card>
          <NodeCard
            graph={graph}
            canEdit={canEdit && version === latest}
            pending={changes}
            onOpen={open}
            onClose={(edge, text) =>
              setChanges((previous) => [...previous, { change: { op: 'close', edge_id: edge.id }, text: `Убрать: ${text}` }])}
            onError={report}
            canEditNorms={canEdit}
          />
        </>
      ) : null}
      {canEdit && latest ? (
        <DraftCard
          version={latest}
          nodes={nodes}
          changes={changes}
          onChanges={setChanges}
          onSubmitted={() => setReload((value) => value + 1)}
          onError={report}
        />
      ) : null}
      {canEdit || user.agency === 'GOVERNMENT' ? (
        <ReviewCard
          approver={user.agency === 'GOVERNMENT'}
          reload={reload}
          onPublished={(next) => {
            setReload((value) => value + 1);
            chooseVersion(String(next));
          }}
          onError={report}
        />
      ) : null}
    </>
  );
}

function RuleCard({
  code, at, canEdit, onError,
}: {
  code: string; at?: string; canEdit: boolean; onError: (reason: unknown) => void;
}) {
  const [rule, setRule] = useState<(RuleView & { norm: NormView }) | null>(null);
  useEffect(() => {
    let active = true;
    knowledgeApi.rule(code, at).then((next) => {
      if (active) setRule(next);
    }).catch((reason: unknown) => {
      if (active) onError(reason);
    });
    return () => {
      active = false;
    };
  }, [code, at, onError]);
  if (!rule || rule.code !== code) return null;
  return (
    <Card>
      <CardHead
        title={`Правило ${rule.code}`}
        subtitle={at ? `Основание показано на ${formatDate(at)}, день начала согласования.` : undefined}
      />
      <RuleText rule={rule} />
      <NormCard code={rule.basis_code} at={at} canEdit={canEdit} onError={onError} />
    </Card>
  );
}

function NodeCard({
  graph, canEdit, canEditNorms, pending, onOpen, onClose, onError,
}: {
  graph: Graph;
  canEdit: boolean;
  canEditNorms: boolean;
  pending: NamedChange[];
  onOpen: (id: string) => void;
  onClose: (edge: GraphEdge, text: string) => void;
  onError: (reason: unknown) => void;
}) {
  const node = graph.nodes.find((item) => item.id === graph.root);
  if (!node) return null;
  const titles = new Map(graph.nodes.map((item) => [item.id, item.title]));
  const own = graph.edges.filter((edge) => edge.from === node.id || edge.to === node.id);
  const norms = node.kind === 'norm'
    ? [codeOf(node.id)]
    : own.filter((edge) => edge.relation === 'regulates' && edge.to === node.id).map((edge) => codeOf(edge.from));
  const closing = new Set(pending.flatMap((item) => (item.change.op === 'close' ? [item.change.edge_id] : [])));
  return (
    <Card>
      <CardHead kicker={KINDS[node.kind] ?? node.kind} title={`${codeOf(node.id)}. ${node.title}`} />
      {Object.keys(node.attrs).length ? (
        <dl className="exchange-facts">
          {Object.entries(node.attrs).map(([name, value]) => (
            <div key={name}>
              <dt>{ATTRS[name] ?? name}</dt>
              <dd>{name === 'deadline' ? formatDate(String(value)) : typeof value === 'number' ? formatNumber(value) : value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <h3 className="kg-heading">Связи</h3>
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
              {edge.note ? <span className="muted-text"> {edge.note}.</span> : null}
              {canEdit ? (
                <Button variant="ghost" size="sm" disabled={closing.has(edge.id)}
                  onClick={() => onClose(edge, `${codeOf(edge.from)} ${edge.title} ${codeOf(edge.to)}`)}>
                  {closing.has(edge.id) ? 'В черновике' : 'Убрать'}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {norms.map((code) => <NormCard key={code} code={code} canEdit={canEditNorms} onError={onError} />)}
    </Card>
  );
}
