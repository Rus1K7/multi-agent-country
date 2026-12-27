import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  exchangeApi,
  type JournalEntry,
  type ProcessSummary,
  type ProcessView,
  type SessionUser,
} from '../api/exchangeClient';
import { AgencyFacts } from '../components/exchange/AgencyFacts';
import { AidCard } from '../components/exchange/Aid';
import { Income } from '../components/exchange/Income';
import { CorrectionCard, ExecutionCards } from '../components/exchange/Execution';
import { CorrectionReason } from '../components/exchange/usePlanEditor';
import { AllocationCard, ApprovalCard } from '../components/exchange/Approval';
import { BudgetPolicyCard } from '../components/exchange/Budget';
import { ComparisonCard, SensitivityCard } from '../components/exchange/Comparison';
import { Runs } from '../components/exchange/RunExplorer';
import { LoanCard } from '../components/exchange/Debt';
import { ProjectsCard } from '../components/exchange/Projects';
import { ObligationsCard } from '../components/exchange/Obligations';
import { Risks } from '../components/exchange/Risks';
import { Subsidies } from '../components/exchange/Subsidies';
import { TaskCard } from '../components/exchange/TaskCard';
import { PlanLibrary } from '../components/exchange/PlanLibrary';
import { OtherTasks, usePlanIndex } from '../components/exchange/OtherTasks';
import { ExchangeLog, Conclusions, brief } from '../components/exchange/ExchangeLog';
import { deliveries, replyFor } from '../lib/dispatches';
import { PlanMap } from '../components/exchange/PlanMap';
import { ScenarioIntro } from '../components/exchange/Scenarios';
import { Welcome, NextAction, Stages, AgencyIndex } from '../components/exchange/PlanGuide';
import { planPath, planLocation, activeStage, type Stage } from '../lib/workspace';
import { Badge, Button, Card, CardHead, Icon, InfoNote, Modal } from '../components/ui';
import { formatDateTime } from '../lib/dates';
import { knowledgeApi } from '../api/knowledgeClient';
import { messageOf, useActionKey } from '../lib/actions';
import { FINISHED, STATUSES, agencyName, describeGap, messageName } from '../lib/exchange';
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
  const [picker, setPicker] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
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
  const index = usePlanIndex(canStart ? null : processes, selected, library || picker);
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
        if (!selected && !library && !draft && items[0]) {
          const candidate = focus ? items.find((row) => row.process_id === focus) : items[0];
          if (candidate) open(candidate.process_id);
        }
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
    : view?.status === 'review' && view.approval?.next?.step === 'government'
      ? { label: 'На согласовании у Правительства', tone: 'info' as const }
      : view
        ? STATUSES[view.status]
        : null;

  const refresh = () => setPulse((value) => value + 1);
  const props = { disabled: offline, onError: report, onSaved: refresh };
  const editors = { ...props, planId: draft || view?.plan_id };
  const { stage, panel } = planLocation(params, view);
  const edit = params.get('edit') || 'projects';
  const canEdit = canStart || isAgency;
  const openStage = (next: Stage, tab?: string) => {
    const q = new URLSearchParams({ stage: next });
    if (selected) q.set('process', selected);
    if (tab) q.set('panel', tab);
    if (stage === 'result' && next === stage && params.has('run')) q.set('run', params.get('run')!);
    setParams(q);
  };
  function closeLibrary() {
    setPicker(false);
    if (library) setParams(selected ? { process: selected } : {}, { replace: true });
  }
  function backToPlan() {
    const to = location.state?.returnTo;
    if (typeof to === 'string' && to.startsWith('/exchange') && to !== location.pathname + location.search)
      navigate(to);
    else setParams(selected ? { process: selected } : {});
  }
  const log = view && <ExchangeLog key={view.process_id} view={view} entries={journal} />;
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
        <Answered view={view} entries={journal} disabled={offline} onSent={refresh} onError={report} />
      ) : null}
    </>
  );
  const approval = view?.approval && (
    <ApprovalCard
      key={view.approval.run_id}
      run={view.runs?.at(-1)}
      approval={view.approval}
      allocation={view.allocation}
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
  const empty = (text: string) => <div className="card ng-muted">{text}</div>;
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
  const planNumber = view?.plan_id ?? currentPlan?.plan_id;
  const title = draft
    ? 'Черновик № ' + draft
    : planNumber
      ? 'План № ' + planNumber
      : selected
        ? 'Согласование № ' + selected.replace(/^p/, '')
        : 'Бюджетные планы';
  const subtitle = draft ? (draftInfo?.id === draft ? draftInfo.name : '') : currentPlan?.plan_name;
  const taskView = !!view?.tasks.length || !!view?.answered?.length;
  const reading = panel === 'directory' || (panel === 'risks' && canEdit);
  const choose = (processId: string) => {
    closeLibrary();
    if (processId === selected) return;
    if (!view || reading) {
      setParams({ process: processId });
      return;
    }
    const q = new URLSearchParams({ process: processId, stage });
    if (panel && panel !== 'request' && !['compare', 'sensitivity', 'allocation', 'aid'].includes(panel))
      q.set('panel', panel);
    if (stage === 'edit' && params.has('edit')) q.set('edit', edit);
    setParams(q);
  };
  const nav = (label: string, items: (string[] | false)[], pick = panel) => {
    const choices = items.filter((i): i is string[] => !!i);
    if (choices.length < 2) return null;
    return (
      <nav className="plan-sub" aria-label={label}>
        {choices.map(([key, text]) => (
          <button key={key} type="button" aria-pressed={pick === key} onClick={() => openStage(stage, key)}>
            {text}
          </button>
        ))}
      </nav>
    );
  };
  const details = !!view?.runs?.length && ['FINANCE', 'CONTROL'].includes(user.agency);
  const allocation = view?.allocation && (
    <AllocationCard
      allocation={view.allocation}
      planId={view.plan_id}
      status={view.status}
      onError={report}
    />
  );
  const exchangeTab =
    panel === 'log' || panel === 'conclusions' || panel === 'scheme'
      ? panel
      : taskView
        ? 'request'
        : 'scheme';
  const run = view?.runs?.at(-1);
  const canCompare = !!view && (view.revision > 1 || (view.plan_revision ?? 0) > 1);
  const canCheck = run?.certainty === 'optimal' && !run.preliminary && run.result === 'ok';
  const resultTab =
    details &&
    (panel === 'variants' ||
      panel === 'evidence' ||
      (canCompare && panel === 'compare') ||
      (canCheck && panel === 'sensitivity'))
      ? panel
      : 'scenarios';
  const approveTab = allocation && panel === 'allocation' ? 'allocation' : 'decision';
  const executeTab =
    allocation && panel === 'allocation'
      ? 'allocation'
      : panel === 'aid' && AID_SEATS.includes(user.agency)
        ? 'aid'
        : 'reports';
  const hint = view && <NextAction user={user} view={view} open={openStage} />;
  const current = view && activeStage(view);
  const goToCurrent = {
    edit: 'К подготовке',
    map: view?.tasks.length ? 'К запросу' : 'К обмену',
    result: 'К расчёту',
    approve: 'К утверждению',
    execute: 'К исполнению',
  };
  const showGuide =
    view &&
    stage === current &&
    stage !== 'execute' &&
    !reading &&
    !view.busy &&
    !(stage === 'map' && (exchangeTab === 'log' || exchangeTab === 'conclusions')) &&
    (stage !== 'approve' || approveTab === 'decision');
  return (
    <div className="ng-workspace plan-work">
      <header className="plan-title">
        <div className="plan-identity">
          <h1>
            {title}
            {subtitle && <span> · {subtitle}</span>}
          </h1>
          {view && status && (
            <div className="plan-meta-line">
              <Badge tone={status.tone}>{status.label}</Badge>
              <span>Версия плана {view.revision}</span>
              {updatedAt && (
                <time dateTime={updatedAt}>Обновлено {new Date(updatedAt).toLocaleTimeString('ru-RU')}</time>
              )}
            </div>
          )}
        </div>
        <div className="plan-controls">
          <Button size="sm" variant="secondary" onClick={() => setPicker(true)}>
            <Icon name="wallet" size={16} />
            Все планы
          </Button>
          {!canStart && selected && processes && processes.length > 1 && !reading && (
            <OtherTasks
              items={processes}
              current={selected}
              tasks={index}
              onOpen={(id) => setParams({ process: id })}
            />
          )}
          {current && current !== stage && !reading && !revised && (
            <Button size="sm" onClick={() => openStage(current)}>
              {goToCurrent[current]} <Icon name="arrow" size={15} />
            </Button>
          )}
          {canStart && view && revised && (
            <Button onClick={() => void start(view.plan_id)} disabled={starting || offline}>
              Согласовать новую версию плана
            </Button>
          )}
        </div>
      </header>
      {(library || picker) && (
        <Modal title="Все планы" size="md" onClose={closeLibrary}>
          {processes ? (
            <PlanLibrary
              processes={processes.map((item) => ({
                ...item,
                plan_id:
                  item.plan_id ??
                  (item.process_id === selected ? view?.plan_id : index.get(item.process_id)?.plan),
              }))}
              current={selected}
              onPick={choose}
              finance={canStart}
              disabled={offline || starting}
              startExample={() => {
                closeLibrary();
                void start();
              }}
              openDraft={(id) => {
                setPicker(false);
                setParams({ section: 'plans', draft: String(id) });
              }}
              onError={report}
            />
          ) : (
            <p>{error || 'Загружаем планы…'}</p>
          )}
        </Modal>
      )}
      {starting && <p role="status">Отправляем заявки ведомствам…</p>}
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
      {processes === null && !error && !offline && <p role="status">Загружаем доступные планы…</p>}
      {draft > 0 && draftInfo?.id === draft && (
        <div key={'draft-' + draft}>
          <section className="ng-action">
            <div>
              <h2>Подготовьте план перед отправкой</h2>
              <p>
                Версия {draftInfo.revision}. Сохраните изменения в каждом разделе. После отправки ведомства
                начнут обмениваться запросами.
              </p>
            </div>
            <Button disabled={starting || offline} onClick={() => void start(draft)}>
              Начать согласование <Icon name="arrow" />
            </Button>
          </section>
          {editor}
        </div>
      )}
      {!draft &&
        !selected &&
        !reading &&
        focus &&
        processes &&
        !processes.some((r) => r.process_id === focus) && (
          <InfoNote title="У этого кабинета пока нет доступа к выбранному плану">
            Когда придёт запрос, страница обновится автоматически. Другой план можно выбрать в списке «Все
            планы».
          </InfoNote>
        )}
      {!draft && !selected && !reading && processes?.length === 0 && !focus && (
        <Welcome user={user} disabled={offline || starting} start={() => void start()} />
      )}
      {reading && (
        <div className="tool-return">
          <Button variant="secondary" onClick={backToPlan}>
            ← К плану
          </Button>
        </div>
      )}
      {panel === 'directory' && <AgencyIndex user={user} />}
      {panel === 'risks' && canEdit && <Risks disabled={offline} onError={report} />}
      {view && !draft && !reading && (
        <div key={view.process_id}>
          <Stages view={view} selected={stage} open={openStage} />
          {showGuide && hint}
          {stage === 'edit' &&
            (canStart ? (
              <CorrectionReason.Provider value={reason}>
                {['signed', 'execution'].includes(view.status) && (
                  <CorrectionCard reason={reason} onReason={setReason} />
                )}
                {editor}
              </CorrectionReason.Provider>
            ) : isAgency ? (
              <AgencyFacts {...editors} />
            ) : (
              empty(
                'Заявки и бюджет готовит Минфин. На следующем этапе можно увидеть запросы и ответы ведомств.',
              )
            ))}
          {stage === 'map' && (
            <>
              {nav(
                'Обмен ведомств',
                [
                  taskView && ['request', view.tasks.length ? 'Ответить на запрос' : 'Отправлено'],
                  ['scheme', 'Схема обмена'],
                  ['log', 'Журнал'],
                  ['conclusions', 'Выводы по заявкам'],
                ],
                exchangeTab,
              )}
              {exchangeTab === 'request' && asks}
              {exchangeTab === 'scheme' && <PlanMap view={view} entries={journal} />}
              {exchangeTab === 'log' && log}
              {exchangeTab === 'conclusions' && <Conclusions view={view} />}
            </>
          )}
          {stage === 'result' && (
            <>
              {details &&
                nav(
                  'Анализ расчёта',
                  [
                    ['scenarios', 'Сценарии'],
                    ['evidence', 'Решения ведомств'],
                    ['variants', 'Наборы и бюджет'],
                    canCompare && ['compare', 'Сравнение версий'],
                    canCheck && ['sensitivity', 'Устойчивость'],
                  ],
                  resultTab,
                )}
              {!['compare', 'sensitivity'].includes(resultTab) &&
                (runs ?? (
                  <Card>
                    <ScenarioIntro />
                    <p>
                      {['FINANCE', 'CONTROL'].includes(user.agency)
                        ? 'Числа появятся после расчёта.'
                        : 'Сводный расчёт доступен участникам бюджетного процесса. Выводы вашего ведомства находятся в разделе «Обмен».'}
                    </p>
                  </Card>
                ))}
              {resultTab === 'compare' && (
                <ComparisonCard
                  key={view.plan_id}
                  planId={view.plan_id}
                  refresh={view.process_id + ' ' + view.status}
                  onError={report}
                />
              )}
              {resultTab === 'sensitivity' && run && (
                <SensitivityCard key={run.run_id} run={run} disabled={offline} onError={report} />
              )}
            </>
          )}
          {stage === 'approve' && (
            <>
              {nav(
                'Документы утверждения',
                [['decision', 'Решения'], !!allocation && ['allocation', 'Роспись бюджета']],
                approveTab,
              )}
              {approveTab === 'allocation'
                ? allocation
                : (approval ??
                  empty(
                    'После расчёта Финконтроль проверит цифры. Затем план согласует Правительство, Парламент утвердит лимиты, а руководитель Минфина подпишет роспись.',
                  ))}
            </>
          )}
          {stage === 'execute' &&
            (performing ? (
              <>
                {nav(
                  'Исполнение бюджета',
                  [
                    ['reports', 'План и факт'],
                    !!allocation && ['allocation', 'Роспись бюджета'],
                    AID_SEATS.includes(user.agency) && ['aid', 'Помощь при ЧС'],
                  ],
                  executeTab,
                )}
                {executeTab === 'reports' && <ExecutionCards view={view} user={user} {...props} />}
                {executeTab === 'allocation' && allocation}
                {executeTab === 'aid' && (
                  <AidCard processId={view.process_id} status={view.status} {...props} />
                )}
              </>
            ) : (
              empty(
                'Исполнение откроется после подписания росписи. Здесь ведомства указывают фактические показатели и платежи.',
              )
            ))}
        </div>
      )}
    </div>
  );
}

