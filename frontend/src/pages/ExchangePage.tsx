import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  exchangeApi,
  readToken,
  writeToken,
  type JournalEntry,
  type ProcessSummary,
  type ProcessView,
  type RunDetails,
  type RunSummary,
  type SessionUser,
} from '../api/exchangeClient';
import { AgencyFacts } from '../components/exchange/AgencyFacts';
import { Income } from '../components/exchange/Income';
import { Risks } from '../components/exchange/Risks';
import { TaskCard } from '../components/exchange/TaskCard';
import { SelectField, TextField } from '../components/fields';
import { Badge, Button, Card, CardHead, EmptyState, InfoNote, PageHeader } from '../components/ui';
import { formatDateTime } from '../lib/dates';
import { messageOf, useActionKey } from '../lib/actions';
import {
  FINISHED,
  NEEDS,
  STATUSES,
  describeEntry,
  describeViolation,
  fieldLabel,
  fieldValue,
  signed,
} from '../lib/exchange';
import { formatNumber } from '../lib/money';
import { ApiError } from '../types';

const FAST = 700;
const SLOW = 3000;

export default function ExchangePage() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checking, setChecking] = useState(() => Boolean(readToken()));

  useEffect(() => {
    if (!readToken()) return;
    exchangeApi
      .me()
      .then(setUser)
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) writeToken(null);
      })
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = `Нордгард — обмен агентов${user ? `, ${user.agency_name}` : ''}`;
    return () => {
      document.title = previous;
    };
  }, [user]);

  const leave = useCallback(() => {
    writeToken(null);
    setUser(null);
  }, []);

  function logout(): void {
    exchangeApi.logout().catch(() => undefined).finally(leave);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/exchange" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-word">НОРДГАРД</span>
            <span className="brand-divider" aria-hidden="true">/</span>
            <span className="brand-sub">{user ? user.agency_name : 'Обмен ведомств'}</span>
          </Link>
          <div className="topbar-meta">
            {user ? (
              <>
                <span>{user.name}</span>
                <button type="button" className="exchange-logout" onClick={logout}>
                  Выйти
                </button>
              </>
            ) : (
              <span>Учебные данные</span>
            )}
          </div>
        </div>
      </header>
      <main className="main" id="main-content">
        {checking ? null : user ? (
          <Workspace key={user.login} user={user} onSessionLost={leave} />
        ) : (
          <LoginForm
            onLogin={(token, next) => {
              writeToken(token);
              setUser(next);
            }}
          />
        )}
      </main>
    </div>
  );
}

function LoginForm({ onLogin }: { onLogin: (token: string, user: SessionUser) => void }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const reply = await exchangeApi.login(login.trim(), password);
      onLogin(reply.token, reply.user);
    } catch (reason) {
      setError(messageOf(reason));
      setBusy(false);
    }
  }

  return (
    <Card className="exchange-login">
      <CardHead
        title="Вход для ведомств"
        subtitle="Каждое ведомство видит только свою часть обмена. Чтобы показать два сеанса, войдите во второй вкладке от другого ведомства."
      />
      <form onSubmit={(event) => void submit(event)}>
        <TextField label="Логин" value={login} onValueChange={setLogin} disabled={busy} required />
        <div className="field">
          <label htmlFor="exchange-password" className="field-label">
            Пароль<span className="required" aria-hidden="true"> *</span>
          </label>
          <div className="input-wrap">
            <input
              id="exchange-password"
              type="password"
              className="input"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              disabled={busy}
            />
          </div>
        </div>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        <Button type="submit" disabled={busy || !login.trim() || !password}>
          {busy ? 'Входим…' : 'Войти'}
        </Button>
      </form>
      <p className="field-hint">
        Учебные логины: minfin, minzdrav, minnauki, minobr, mintrud, kazna. Пароль задан в файле
        .env.example.
      </p>
      <Link to="/overview" className="text-link">Вернуться к расчёту бюджета</Link>
    </Card>
  );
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
        if (reason instanceof ApiError && reason.status === 404) return;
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
      const process = await exchangeApi.startProcess(plan.id, plan.revision, startKey.current());
      planKey.reset();
      startKey.reset();
      open(process.process_id);
    } catch (reason) {
      report(reason);
    } finally {
      setStarting(false);
    }
  }

  const status = view ? STATUSES[view.status] : null;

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
                {view?.status === 'superseded' ? (
                  <Button onClick={() => void start(view.plan_id)} disabled={starting || offline}>
                    Согласовать новую версию плана
                  </Button>
                ) : null}
                <Button
                  variant={view?.status === 'superseded' ? 'secondary' : 'primary'}
                  onClick={() => void start()}
                  disabled={starting || offline}
                >
                  {starting ? 'Запускаем…' : 'Начать согласование'}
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
              : 'Когда вашему ведомству придёт запрос, он появится здесь сам.'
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
              <span>{status.hint}</span>
              <span className="muted-text">
                Версия плана {view.revision}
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
          {view.runs ? <Runs runs={view.runs} onError={report} /> : null}
          <Conclusions view={view} />
        </>
      ) : null}
      {canStart ? (
        <Income
          planId={view?.plan_id}
          disabled={offline}
          onPublished={() => setPulse((value) => value + 1)}
          onError={report}
        />
      ) : (
        <AgencyFacts
          planId={view?.plan_id}
          disabled={offline}
          onSaved={() => setPulse((value) => value + 1)}
          onError={report}
        />
      )}
      <Risks disabled={offline} onError={report} />
      {view ? <Journal entries={journal} /> : null}
    </>
  );
}

