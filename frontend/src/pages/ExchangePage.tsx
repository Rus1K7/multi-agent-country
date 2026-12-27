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
import { SelectField } from '../components/fields';
import { Badge, Button, Card, CardHead, EmptyState, InfoNote, PageHeader } from '../components/ui';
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
  const [processes, setProcesses] = useState<ProcessSummary[] | null>(null);
  const [view, setView] = useState<ProcessView | null>(null);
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
  const [reason, setReason] = useState('');
  const isAgency = user.actions.includes('edit_facts');
  // Возвращённый план исправляют, подписанный — корректируют: обоим нужна новая версия.
  const revised = view?.status === 'superseded' || (view?.plan_revision ?? 0) > (view?.revision ?? 0);

  const open = useCallback(
    (processId: string) => setParams({ process: processId }, { replace: true }),
    [setParams],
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
        if (!selected && items[0]) open(items[0].process_id);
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
  }, [selected, pulse, open, report]);

  // Другой процесс — другие данные. После действия в том же процессе экран не сбрасывается.
  useEffect(() => {
    setView(null);
    setJournal([]);
    after.current = null;
  }, [selected]);

  // Открытый процесс. Опрос прекращается, когда он завершён, и возобновляется после действия.
  useEffect(() => {
    setError(null);
    if (!selected) return;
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
  }, [selected, pulse, report]);

  /** Без planId создаётся новый учебный план, иначе берётся его текущая версия. */
  async function start(planId?: number): Promise<void> {
    setStarting(true);
    setError(null);
    try {
      const plan = planId === undefined
        ? await exchangeApi.createPlan(planKey.current())
        : await exchangeApi.getPlan(planId);
      const { latest } = await knowledgeApi.versions();
      const process = await exchangeApi.startProcess(plan.id, plan.revision, latest, startKey.current());
      planKey.reset();
      startKey.reset();
      open(process.process_id);
    } catch (reason) {
      report(reason);
    } finally {
      setStarting(false);
    }
  }

  const gap = view?.status === 'review' ? view.runs?.at(-1)?.gap : null;
  const status = gap
    ? { label: 'Отбор остановлен', tone: 'danger' as const, hint: describeGap(gap) }
    : view ? STATUSES[view.status] : null;

  return (
    <>
      <PageHeader
        title="Обмен агентов"
        description="Ведомства сами запрашивают друг у друга сведения. Здесь видно, кто что спросил, какое правило сработало и как изменился выбор."
        actions={
          <>
            {canStart ? (
              <>
                <Link to="/overview" className="text-link">Расчёт бюджета</Link>
                {view && revised ? (
                  <Button onClick={() => void start(view.plan_id)} disabled={starting || offline}>
                    Согласовать новую версию плана
                  </Button>
                ) : null}
                <Button
                  variant={revised ? 'secondary' : 'primary'}
                  onClick={() => void start()}
                  disabled={starting || offline}
                >
                  {starting
                    ? 'Запускаем…'
                    : revised ? 'Начать с учебного примера' : 'Начать согласование'}
                </Button>
              </>
            ) : null}
          </>
        }
      />
      {offline ? (
        <InfoNote tone="danger" title="Сервер не отвечает">
          {updatedAt ? `Показаны данные на ${formatDateTime(updatedAt)}. ` : ''}
          Действия станут доступны, когда связь восстановится.
        </InfoNote>
      ) : null}
      {error ? <InfoNote tone="danger" title="Не удалось выполнить действие">{error}</InfoNote> : null}

      {processes && processes.length === 0 ? (
        <EmptyState
          title="Согласований пока нет"
          description={
            canStart
              ? 'Начните согласование: система создаст учебный план с четырьмя проектами и разошлёт запросы.'
              : isAgency
                ? 'Когда вашему ведомству придёт запрос, он появится здесь сам.'
                : 'Когда план будет готов к проверке, он появится здесь сам.'
          }
        />
      ) : null}

      {processes && processes.length > 0 ? (
        <Card className="exchange-bar">
          <SelectField
            label="Согласование"
            value={selected ?? ''}
            onValueChange={open}
            options={processes.map((item) => {
              // У открытого процесса состояние свежее, чем в списке.
              const current = view?.process_id === item.process_id ? view.status : item.status;
              return {
                value: item.process_id,
                label: `${item.process_id} · ${STATUSES[current]?.label ?? current} · ${formatDateTime(item.updated_at)}`,
              };
            })}
          />
          {view && status ? (
            <div className="exchange-status" role="status">
              <Badge tone={status.tone}>{status.label}</Badge>
              <span>{view.status === 'returned' && view.reason ? `${view.reason}. ${status.hint}` : status.hint}</span>
              <span className="muted-text">
                Версия плана {view.revision}, базы знаний {view.knowledge_version}
                {updatedAt ? ` · обновлено ${formatDateTime(updatedAt)}` : ''}
              </span>
            </div>
          ) : null}
        </Card>
      ) : null}

      {view ? (
        <>
          {view.tasks.map((task) => (
            <TaskCard
              key={task.request_id}
              task={task}
              view={view}
              disabled={offline}
              onSent={() => setPulse((value) => value + 1)}
              onError={report}
            />
          ))}
          {view.answered?.length ? (
            <Answered
              view={view}
              disabled={offline}
              onSent={() => setPulse((value) => value + 1)}
              onError={report}
            />
          ) : null}
          {view.approval ? (
            <ApprovalCard
              approval={view.approval}
              isControl={user.agency === 'CONTROL'}
              disabled={offline || view.busy}
              onDecided={() => setPulse((value) => value + 1)}
              onError={report}
            />
          ) : null}
          {view.allocation ? (
            <AllocationCard allocation={view.allocation} planId={view.plan_id} status={view.status} onError={report} />
          ) : null}
          {['signed', 'execution', 'superseded'].includes(view.status) ? (
            <ExecutionCards
              view={view}
              user={user}
              disabled={offline}
              onSaved={() => setPulse((value) => value + 1)}
              onError={report}
            />
          ) : null}
          {AID_SEATS.includes(user.agency) && ['signed', 'execution', 'superseded'].includes(view.status) ? (
            <AidCard
              processId={view.process_id}
              status={view.status}
              disabled={offline}
              onSaved={() => setPulse((value) => value + 1)}
              onError={report}
            />
          ) : null}
          {view.runs ? (
            <Runs runs={view.runs} view={view} onError={report} detailed={['FINANCE', 'CONTROL'].includes(user.agency)} />
          ) : null}
          {['FINANCE', 'CONTROL'].includes(user.agency) && view.runs?.length ? (
            <>
              <ComparisonCard key={`plan-${view.plan_id}`} planId={view.plan_id} refresh={`${view.process_id} ${view.status}`} onError={report} />
              <SensitivityCard key={`run-${view.runs.at(-1)!.run_id}`} run={view.runs.at(-1)!} disabled={offline} onError={report} />
            </>
          ) : null}
          <Conclusions view={view} />
        </>
      ) : null}
      {canStart ? (
        <CorrectionReason.Provider value={reason}>
          {view && ['signed', 'execution'].includes(view.status) ? (
            <CorrectionCard reason={reason} onReason={setReason} />
          ) : null}
          <Income
            planId={view?.plan_id}
            disabled={offline}
            onPublished={() => setPulse((value) => value + 1)}
            onError={report}
          />
          <ProjectsCard
            planId={view?.plan_id}
            disabled={offline}
            onSaved={() => setPulse((value) => value + 1)}
            onError={report}
          />
          <ObligationsCard
            planId={view?.plan_id}
            disabled={offline}
            onSaved={() => setPulse((value) => value + 1)}
            onError={report}
          />
          <LoanCard
            planId={view?.plan_id}
            disabled={offline}
            onSaved={() => setPulse((value) => value + 1)}
            onError={report}
          />
          <BudgetPolicyCard
            planId={view?.plan_id}
            disabled={offline}
            onSaved={() => setPulse((value) => value + 1)}
            onError={report}
          />
          <Subsidies
            planId={view?.plan_id}
            disabled={offline}
            onSaved={() => setPulse((value) => value + 1)}
            onError={report}
          />
        </CorrectionReason.Provider>
      ) : isAgency ? (
        <AgencyFacts
          planId={view?.plan_id}
          disabled={offline}
          onSaved={() => setPulse((value) => value + 1)}
          onError={report}
        />
      ) : null}
      {canStart || isAgency ? <Risks disabled={offline} onError={report} /> : null}
      {view && (journal.length > 0 || canStart || isAgency) ? <Journal entries={journal} /> : null}
    </>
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
            <article key={run.run_id} className={`exchange-run ${run.preliminary || run.gap || !current ? 'is-muted' : ''}`}>
              <div className="exchange-run-head">
                <span className="muted-text">Расчёт № {run.number}</span>
                <Badge tone={tone}>{label}</Badge>
              </div>
              <strong className="exchange-choice">{choiceText(run.chosen, run.volumes) || (run.gap ? 'Отбор остановлен' : 'Нет допустимого набора')}</strong>
              {run.effect ? (
                <p>
                  Худший эффект {signed(run.effect)} млн в сценарии {run.worst_scenario}. На проекты нужно{' '}
                  {formatNumber(run.reserve)} млн и {formatNumber(run.hours)} ч.
                </p>
              ) : null}
              {run.gap ? <p>{describeGap(run.gap)}</p> : null}
              {boundText(run) ? <p>{boundText(run)}</p> : null}
              {run.waiting_for.length ? (
                <p>
                  Ждём: {run.waiting_for.map(needText).join(', ')}.
                </p>
              ) : null}
              {run.subsidies?.map((subsidy) => <p key={subsidy.code}>{describeSubsidy(subsidy)}</p>)}
              {run.evidence.length ? (
                <details>
                  <summary>Решения ведомств: {run.evidence.length}</summary>
                  <ul className="exchange-decisions">
                    {run.evidence.map((item) => (
                      <li key={`${item.kind}-${item.subject}`}>
                        {subjectName(item.subject)}, {NEEDS[item.kind] ?? item.kind}: {conclusionText(item.kind, item.decision)}{' · '}
                        <Link to={`/knowledge?rule=${item.decided_by}&at=${view.started_at.slice(0, 10)}`}>
                          правило {item.decided_by}
                        </Link>
                        {item.paths.map((path) => (
                          <div key={path.join()} className="muted-text">
                            <Link to={`/knowledge?path=${encodeURIComponent(path.join(','))}&version=${view.knowledge_version}`}>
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
              {agencyName(item.sender)}: {messageName(item.type)}, {item.other_project ? `${item.project_code} и ${item.other_project}` : item.project_code}{' '}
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
    .sort((left, right) =>
      Number(right.feasible) - Number(left.feasible) ||
      Number(right.worst_effect) - Number(left.worst_effect));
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
        Лимит {formatNumber(run.details.common_limit)} млн, свободно {formatNumber(run.details.available_hours)} ч.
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
      <CardHead title="Выводы вашего агента" subtitle="Получены по правилам ведомства из действующих сведений." />
      {projects.map(([code, fields]) => (
        <dl className="exchange-facts" key={code}>
          <div><dt>{isProject(code) ? 'Проект' : 'Предмет'}</dt><dd>{subjectName(code)}</dd></div>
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
                          <dt>{name === 'project_code' && !isProject(String(value)) ? 'Предмет' : fieldLabel(name)}</dt>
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
    </Card>
  );
}