/** Вопросы, на которые ведомство уже ответило. */
function Answered({
  view,
  entries,
  disabled,
  onSent,
  onError,
}: {
  view: ProcessView;
  entries: JournalEntry[];
  disabled: boolean;
  onSent: () => void;
  onError: (reason: unknown) => void;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const tasks = view.answered ?? [];
  const messages = deliveries(entries, view.agency);
  const task = tasks.find((item) => item.request_id === opened);
  return (
    <>
      <Card className="sent-answers">
        <CardHead title="Ваши ответы" />
        <ul>
          {tasks.map((item) => {
            const sent = replyFor(messages, view.agency, item);
            return (
              <li key={item.request_id}>
                <div>
                  <b>
                    {agencyName(item.sender)} ·{' '}
                    {item.other_project
                      ? `проекты ${item.project_code} и ${item.other_project}`
                      : 'проект ' + item.project_code}
                  </b>
                  <p>{sent ? brief(sent) : messageName(item.type)}</p>
                </div>
                {sent && (
                  <Link
                    className="choice-link"
                    to={planPath(view.process_id, 'map', 'log')}
                    state={{ delivery: sent.event.cursor }}
                  >
                    Открыть в журнале <Icon name="arrow" size={14} />
                  </Link>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setOpened(opened === item.request_id ? null : item.request_id)}
                >
                  {opened === item.request_id ? 'Закрыть' : 'Исправить ответ'}
                </Button>
              </li>
            );
          })}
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
