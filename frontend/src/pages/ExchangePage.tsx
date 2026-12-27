import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
import { ExchangeLog, Conclusions } from '../components/exchange/ExchangeLog';
import { PlanMap } from '../components/exchange/PlanMap';
import { ScenarioIntro, Scenarios, Evidence } from '../components/exchange/Scenarios';
import { Welcome, NextAction, Stages, activeStage, AgencyIndex } from '../components/exchange/PlanGuide';
import { Badge, Button, Card, CardHead, Icon, InfoNote } from '../components/ui';
import { formatDateTime } from '../lib/dates';
import { knowledgeApi } from '../api/knowledgeClient';
import { messageOf, useActionKey } from '../lib/actions';
import {
  FINISHED,
  STATUSES,
  agencyName,
  boundText,
  choiceText,
  describeGap,
  describeSubsidy,
  describeViolation,
  messageName,
  needText,
  runLabel,
  signed,
} from '../lib/exchange';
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
  const atlas = section === 'atlas';
  const inbox = !planPage && !agencyPage && !atlas;
  const canEdit = canStart || isAgency;
  const switchPage = (target: string, tab?: string) => {
    const q = new URLSearchParams();
    if (selected) q.set('process', selected);
    if (target !== 'tasks') q.set('section', target);
    if (tab) q.set(target === 'plans' ? 'stage' : 'panel', tab);
    setParams(q);
  };
  const openStage = (next: string) => switchPage('plans', next);
  const workTitle = atlas
    ? 'Карта плана'
    : agencyPage
      ? 'Ведомства'
      : planPage
        ? 'Бюджетные планы'
        : 'Мои задачи';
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
        <Answered view={view} disabled={offline} onSent={refresh} onError={report} />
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
    ['map', 'Мой журнал'],
    ['directory', 'Все ведомства'],
    ...(canEdit ? [['risks', 'Риски']] : []),
    ...(isAgency ? [['facts', 'Сведения']] : []),
  ];
  const empty = (text: string) => <div className="card ng-muted">{text}</div>;
  const primary = (
    <Button
      onClick={() => void start()}
      disabled={starting || offline}
      variant="secondary"
      title="Создать отдельный учебный план с четырьмя заявками и сразу отправить его на согласование"
    >
      <Icon name="plus" size={16} />
      {starting ? 'Запускаем…' : 'Новый учебный план'}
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
      <header className="desk-page">
        <h1 className="page-title">{workTitle}</h1>
        {!library && !draft && processes && processes.length > 0 && (
          <div className="ng-context">
            <label>
              <select
                aria-label="Согласование"
                value={currentPlan ? (selected ?? '') : ''}
                title={
                  currentPlan
                    ? (currentPlan.plan_name || currentPlan.process_id) +
                      ' · ' +
                      formatDateTime(currentPlan.updated_at)
                    : undefined
                }
                onChange={(e) => open(e.target.value)}
              >
                {!currentPlan && (
                  <option disabled value="">
                    Выберите согласование
                  </option>
                )}
                {processes.map((item) => (
                  <option
                    key={item.process_id}
                    value={item.process_id}
                    title={formatDateTime(item.updated_at)}
                  >
                    {item.plan_id ? 'План № ' + item.plan_id : 'Согласование ' + item.process_id}
                    {item.plan_name ? ' · ' + item.plan_name : ''}
                    {item.plan_id ? ' · ' + item.process_id : ''}
                    {selected !== item.process_id && ' · ' + (STATUSES[item.status]?.label ?? item.status)}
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
                  <time dateTime={updatedAt}>
                    Обновлено {new Date(updatedAt).toLocaleTimeString('ru-RU')}
                  </time>
                )}
              </div>
            )}
          </div>
        )}

        <div className="desk-actions">
          {' '}
          {!library && canStart && view && revised && (
            <Button onClick={() => void start(view.plan_id)} disabled={starting || offline}>
              Согласовать новую версию плана
            </Button>
          )}
          {canStart && view && inbox && primary}
        </div>
      </header>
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
      {atlas && <PlanMap key={view?.process_id ?? 'empty'} view={view} entries={journal} />}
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
                {log}
                <Conclusions view={view} />
              </>
            ) : (
              empty('Связи появятся после первой доставки. В разделе «Все ведомства» можно посмотреть роли.')
            ))}
        </>
      )}
      {inbox && focus && !selected && processes && !processes.some((r) => r.process_id === focus) && (
        <InfoNote title="Это согласование пока недоступно в выбранном кабинете">
          Если ведомство получит запрос, страница обновится автоматически. Можно сменить роль или выбрать
          другое согласование.
        </InfoNote>
      )}
      {inbox && processes?.length === 0 && !focus && (
        <Welcome user={user} disabled={offline || starting} start={() => void start()} />
      )}
      {view && !library && !agencyPage && !atlas && (
        <div key={view.process_id}>
          <Stages view={view} open={openStage} selected={inbox ? '' : stage} />
          {inbox && (
            <>
              <NextAction user={user} view={view} open={openStage} />
              {asks}
              {view.approval?.actions.length ? approval : null}
              {!canStart && selected && processes && processes.length > 1 && (
                <OtherTasks items={processes} current={selected} onOpen={open} />
              )}
              {performing && user.agency !== 'FINANCE' && execution}
              {runs}
              {view.approval?.actions.length ? null : approval}
              {!runs && journal.length > 0 && log}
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
              {log}
              <Conclusions view={view} />
            </>
          )}
          {planPage && stage === 'result' && (
            <>
              {runs ?? (
                <Card>
                  <ScenarioIntro />
                  <p>
                    {['FINANCE', 'CONTROL'].includes(user.agency)
                      ? 'Числа появятся после расчёта.'
                      : 'Сводный расчёт доступен участникам бюджетного процесса. Выводы вашего агента находятся в разделе согласования.'}
                  </p>
                </Card>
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

type ResultTab = 'scenarios' | 'evidence' | 'variants';

function Runs({
  runs,
  view,
  detailed,
  onError,
}: {
  runs: RunSummary[];
  view: ProcessView;
  detailed: boolean;
  onError: (reason: unknown) => void;
}) {
  const [active, setActive] = useState<{ id: number; tab: ResultTab }>();
  const selected = runs.find((r) => r.run_id === active?.id) ?? runs.at(-1)!;
  const tab = active?.tab ?? (detailed ? 'scenarios' : 'evidence');
  const [data, setData] = useState<RunDetails | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const id = selected.run_id;
  const details = data?.run_id === id ? data : null;
  useEffect(() => {
    if (!detailed) return;
    let current = true;
    setFailed(false);
    exchangeApi
      .getRun(id)
      .then((r) => {
        if (current) setData(r);
      })
      .catch((e) => {
        if (current) {
          setFailed(true);
          onError(e);
        }
      });
    return () => {
      current = false;
    };
  }, [id, detailed, onError, retry]);
  return (
    <Card className="story-runs">
      <CardHead
        title="Как менялся выбор"
        subtitle={
          runs.length > 1
            ? 'Выберите строку, чтобы увидеть расчёт по сценариям и решения ведомств.'
            : undefined
        }
      />
      <div className="run-ledger">
        {[...runs].reverse().map((run, index) => {
          const current = index === 0 && view.status !== 'superseded';
          const { label, tone } = runLabel(run, current);
          const chosen =
            choiceText(run.chosen, run.volumes) || (run.gap ? 'Отбор остановлен' : 'Нет допустимого набора');
          const line = (
            <>
              <span className="run-number">
                Расчёт № {run.number}
                <Badge tone={tone}>{label}</Badge>
              </span>
              <strong className="exchange-choice">{chosen}</strong>
              {run.effect != null && (
                <>
                  <span>
                    Худший эффект <b>{signed(run.effect)} млн</b> · {run.worst_scenario}
                  </span>
                  <span>
                    Бюджет <b>{formatNumber(run.reserve)} млн</b>
                  </span>
                  <span>
                    Работа <b>{formatNumber(run.hours)} ч</b>
                  </span>
                </>
              )}
              {runs.length > 1 && (
                <span className="run-pick" aria-hidden="true">
                  {run.run_id === id && <Icon name="check" size={14} />}
                </span>
              )}
            </>
          );
          return runs.length > 1 ? (
            <button
              type="button"
              key={run.run_id}
              aria-pressed={id === run.run_id}
              className="run-line"
              onClick={() => setActive({ id: run.run_id, tab })}
            >
              {line}
            </button>
          ) : (
            <div className="run-line" key={run.run_id}>
              {line}
            </div>
          );
        })}
      </div>
      <div className="run-context">
        {selected.gap && <p>{describeGap(selected.gap)}</p>}
        {boundText(selected) && <p>{boundText(selected)}</p>}
        {!!selected.waiting_for.length && (
          <p>
            {selected === runs.at(-1) && view.status !== 'superseded'
              ? 'Ждём подтверждения'
              : 'Тогда ждали подтверждения'}{' '}
            — {selected.waiting_for.map(needText).join(', ')}.
          </p>
        )}
        {selected.subsidies?.map((s) => (
          <p key={s.code}>{describeSubsidy(s)}</p>
        ))}
      </div>
      <nav className="ng-subnav result-tabs" aria-label="Данные расчёта">
        {(
          [
            ['scenarios', 'Сценарии'],
            ['evidence', 'Решения ведомств'],
            ['variants', 'Все наборы и причины'],
          ] as const
        ).map(
          ([key, title]) =>
            (detailed || key === 'evidence') && (
              <button
                key={key}
                type="button"
                aria-current={tab === key ? 'page' : undefined}
                onClick={() => setActive({ id, tab: key })}
              >
                {title}
              </button>
            ),
        )}
      </nav>
      {tab === 'evidence' ? (
        <Evidence run={selected} view={view} />
      ) : details ? (
        tab === 'variants' ? (
          <Variants run={details} />
        ) : (
          <Scenarios key={id} run={details} />
        )
      ) : failed ? (
        <Button variant="secondary" onClick={() => setRetry((r) => r + 1)}>
          Загрузить расчёт снова
        </Button>
      ) : (
        <p role="status">Загружаем условия расчёта…</p>
      )}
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
