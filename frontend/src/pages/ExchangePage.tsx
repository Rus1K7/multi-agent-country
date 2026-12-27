import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  exchangeApi,
  type JournalEntry,
  type ProcessSummary,
  type ProcessView,
  type RunDetails,
  type RunSummary,
  type SessionUser,
} from '../api/exchangeClient';
import { AgencyFacts } from '../components/exchange/AgencyFacts';
import { AidCard } from '../components/exchange/Aid';
import { Income } from '../components/exchange/Income';
import { CorrectionCard, ExecutionCards } from '../components/exchange/Execution';
import { CorrectionReason } from '../components/exchange/usePlanEditor';
import { AllocationCard, ApprovalCard } from '../components/exchange/Approval';
import { BudgetPolicyCard, BudgetTable } from '../components/exchange/Budget';
import { ComparisonCard, SensitivityCard } from '../components/exchange/Comparison';
import { CashTable, PaymentTable } from '../components/exchange/Cash';
import { DebtTable, LoanCard } from '../components/exchange/Debt';
import { ProjectsCard } from '../components/exchange/Projects';
import { ObligationsCard } from '../components/exchange/Obligations';
import { Risks } from '../components/exchange/Risks';
import { Subsidies } from '../components/exchange/Subsidies';
import { TaskCard } from '../components/exchange/TaskCard';
import { PlanLibrary } from '../components/exchange/PlanLibrary';
import { OtherTasks } from '../components/exchange/OtherTasks';
import { AgentMap } from '../components/exchange/AgentMap';
import { Welcome, NextAction, Stages, activeStage, AgencyIndex } from '../components/exchange/PlanGuide';
import { Badge, Button, Card, CardHead, Icon, InfoNote, PageHeader } from '../components/ui';
import { formatDateTime } from '../lib/dates';
import { knowledgeApi } from '../api/knowledgeClient';
import { messageOf, useActionKey } from '../lib/actions';
import {
  FINISHED,
  NEEDS,
  STATUSES,
  agencyName,
  boundText,
  choiceText,
  conclusionText,
  describeEntry,
  describeGap,
  describeSubsidy,
  describeViolation,
  fieldLabel,
  fieldValue,
  isProject,
  messageName,
  needText,
  runLabel,
  signed,
  subjectName,
} from '../lib/exchange';
import { pathText } from '../lib/knowledge';
import { formatNumber } from '../lib/money';
import { ApiError } from '../types';
import { useSeat } from './SeatShell';

const FAST = 700;
/** Кто ведёт помощь при ЧС или читает её как участник утверждения. */
const AID_SEATS = ['EMERGENCY', 'GOVERNMENT', 'TREASURY', 'FINANCE', 'CONTROL', 'PARLIAMENT'];
const SLOW = 3000;

export default function ExchangePage() {
  const { user, leave } = useSeat();
  return <Workspace key={user.login} user={user} onSessionLost={leave} />;
}

