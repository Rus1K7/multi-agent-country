import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  exchangeApi,
  type JournalEntry,
  type PlanView,
  type ProcessSummary,
  type ProcessView,
  type SessionUser,
} from '../api/exchangeClient';
import { AgencyFacts } from '../components/exchange/AgencyFacts';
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
import { PlanLibrary, NewPlan } from '../components/exchange/PlanLibrary';
import { OtherTasks, usePlanIndex } from '../components/exchange/OtherTasks';
import { ExchangeLog, Conclusions, brief } from '../components/exchange/ExchangeLog';
import { deliveries, replyFor } from '../lib/dispatches';
import { AgentNetwork } from '../components/exchange/AgentNetwork';
import { PlanMap } from '../components/exchange/PlanMap';
import { ScenarioIntro } from '../components/exchange/Scenarios';
import { Welcome, NextAction, Stages, AgencyIndex } from '../components/exchange/PlanGuide';
import { planPath, planLocation, activeStage, planStatus, versionState, type Stage } from '../lib/workspace';
import { Badge, Button, Card, CardHead, Icon, InfoNote, Modal } from '../components/ui';
import { formatDateTime } from '../lib/dates';
import { knowledgeApi } from '../api/knowledgeClient';
import { messageOf, useActionKey } from '../lib/actions';
import { FINISHED, agencyName, messageName } from '../lib/exchange';
import { useActiveAllocation, useRevision, useRunData } from '../components/exchange/usePlanFlow';
import { PlanSummary } from '../components/exchange/PlanSummary';
import { GapAction, RevisionAction, ShortfallSchedule } from '../components/exchange/PlanRecovery';
import { ApiError } from '../types';
import { useSeat } from './SeatShell';

const FAST = 700;
const SLOW = 3000;

export default function ExchangePage() {
  const { user, leave } = useSeat();
  return <Workspace key={user.login} user={user} onSessionLost={leave} />;
}