function Runs({ runs, onError }: { runs: RunSummary[]; onError: (reason: unknown) => void }) {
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
        {[...runs].reverse().map((run) => (
          <article key={run.run_id} className={`exchange-run ${run.preliminary ? 'is-preliminary' : ''}`}>
            <div className="exchange-run-head">
              <span className="muted-text">Расчёт № {run.number}</span>
              <Badge tone={run.preliminary ? 'warning' : run.result === 'ok' ? 'success' : 'danger'}>
                {run.preliminary ? 'Предварительно, не для утверждения' : run.result === 'ok' ? 'Рекомендация' : 'Нет решения'}
              </Badge>
            </div>
            <strong className="exchange-choice">{run.chosen.join(' + ') || 'Нет допустимого набора'}</strong>
            {run.effect ? (
              <p>
                Худший эффект {signed(run.effect)} млн в сценарии {run.worst_scenario}. Резерв{' '}
                {formatNumber(run.reserve)} млн, {formatNumber(run.hours)} ч.
              </p>
            ) : null}
            {run.waiting_for.length ? (
              <p>
                Ждём: {run.waiting_for.map((need) => `${NEEDS[need.kind] ?? need.kind} ${need.subject}`).join(', ')}.
              </p>
            ) : null}
            {run.evidence.length ? (
              <details>
                <summary>Решения ведомств: {run.evidence.length}</summary>
                <ul className="exchange-decisions">
                  {run.evidence.map((item) => (
                    <li key={`${item.kind}-${item.subject}`}>
                      {item.subject}, {NEEDS[item.kind] ?? item.kind}: {fieldValue(item.decision)}{' '}
                      <span className="muted-text">правило {item.decided_by}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void toggle(run.run_id)}
              aria-expanded={opened === run.run_id}
            >
              {opened === run.run_id ? 'Скрыть наборы' : 'Все наборы и причины'}
            </Button>
          </article>
        ))}
      </div>
      {opened !== null && details ? <Variants run={details} /> : null}
    </Card>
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
                  <th scope="row">{variant.projects.join(' + ') || 'Без проектов'}</th>
                  <td>{formatNumber(variant.cost)}</td>
                  <td>{variant.required_hours}</td>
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
          <div><dt>Проект</dt><dd>{code}</dd></div>
          {Object.entries(fields).map(([name, row]) => (
            <div key={name}>
              <dt>{fieldLabel(name)}</dt>
              <dd>
                {fieldValue(row.value)} <span className="muted-text">правило {row.rule}</span>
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
                          <dt>{fieldLabel(name)}</dt>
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