function Workspace({ user, onSessionLost }: { user: SessionUser; onSessionLost: () => void }) {
  const [params, setParams] = useSearchParams();
  const selected = params.get('process');
  const section = params.get('section');
  const focus = params.get('focus');
  const [processes, setProcesses] = useState<ProcessSummary[] | null>(null);
  const [data, setView] = useState<ProcessView | null>(null);
  const view = data?.process_id === selected ? data : null;
  const [journal, setJournal] = useState<JournalEntry[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [pulse, setPulse] = useState(0);
  const after = useRef<string | null>(null);
  const planKey = useActionKey();
  const startKey = useActionKey();
  const canStart = user.actions.includes('start_process');
  const draft =
    section === 'plans' && canStart && !selected && /^\d+$/.test(params.get('draft') ?? '')
      ? Number(params.get('draft'))
      : 0;
  const library = section === 'plans' && !draft && !params.has('stage');
  const [draftInfo, setDraftInfo] = useState<{ id: number; name?: string; revision: number } | null>(null);
  const [reason, setReason] = useState('');
  const isAgency = user.actions.includes('edit_facts');
  // Возвращённый план исправляют, подписанный — корректируют: обоим нужна новая версия.
  const revised = view?.status === 'superseded' || (view?.plan_revision ?? 0) > (view?.revision ?? 0);

  const open = useCallback(
    (processId: string) => {
      const q = new URLSearchParams(params);
      q.delete('focus');
      q.set('process', processId);
      setParams(q, { replace: true });
    },
    [params, setParams],
  );

  const report = useCallback(
    (reason: unknown): void => {
      if (reason instanceof ApiError && reason.status === 401) {
        onSessionLost();
        return;
      }
      if (reason instanceof ApiError && reason.kind === 'network') setOffline(true);
      else setError(messageOf(reason));
    },
    [onSessionLost],
  );

  useEffect(() => {
    if (!draft) return;
    let active = true;
    exchangeApi
      .getPlan(draft)
      .then((plan) => {
        if (active) setDraftInfo(plan);
      })
      .catch((reason) => {
        if (active) report(reason);
      });
    return () => {
      active = false;
    };
  }, [draft, pulse, report]);

  // Список процессов. Ведомство, которому только что пришёл запрос, увидит его само.
  useEffect(() => {
    let active = true;
    let timer = 0;
    const load = async (): Promise<void> => {
      try {
        const { items } = await exchangeApi.listProcesses();
        if (!active) return;
        setProcesses(items);
        setOffline(false);
        if (!selected && !library && !draft && items[0])
          open(items.find((row) => row.process_id === focus)?.process_id ?? items[0].process_id);
      } catch (reason) {
        if (active) report(reason);
      }
      if (active) timer = window.setTimeout(() => void load(), SLOW);
    };
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [selected, pulse, open, report, draft, library, focus]);

  // Другой процесс — другие данные. После действия в том же процессе экран не сбрасывается.
  useEffect(() => {
    setView(null);
    setReason('');
    setJournal([]);
    after.current = null;
  }, [selected]);

  // Открытый процесс. Опрос прекращается, когда он завершён, и возобновляется после действия.
  useEffect(() => {
    setError(null);
    if (!selected || library) return;
    let active = true;
    let timer = 0;
    let hidden = false;
    const load = async (): Promise<void> => {
      let pause = SLOW;
      try {
        const [next, page] = await Promise.all([
          exchangeApi.getProcess(selected),
          exchangeApi.getEvents(selected, after.current),
        ]);
        // Ответ по прежнему процессу на экран не попадает.
        if (!active) return;
        after.current = page.next;
        if (hidden) {
          hidden = false;
          setError(null);
        }
        setView(next);
        if (page.items.length) setJournal((previous) => [...previous, ...page.items]);
        setUpdatedAt(new Date().toISOString());
        setOffline(false);
        const settled = !next.busy && !page.busy && next.status === page.status;
        if (settled && FINISHED.includes(next.status)) return;
        if (!settled || next.status === 'collecting') pause = FAST;
      } catch (reason) {
        if (!active) return;
        report(reason);
        if (reason instanceof ApiError && reason.status === 404) {
          // Запрос ведомству мог ещё не дойти, а права могли отозвать. Чужое с экрана убираем и спрашиваем дальше.
          setView(null);
          setJournal([]);
          after.current = null;
          hidden = true;
        }
      }
      timer = window.setTimeout(() => void load(), pause);
    };
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [selected, pulse, report, library]);

  /** Без planId создаётся новый учебный план, иначе берётся его текущая версия. */
  async function start(planId?: number): Promise<void> {
    setStarting(true);
    setError(null);
    try {
      const plan =
        planId === undefined
          ? await exchangeApi.createPlan(planKey.current())
          : await exchangeApi.getPlan(planId);
      const { latest } = await knowledgeApi.versions();
      const process = await exchangeApi.startProcess(plan.id, plan.revision, latest, startKey.current());
      planKey.reset();
      startKey.reset();
      setParams({ process: process.process_id });
    } catch (reason) {
      startKey.settle(reason);
      if (planId === undefined) planKey.settle(reason);
      report(reason);
    } finally {
      setStarting(false);
    }
  }

  const gap = view?.status === 'review' ? view.runs?.at(-1)?.gap : null;
  const status = gap
    ? { label: 'Отбор остановлен', tone: 'danger' as const, hint: describeGap(gap) }
    : view
      ? STATUSES[view.status]
      : null;

  const refresh = () => setPulse((value) => value + 1);
  const props = { disabled: offline, onError: report, onSaved: refresh };
  const editors = { ...props, planId: draft || view?.plan_id };
  const stage = params.get('stage') || (view ? activeStage(view) : 'map');
  const panel = params.get('panel') || 'map';
  const edit = params.get('edit') || 'projects';
  const agencyPage = section === 'agencies';
  const planPage = section === 'plans';
  const inbox = !planPage && !agencyPage;
  const canEdit = canStart || isAgency;
  const switchPage = (target: string, tab?: string) => {
    const q = new URLSearchParams();
    if (selected) q.set('process', selected);
    if (target !== 'tasks') q.set('section', target);
    if (tab) q.set(target === 'plans' ? 'stage' : 'panel', tab);
    setParams(q);
  };
  const openStage = (next: string) => switchPage('plans', next);
  const workTitle = agencyPage ? 'Ведомства' : planPage ? 'Бюджетные планы' : 'Мои задачи';
  const map = view && <AgentMap key={view.process_id} view={view} entries={journal} />;
  const log = view && (journal.length > 0 || canEdit) && <Journal entries={journal} />;
  const asks = view && (
    <>
      {view.tasks.map((task) => (
        <TaskCard
          key={task.request_id}
          task={task}
          view={view}
          disabled={offline}
          onSent={refresh}
          onError={report}
        />
      ))}
      {view.answered?.length ? (
        <Answered view={view} disabled={offline} onSent={refresh} onError={report} />
      ) : null}
    </>
  );
  const approval = view?.approval && (
    <ApprovalCard
      approval={view.approval}
      isControl={user.agency === 'CONTROL'}
      disabled={offline || view.busy}
      onDecided={refresh}
      onError={report}
    />
  );
  const runs = view?.runs?.length ? (
    <Runs
      key={'runs-' + view.process_id}
      runs={view.runs}
      view={view}
      onError={report}
      detailed={['FINANCE', 'CONTROL'].includes(user.agency)}
    />
  ) : null;
  const performing = view && ['signed', 'execution', 'superseded'].includes(view.status);
  const execution = view && performing && (
    <>
      <ExecutionCards view={view} user={user} {...props} />
      {AID_SEATS.includes(user.agency) && (
        <AidCard processId={view.process_id} status={view.status} {...props} />
      )}
    </>
  );
  const financeEditors = [
    ['projects', 'Заявки', <ProjectsCard {...editors} />],
    [
      'income',
      'Доходы',
      <Income planId={editors.planId} disabled={offline} onPublished={refresh} onError={report} />,
    ],
    ['obligations', 'Обязательства', <ObligationsCard {...editors} />],
    ['loan', 'Заём и кредит', <LoanCard {...editors} />],
    ['policy', 'Фонд и резерв', <BudgetPolicyCard {...editors} />],
    ['subsidies', 'Субсидии', <Subsidies {...editors} />],
  ] as const;
  const tabs = [
    ['map', 'Карта обмена'],
    ['directory', 'Все ведомства'],
    ...(canEdit ? [['risks', 'Риски']] : []),
    ...(isAgency ? [['facts', 'Сведения']] : []),
  ];
  const empty = (text: string) => <div className="card ng-muted">{text}</div>;
  const primary = (
    <Button
      onClick={() => void start()}
      disabled={starting || offline}
      variant={view ? 'secondary' : 'primary'}
    >
      <Icon name="plus" size={16} />
      {starting ? 'Запускаем…' : revised ? 'Начать с учебного примера' : 'Начать согласование'}
    </Button>
  );
  const editor = (
    <>
      <nav className="ng-subnav" aria-label="Условия плана">
        {financeEditors.map(([key, title]) => (
          <button
            type="button"
            key={key}
            aria-current={edit === key ? 'page' : undefined}
            onClick={() => {
              const q = new URLSearchParams(params);
              q.set('edit', key);
              q.set('stage', 'edit');
              setParams(q);
            }}
          >
            {title}
          </button>
        ))}
      </nav>
      {financeEditors.find(([key]) => key === edit)?.[2]}
    </>
  );
  const currentPlan = processes?.find((p) => p.process_id === selected);
  return (
    <div className="ng-workspace">
      <PageHeader
        title={workTitle}
        actions={
          <>
            {!library && canStart && view && revised && (
              <Button onClick={() => void start(view.plan_id)} disabled={starting || offline}>
                Согласовать новую версию плана
              </Button>
            )}
            {canStart && view && inbox && primary}
          </>
        }
      />
      {offline && (
        <InfoNote tone="danger" title="Сервер не отвечает">
          {updatedAt ? 'Показаны данные на ' + formatDateTime(updatedAt) + '. ' : ''}Изменения будут доступны
          после восстановления связи.
        </InfoNote>
      )}
      {error && (
        <InfoNote tone="danger" title="Не удалось выполнить действие">
          {error}
        </InfoNote>
      )}
      {processes === null && !error && !offline && <p role="status">Загружаем доступные согласования…</p>}
      {library && processes && (
        <PlanLibrary
          processes={processes}
          finance={canStart}
          disabled={offline}
          openDraft={(id) => setParams({ section: 'plans', draft: String(id) })}
          onError={report}
        />
      )}
      {draft > 0 && draftInfo?.id === draft && (
        <div key={'draft-' + draft}>
          <section className="ng-action">
            <div>
              <h2>
                № {draft} · {draftInfo.name}
              </h2>
              <p>Черновик · Версия {draftInfo.revision}. Изменения сохраните в соответствующем разделе.</p>
            </div>
            <Button disabled={starting || offline} onClick={() => void start(draft)}>
              Начать согласование <Icon name="arrow" />
            </Button>
          </section>
          {editor}
        </div>
      )}
      {!library && !draft && processes && processes.length > 0 && (
        <div className="ng-context">
          <label>
            <span>Согласование</span>
            <select
              aria-label="Согласование"
              value={currentPlan ? (selected ?? '') : ''}
              onChange={(e) => open(e.target.value)}
            >
              {!currentPlan && (
                <option disabled value="">
                  Выберите согласование
                </option>
              )}
              {processes.map((item) => (
                <option key={item.process_id} value={item.process_id}>
                  {item.plan_id ? 'План № ' + item.plan_id + ' · ' : ''}
                  {item.process_id} ·{' '}
                  {STATUSES[item.process_id === view?.process_id ? view.status : item.status]?.label ??
                    item.status}{' '}
                  · {formatDateTime(item.updated_at)}
                </option>
              ))}
            </select>
          </label>
          {view && status && (
            <div className="ng-status" role="status">
              <Badge tone={status.tone}>{status.label}</Badge>
              <span>
                Версия плана {view.revision}, базы знаний {view.knowledge_version}
              </span>
              {updatedAt && (
                <time dateTime={updatedAt}>Обновлено {new Date(updatedAt).toLocaleTimeString('ru-RU')}</time>
              )}
            </div>
          )}
        </div>
      )}
      {agencyPage && (
        <>
          <nav className="ng-subnav" aria-label="Ведомства и сведения">
            {tabs.map(([key, title]) => (
              <button
                type="button"
                key={key}
                aria-current={panel === key ? 'page' : undefined}
                onClick={() => switchPage('agencies', key)}
              >
                {title}
              </button>
            ))}
          </nav>
          {panel === 'directory' && <AgencyIndex user={user} />}
          {panel === 'risks' && canEdit && <Risks disabled={offline} onError={report} />}
          {panel === 'facts' &&
            isAgency &&
            (view ? <AgencyFacts {...editors} /> : empty('Сведения появятся после выбора согласования.'))}
          {panel === 'map' &&
            (view ? (
              <>
                {map}
                {log}
                <Conclusions view={view} />
              </>
            ) : (
              empty('Связи появятся после первой доставки. В разделе «Все ведомства» можно посмотреть роли.')
            ))}
        </>
      )}
      {inbox && processes?.length === 0 && (
        <Welcome user={user} disabled={offline || starting} start={() => void start()} />
      )}
      {inbox && !canStart && selected && processes && processes.length > 1 && (
        <OtherTasks items={processes} current={selected} onOpen={open} />
      )}
      {view && !library && !agencyPage && (
        <div key={view.process_id}>
          <Stages view={view} open={openStage} selected={inbox ? '' : stage} />
          {inbox && (
            <>
              <NextAction user={user} view={view} open={openStage} />
              {asks}
              {view.approval?.actions.length ? approval : null}
              {performing && user.agency !== 'FINANCE' && execution}
              {map}
              {runs}
              {view.approval?.actions.length ? null : approval}
              {log}
            </>
          )}
          {planPage && stage === 'edit' && (
            <>
              {canStart ? (
                <CorrectionReason.Provider value={reason}>
                  {['signed', 'execution'].includes(view.status) && (
                    <CorrectionCard reason={reason} onReason={setReason} />
                  )}
                  {editor}
                </CorrectionReason.Provider>
              ) : isAgency ? (
                <AgencyFacts {...editors} />
              ) : (
                empty('Условия плана готовит Минфин. Ваши действия появятся на этапе утверждения.')
              )}
            </>
          )}
          {planPage && stage === 'map' && (
            <>
              {asks}
              {map}
              {log}
              <Conclusions view={view} />
            </>
          )}
          {planPage && stage === 'result' && (
            <>
              {runs ??
                empty(
                  ['FINANCE', 'CONTROL'].includes(user.agency)
                    ? 'Расчёт появится после обработки запросов.'
                    : 'Сводный расчёт доступен участникам бюджетного процесса. Выводы вашего агента находятся в разделе согласования.',
                )}
              {['FINANCE', 'CONTROL'].includes(user.agency) && view.runs?.length ? (
                <>
                  <ComparisonCard
                    key={view.plan_id}
                    planId={view.plan_id}
                    refresh={view.process_id + ' ' + view.status}
                    onError={report}
                  />
                  <SensitivityCard
                    key={view.runs.at(-1)!.run_id}
                    run={view.runs.at(-1)!}
                    disabled={offline}
                    onError={report}
                  />
                </>
              ) : null}
            </>
          )}
          {planPage && stage === 'approve' && (
            <>
              {approval ??
                empty(
                  'После расчёта план проверят финконтроль, правительство, парламент и руководитель Минфина. Доступ к решениям зависит от вашей роли.',
                )}
              {view.allocation && (
                <AllocationCard
                  allocation={view.allocation}
                  planId={view.plan_id}
                  status={view.status}
                  onError={report}
                />
              )}
            </>
          )}
          {planPage &&
            stage === 'execute' &&
            (performing ? (
              <>
                {execution}
                {view.allocation && (
                  <AllocationCard
                    allocation={view.allocation}
                    planId={view.plan_id}
                    status={view.status}
                    onError={report}
                  />
                )}
                {!view.allocation && (
                  <p className="ng-muted">
                    Здесь показаны только доступные вашему ведомству данные об исполнении.
                  </p>
                )}
              </>
            ) : (
              empty('Исполнение станет доступно после подписания росписи.')
            ))}
        </div>
      )}
    </div>
  );
}

function Runs({
  runs,
  view,
  detailed,
  onError,
}: {
  runs: RunSummary[];
  view: ProcessView;
  /** Подробный расчёт открыт Минфину и финконтролю. */
  detailed: boolean;
  onError: (reason: unknown) => void;
}) {
  const [details, setDetails] = useState<RunDetails | null>(null);
  const [opened, setOpened] = useState<number | null>(null);

  async function toggle(runId: number): Promise<void> {
    if (opened === runId) {
      setOpened(null);
      return;
    }
    setOpened(runId);
    setDetails(null);
    try {
      setDetails(await exchangeApi.getRun(runId));
    } catch (reason) {
      setOpened(null);
      onError(reason);
    }
  }

  return (
    <Card>
      <CardHead
        title="Как менялся выбор"
        subtitle="Каждый расчёт хранится отдельно. Новый ответ ведомства не меняет прежний результат."
      />
      <div className="exchange-runs">
        {[...runs].reverse().map((run, index) => {
          const current = index === 0 && view.status !== 'superseded';
          const { label, tone } = runLabel(run, current);
          return (
            <article
              key={run.run_id}
              className={`exchange-run ${run.preliminary || run.gap || !current ? 'is-muted' : ''}`}
            >
              <div className="exchange-run-head">
                <span className="muted-text">Расчёт № {run.number}</span>
                <Badge tone={tone}>{label}</Badge>
              </div>
              <strong className="exchange-choice">
                {choiceText(run.chosen, run.volumes) ||
                  (run.gap ? 'Отбор остановлен' : 'Нет допустимого набора')}
              </strong>
              {run.effect ? (
                <p>
                  Худший эффект {signed(run.effect)} млн в сценарии {run.worst_scenario}. На проекты нужно{' '}
                  {formatNumber(run.reserve)} млн и {formatNumber(run.hours)} ч.
                </p>
              ) : null}
              {run.gap ? <p>{describeGap(run.gap)}</p> : null}
              {boundText(run) ? <p>{boundText(run)}</p> : null}
              {run.waiting_for.length ? <p>Ждём: {run.waiting_for.map(needText).join(', ')}.</p> : null}
              {run.subsidies?.map((subsidy) => (
                <p key={subsidy.code}>{describeSubsidy(subsidy)}</p>
              ))}
              {run.evidence.length ? (
                <details>
                  <summary>Решения ведомств: {run.evidence.length}</summary>
                  <ul className="exchange-decisions">
                    {run.evidence.map((item) => (
                      <li key={`${item.kind}-${item.subject}`}>
                        {subjectName(item.subject)}, {NEEDS[item.kind] ?? item.kind}:{' '}
                        {conclusionText(item.kind, item.decision)}
                        {' · '}
                        <Link to={`/knowledge?rule=${item.decided_by}&at=${view.started_at.slice(0, 10)}`}>
                          правило {item.decided_by}
                        </Link>
                        {item.paths.map((path) => (
                          <div key={path.join()} className="muted-text">
                            <Link
                              to={`/knowledge?path=${encodeURIComponent(path.join(','))}&version=${view.knowledge_version}`}
                            >
                              почему спросили
                            </Link>
                            : {pathText(path)}
                          </div>
                        ))}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {detailed ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void toggle(run.run_id)}
                  aria-expanded={opened === run.run_id}
                >
                  {opened === run.run_id ? 'Скрыть наборы' : 'Все наборы и причины'}
                </Button>
              ) : null}
            </article>
          );
        })}
      </div>
      {opened !== null && details ? <Variants run={details} /> : null}
    </Card>
  );
}

/** Вопросы, на которые ведомство уже ответило. */
function Answered({
  view,
  disabled,
  onSent,
  onError,
}: {
  view: ProcessView;
  disabled: boolean;
  onSent: () => void;
  onError: (reason: unknown) => void;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const tasks = view.answered ?? [];
  const task = tasks.find((item) => item.request_id === opened);
  return (
    <>
      <Card>
        <CardHead
          title="Ваши ответы"
          subtitle="Если в ответе ошибка, отправьте исправление. Прежний ответ останется в журнале, а расчёт повторится."
        />
        <ul className="kg-links">
          {tasks.map((item) => (
            <li key={item.request_id}>
              {agencyName(item.sender)}: {messageName(item.type)},{' '}
              {item.other_project ? `${item.project_code} и ${item.other_project}` : item.project_code}{' '}
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => setOpened(opened === item.request_id ? null : item.request_id)}
              >
                {opened === item.request_id ? 'Закрыть' : 'Исправить ответ'}
              </Button>
            </li>
          ))}
        </ul>
      </Card>
      {task ? (
        <TaskCard
          key={task.request_id}
          task={task}
          correction
          view={view}
          disabled={disabled}
          onSent={() => {
            setOpened(null);
            onSent();
          }}
          onError={onError}
        />
      ) : null}
    </>
  );
}

function percent(value: string | null | undefined): string {
  return value ? `${formatNumber(value)} %` : '—';
}

/** Что даст выбранный набор: ожидание отдельно от гарантии. */
function Goals({ run }: { run: RunDetails }) {
  const service = run.details.service;
  if (!service) return null;
  return (
    <div className="table-scroll exchange-goals">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Показатель набора {run.chosen.join(' + ')}</th>
            <th scope="col">Сейчас</th>
            <th scope="col">Минимум</th>
            <th scope="col">Гарантия</th>
            <th scope="col">Ожидание</th>
            <th scope="col">Цель</th>
            <th scope="col">Доля цели</th>
            <th scope="col">Закрыто разрыва</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(service).map(([code, value]) => {
            const goal = run.snapshot.goals[code];
            return (
              <tr key={code}>
                <th scope="row">{goal.unit}</th>
                <td>{formatNumber(goal.base)}</td>
                <td>{formatNumber(goal.minimum)}</td>
                <td>{formatNumber(value.guaranteed)}</td>
                <td>{formatNumber(value.forecast)}</td>
                <td>{formatNumber(goal.target)}</td>
                <td>{percent(run.details.progress?.[code]?.target_pct)}</td>
                <td>{percent(run.details.progress?.[code]?.closed_pct)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Variants({ run }: { run: RunDetails }) {
  const [onlyFeasible, setOnlyFeasible] = useState(false);
  const all = run.details.variants ?? [];
  const chosen = run.chosen.join('+');
  const rows = [...all]
    .filter((variant) => variant.feasible || !onlyFeasible)
    .sort(
      (left, right) =>
        Number(right.feasible) - Number(left.feasible) ||
        Number(right.worst_effect) - Number(left.worst_effect),
    );
  if (all.length === 0) {
    return (
      <section className="exchange-variants" aria-label={`Баланс расчёта № ${run.number}`}>
        <h3>Расчёт № {run.number}: наборы не сравнивались</h3>
        <BudgetTable run={run} />
        <DebtTable run={run} />
        <CashTable run={run} />
      </section>
    );
  }
  return (
    <section className="exchange-variants" aria-label={`Наборы расчёта № ${run.number}`}>
      <div className="exchange-run-head">
        <h3>
          Расчёт № {run.number}: допустимых наборов {all.filter((v) => v.feasible).length} из {all.length}
        </h3>
        <Button variant="ghost" size="sm" onClick={() => setOnlyFeasible((value) => !value)}>
          {onlyFeasible ? 'Показать отклонённые' : 'Только допустимые'}
        </Button>
      </div>
      <p className="muted-text">
        Лимит {formatNumber(run.details.common_limit)} млн, свободно{' '}
        {formatNumber(run.details.available_hours)} ч.
      </p>
      <BudgetTable run={run} />
      <DebtTable run={run} />
      <CashTable run={run} />
      <PaymentTable run={run} />
      <Goals run={run} />
      <div className="table-scroll exchange-table">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Набор</th>
              <th scope="col">Цена, млн</th>
              <th scope="col">Часы</th>
              <th scope="col">Худший эффект, млн</th>
              <th scope="col">Итог</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((variant) => {
              const code = variant.projects.join('+');
              return (
                <tr key={code || 'none'} className={code === chosen && variant.feasible ? 'is-viewed' : ''}>
                  <th scope="row">{choiceText(variant.projects, variant.volumes) || 'Без проектов'}</th>
                  <td>{formatNumber(variant.cost)}</td>
                  <td>{formatNumber(variant.required_hours)}</td>
                  <td>{signed(variant.worst_effect)}</td>
                  <td>
                    {code === chosen && variant.feasible
                      ? 'Выбран'
                      : variant.feasible
                        ? 'Допустим, эффект ниже'
                        : variant.violations.map((violation, index) => (
                            <div key={index}>{describeViolation(violation)}</div>
                          ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Conclusions({ view }: { view: ProcessView }) {
  const projects = Object.entries(view.conclusions);
  if (projects.length === 0) return null;
  return (
    <Card>
      <CardHead
        title="Выводы вашего агента"
        subtitle="Получены по правилам ведомства из действующих сведений."
      />
      {projects.map(([code, fields]) => (
        <dl className="exchange-facts" key={code}>
          <div>
            <dt>{isProject(code) ? 'Проект' : 'Предмет'}</dt>
            <dd>{subjectName(code)}</dd>
          </div>
          {Object.entries(fields).map(([name, row]) => (
            <div key={name}>
              <dt>{fieldLabel(name)}</dt>
              <dd>
                {conclusionText(name, row.value)} <span className="muted-text">правило {row.rule}</span>
              </dd>
            </div>
          ))}
        </dl>
      ))}
    </Card>
  );
}

function Journal({ entries }: { entries: JournalEntry[] }) {
  return (
    <Card>
      <CardHead
        title="Журнал обмена"
        subtitle="Только сообщения вашего ведомства и сработавшие у вас правила."
      />
      <details className="ng-log">
        <summary>Показать записи ({entries.length})</summary>
        <ol className="exchange-journal">
          {entries.map((entry) => {
            const { title, text, tone } = describeEntry(entry);
            const payload = Object.entries(entry.payload ?? {});
            return (
              <li key={entry.cursor} className={`exchange-entry exchange-entry--${tone}`}>
                <time dateTime={entry.at}>{new Date(entry.at).toLocaleTimeString('ru-RU')}</time>
                <div>
                  <strong>{title}</strong>
                  {text ? <p>{text}</p> : null}
                  {payload.length ? (
                    <details>
                      <summary>Что передано</summary>
                      <dl className="exchange-facts">
                        {payload.map(([name, value]) => (
                          <div key={name}>
                            <dt>
                              {name === 'project_code' && !isProject(String(value))
                                ? 'Предмет'
                                : fieldLabel(name)}
                            </dt>
                            <dd>{fieldValue(value)}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      </details>
    </Card>
  );
}