function Workspace({ user, onSessionLost }: { user: SessionUser; onSessionLost: () => void }) {
  const { switchRole } = useSeat();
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
  const [summary, setSummary] = useState(false);
  const [pulse, setPulse] = useState(0);
  const after = useRef<string | null>(null);
  const planKey = useActionKey();
  const startKey = useActionKey();
  const canStart = user.actions.includes('start_process');
  const draft =
    section === 'plans' && canStart && !selected && /^\d+$/.test(params.get('draft') ?? '')
      ? Number(params.get('draft'))
      : 0;
  const creating = canStart && params.get('new') === '1';
  const library = !creating && section === 'plans' && !draft && !params.has('stage');
  const index = usePlanIndex(
    canStart ? null : processes,
    selected,
    library || picker || (!!view && FINISHED.includes(view.status)),
  );
  const [draftInfo, setDraftInfo] = useState<PlanView | null>(null);
  const [reason, setReason] = useState('');
  const isAgency = user.actions.includes('edit_facts');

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

  const watched = useRevision(view?.plan_id, !!view && FINISHED.includes(view.status), pulse, report);
  const knownProcesses =
    processes?.map((item) => ({
      ...item,
      plan_id:
        item.plan_id ?? (item.process_id === selected ? view?.plan_id : index.get(item.process_id)?.plan),
    })) ?? [];
  const { revision, latest, revised } = versionState(view, knownProcesses, watched);
  const activeDraft = draftInfo?.id === draft ? draftInfo : undefined;
  const draftProcess =
    activeDraft &&
    knownProcesses.find((row) => row.plan_id === draft && row.revision === activeDraft.revision);
  useEffect(() => {
    if (!draft) {
      setDraftInfo(null);
      return;
    }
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
        if (!selected && !library && !creating && !draft && items[0]) {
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
  }, [selected, pulse, open, report, draft, library, focus, creating]);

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
  async function start(planId?: number, expected?: number): Promise<void> {
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      const plan: Pick<PlanView, 'id' | 'revision'> & Partial<PlanView> =
        planId === undefined
          ? await exchangeApi.createPlan(planKey.current())
          : await exchangeApi.getPlan(planId);
      if (expected != null && plan.revision !== expected) {
        setError('Версия плана изменилась. Проверьте обновлённые условия перед отправкой.');
        refresh();
        return;
      }
      const { latest } = await knowledgeApi.versions();
      const process = await exchangeApi.startProcess(
        plan.id, plan.revision, latest, startKey.current(),
        plan.profile, plan.inputs?.selected_scenarios,
      );
      planKey.reset();
      startKey.reset();
      setParams({ process: process.process_id });
    } catch (reason) {
      startKey.settle(reason);
      if (planId === undefined) planKey.settle(reason);
      if (planId && reason instanceof ApiError && reason.code === 'process_exists') {
        try {
          const { items } = await exchangeApi.listProcesses();
          const existing = items.find((row) => row.plan_id === planId && row.revision === expected);
          if (existing) {
            setParams({ process: existing.process_id });
            return;
          }
        } catch (e) {
          report(e);
          return;
        }
      }
      report(reason);
    } finally {
      setStarting(false);
    }
  }

  const { stage, panel } = planLocation(params, view);
  const run = view?.runs?.at(-1);
  const gap = view?.status === 'review' && !revised ? run?.gap : null;
  const status = view && planStatus(view, revised);
  const runData = useRunData(view, stage, params.get('run'), report);
  const dates = runData.details?.run_id === run?.run_id ? runData.details?.snapshot.calendar : undefined;
  const shortfall = gap && dates?.find((r) => r.date === gap.date && r.source === gap.source);
  const refresh = () => setPulse((value) => value + 1);
  const props = { disabled: offline, onError: report, onSaved: refresh };
  const edit = params.get('edit') || 'projects';
  const canEdit = canStart || isAgency;
  const showDraft = (id: number) => {
    setPicker(false);
    setParams({ section: 'plans', draft: String(id), edit });
  };
  function afterSave() {
    refresh();
    if (canStart && view) showDraft(view.plan_id);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  const editingPlan = draft || view?.plan_id;
  const editors = { ...props, planId: editingPlan, onSaved: afterSave };
  const activeAllocation = useActiveAllocation(
    canStart && (draft || stage === 'edit') ? editingPlan : undefined,
    activeDraft?.revision ?? revision,
    report,
  );
  const needsReason = activeAllocation || (!!view && ['signed', 'execution'].includes(view.status));
  const openStage = (next: Stage, tab?: string) => {
    const q = new URLSearchParams({ stage: next });
    if (selected) q.set('process', selected);
    if (tab) q.set('panel', tab);
    if (stage === 'result' && next === stage && params.has('run')) q.set('run', params.get('run')!);
    setParams(q);
  };
  function createPlan() {
    if (!canStart) {
      switchRole(
        'minfin',
        undefined,
        '/exchange?new=1' + (selected ? '&focus=' + encodeURIComponent(selected) : ''),
      );
      return;
    }
    const q = new URLSearchParams(params);
    q.set('new', '1');
    setParams(q);
  }
  function cancelCreation() {
    const q = new URLSearchParams(params);
    q.delete('new');
    if (!selected && !draft) q.delete('section');
    setParams(q, { replace: true });
  }
  function openDraft(id: number) {
    setPicker(false);
    setParams({ section: 'plans', draft: String(id) }, { replace: creating });
  }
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
      onDecided={() => {
        refresh();
        if (view.approval?.next?.step === 'financing' && user.agency === 'TREASURY') {
          setParams({ process: view.process_id }, { replace: true });
        }
      }}
      onError={report}
    />
  );
  const runs = view?.runs?.length ? (
    <Runs
      key={'runs-' + view.process_id}
      runs={view.runs}
      view={view}
      data={runData}
      archived={revised || FINISHED.includes(view.status)}
      detailed={['FINANCE', 'CONTROL'].includes(user.agency)}
    />
  ) : null;
  const performing = view && ['signed', 'execution', 'superseded'].includes(view.status);
  const financeEditors = [
    ['projects', 'Заявки', <ProjectsCard {...editors} />],
    [
      'income',
      'Доходы',
      <Income planId={editors.planId} disabled={offline} onPublished={afterSave} onError={report} />,
    ],
    [
      'obligations',
      'Обязательства',
      <ObligationsCard
        {...editors}
        focusCode={params.get('obligation') ?? undefined}
        shortfall={shortfall || undefined}
        onFocusChange={(code) => {
          // При открытии из реестра показываем тот же расчёт, что и при переходе из предупреждения.
          if (code ? !gap?.codes?.includes(code) : !params.has('obligation')) return;
          const q = new URLSearchParams(params);
          if (code) q.set('obligation', code);
          else q.delete('obligation');
          setParams(q, { replace: true });
        }}
      />,
    ],
    ['loan', 'Заём и кредит', <LoanCard {...editors} />],
    ['policy', 'Фонд и резерв', <BudgetPolicyCard {...editors} />],
    ['subsidies', 'Субсидии', <Subsidies {...editors} />],
  ] as const;
  const empty = (text: string) => <div className="card ng-muted">{text}</div>;
  const editor = (
    <CorrectionReason.Provider value={reason}>
      {needsReason && <CorrectionCard reason={reason} onReason={setReason} />}
      <nav className="ng-subnav" aria-label="Условия плана">
        {financeEditors.map(([key, title]) => (
          <button
            type="button"
            key={key}
            aria-current={edit === key ? 'page' : undefined}
            onClick={() => {
              const q = new URLSearchParams(params);
              q.delete('obligation');
              q.set('edit', key);
              q.set('stage', 'edit');
              setParams(q);
            }}
          >
            {title}
          </button>
        ))}
      </nav>
      {financeEditors.find(([key]) => key === edit)?.[2] ?? financeEditors[0][2]}
    </CorrectionReason.Provider>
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
    if (
      !view ||
      reading ||
      knownProcesses.some((p) => p.process_id === processId && p.plan_id === view.plan_id)
    ) {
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
    panel === 'log' || panel === 'conclusions' || panel === 'scheme' || panel === 'network'
      ? panel
      : taskView && !revised
        ? 'request'
        : 'network';
  const onNetwork = stage === 'map' && exchangeTab === 'network';
  const canCompare = !!view && revision > 1;
  const canCheck = !gap && run?.certainty === 'optimal' && !run.preliminary && run.result === 'ok';
  const showSchedule = gap?.source === 'CONTRACTS' && gap.rule === 'alpha_cash';
  const resultTab =
    showSchedule && (!panel || panel === 'deadline')
      ? 'deadline'
      : details &&
          (panel === 'variants' ||
            panel === 'evidence' ||
            (canCompare && panel === 'compare') ||
            (canCheck && panel === 'sensitivity'))
        ? panel
        : 'scenarios';
  const approveTab = allocation && panel === 'allocation' ? 'allocation' : 'decision';
  const hint = view && <NextAction user={user} view={view} stage={stage} open={openStage} />;
  const current = view && activeStage(view);
  const goToCurrent = {
    edit: 'К подготовке',
    map: view?.tasks.length ? 'К запросу' : 'К обмену',
    result: 'К расчёту',
    approve: 'К утверждению',
    execute: 'К исполнению',
  };
  const returned = view?.status === 'returned';
  const waiting = view?.status === 'waiting';
  const blocked =
    gap ||
    (view?.status === 'review' && run && run.result !== 'ok') ||
    waiting ||
    returned ||
    view?.status === 'failed';
  const showGuide =
    view &&
    !revised &&
    !gap &&
    !reading &&
    !view.busy &&
    ((stage === current &&
      stage !== 'execute' &&
      !(stage === 'map' && (exchangeTab === 'log' || exchangeTab === 'conclusions')) &&
      (stage !== 'approve' || approveTab === 'decision')) ||
      (blocked && (stage === 'result' || stage === 'approve' || stage === 'execute')) ||
      returned);
  const contractLink = stage === 'edit' && edit === 'obligations' && !!params.get('obligation');
  const needsFinance = contractLink && !canStart && !revised;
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
          {details && view && run && !reading && (
            <Button size="sm" variant="secondary" onClick={() => setSummary(true)}>
              <Icon name="chart" size={16} /> Сводка
            </Button>
          )}
          {reading && (
            <Button variant="secondary" size="sm" onClick={backToPlan}>
              ← К плану
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={createPlan}>
            <Icon name="plus" size={16} />
            {canStart ? 'Новый план' : 'Новый план в Минфине'}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setPicker(true)}>
            <Icon name="wallet" size={16} />
            Все планы
          </Button>
          {!canStart && selected && processes && processes.length > 1 && !reading && (
            <OtherTasks
              items={processes.filter((item) => item.process_id !== latest?.process_id)}
              current={selected}
              tasks={index}
              onOpen={(id) => setParams({ process: id })}
            />
          )}
          {current &&
            current !== stage &&
            !reading &&
            !needsFinance &&
            !revised &&
            !gap &&
            (!showGuide || (!!view?.tasks.length && !(waiting && stage === 'approve'))) && (
              <Button size="sm" onClick={() => openStage(current)}>
                {goToCurrent[current]} <Icon name="arrow" size={15} />
              </Button>
            )}
        </div>
      </header>
      {summary && details && view && run && (
        <PlanSummary key={run.run_id} view={view} runId={run.run_id} finance={canStart}
          onClose={() => setSummary(false)} goNext={() => { setSummary(false); openStage('execute', 'next'); }}/>
      )}
      {creating && (
        <Modal title="Новый план" size="md" onClose={cancelCreation}>
          <NewPlan
            disabled={offline || starting}
            onError={report}
            openDraft={openDraft}
            cancel={cancelCreation}
          />
        </Modal>
      )}
      {(library || picker) && (
        <Modal title="Все планы" size="md" onClose={closeLibrary}>
          {processes ? (
            <PlanLibrary
              processes={knownProcesses}
              current={selected}
              currentStatus={status ?? undefined}
              onPick={choose}
              finance={canStart}
              disabled={offline || starting}
              startExample={() => {
                closeLibrary();
                void start();
              }}
              openDraft={openDraft}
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
      {!error &&
        !offline &&
        ((draft > 0 && !activeDraft) || (selected && !view && !library && !reading && processes)) && (
          <p role="status">Загружаем план…</p>
        )}
      {draft > 0 && activeDraft && (
        <div key={'draft-' + draft}>
          <section className="ng-action" role="status">
            <div>
              <h2>
                {draftProcess
                  ? 'Версия ' + activeDraft.revision + ' уже отправлена'
                  : activeDraft.revision > 1
                    ? 'Версия ' + activeDraft.revision + ' сохранена'
                    : 'Согласование всего плана'}
              </h2>
              {!draftProcess && (
                <p>
                  На проверку уйдёт весь план на {activeDraft.year} год
                  {activeDraft.inputs?.projects
                    ? ' с заявками ' + Object.keys(activeDraft.inputs.projects).join(', ')
                    : ''}
                  . Сценарии {activeDraft.inputs?.selected_scenarios?.join(', ') ?? 'S0–S3'}.
                  {activeDraft.inputs?.goal_weights && ' Веса целей № ' + activeDraft.inputs.goal_weights.version + '.'}
                </p>
              )}
            </div>
            {draftProcess ? (
              <Button onClick={() => setParams({ process: draftProcess.process_id })}>
                Открыть версию {activeDraft.revision}
              </Button>
            ) : (
              <Button disabled={starting || offline} onClick={() => void start(draft, activeDraft.revision)}>
                {activeDraft.revision > 1
                  ? 'Отправить версию ' + activeDraft.revision
                  : 'Начать согласование'}{' '}
                <Icon name="arrow" />
              </Button>
            )}
          </section>
          {!draftProcess && editor}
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
      {panel === 'directory' && <AgencyIndex user={user} process={selected} />}
      {panel === 'risks' && canEdit && <Risks disabled={offline} onError={report} />}
      {view && !draft && !reading && (
        <div key={view.process_id}>
          <Stages
            view={view}
            selected={stage}
            open={(next) => openStage(next, next === 'map' ? 'network' : undefined)}
            archived={revised}
          />
          {revised && (
            <RevisionAction
              view={view}
              latest={latest?.process_id}
              revision={revision}
              finance={canStart}
              disabled={starting || offline}
              onStart={() => void start(view.plan_id, revision)}
              onDraft={() => showDraft(view.plan_id)}
            />
          )}
          {needsFinance ? (
            <section className="ng-action">
              <h2>Договоры редактирует Минфин</h2>
              <Button onClick={() => switchRole('minfin', undefined, location.pathname + location.search)}>
                Открыть Минфин <Icon name="arrow" />
              </Button>
            </section>
          ) : (
            gap &&
            !contractLink && (
              <GapAction view={view} gap={gap} shortfall={shortfall || undefined} user={user} />
            )
          )}
          {showGuide && !needsFinance && !onNetwork && hint}
          {stage === 'edit' &&
            !revised &&
            !needsFinance &&
            (canStart ? (
              editor
            ) : isAgency && !returned ? (
              <AgencyFacts {...editors} />
            ) : returned ? null : (
              empty(
                'Заявки и бюджет готовит Минфин. На следующем этапе можно увидеть запросы и ответы ведомств.',
              )
            ))}
          {stage === 'map' && (
            <>
              {nav(
                'Обмен ведомств',
                [
                  taskView &&
                    !revised && ['request', view.tasks.length ? 'Ответить на запрос' : 'Отправлено'],
                  ['network', 'Карта агентов'],
                  ['scheme', 'Проверки'],
                  ['log', 'Журнал'],
                  ['conclusions', 'Выводы по заявкам'],
                ],
                exchangeTab,
              )}
              {exchangeTab === 'request' && asks}
              {exchangeTab === 'network' && <AgentNetwork view={view} entries={journal} revised={revised} />}
              {exchangeTab === 'scheme' && <PlanMap view={view} entries={journal} />}
              {exchangeTab === 'log' && log}
              {exchangeTab === 'conclusions' && <Conclusions view={view} />}
            </>
          )}
          {gap && (stage === 'approve' || stage === 'execute') && showSchedule && (
            <ShortfallSchedule rows={dates} source={gap.source} />
          )}
          {stage === 'result' && (
            <>
              {details &&
                nav(
                  'Анализ расчёта',
                  [
                    !!showSchedule && ['deadline', 'График выплат'],
                    ['scenarios', 'Сценарии'],
                    ['evidence', 'Решения ведомств'],
                    ['variants', gap ? 'Бюджет' : 'Наборы и бюджет'],
                    canCompare && ['compare', 'Сравнение версий'],
                    canCheck && ['sensitivity', 'Устойчивость'],
                  ],
                  resultTab,
                )}
              {resultTab === 'deadline' &&
                (runData.failed ? (
                  <Button onClick={runData.retry}>Повторить загрузку</Button>
                ) : runData.details ? (
                  <ShortfallSchedule rows={dates} source={gap?.source} />
                ) : (
                  <p role="status">Загружаем платежи…</p>
                ))}
              {!['compare', 'sensitivity', 'deadline'].includes(resultTab) &&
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
          {stage === 'approve' && !gap && !(waiting && !view.approval?.next && !allocation) && (
            <>
              {nav(
                'Документы утверждения',
                [['decision', 'Решения'], !!allocation && ['allocation', 'Роспись бюджета']],
                approveTab,
              )}
              {approveTab === 'allocation'
                ? allocation
                : (approval ??
                  (blocked || revised
                    ? null
                    : empty(
                        'После расчёта Финконтроль проверит цифры. Затем план согласует Правительство, Парламент утвердит лимиты, а руководитель Минфина подпишет роспись.',
                      )))}
            </>
          )}
          {stage === 'execute' &&
            !gap &&
            (performing ? (
              <ExecutionCards
                view={view}
                user={user}
                panel={panel}
                allocation={allocation}
                open={(tab) => openStage('execute', tab)}
                {...props}
              />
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
