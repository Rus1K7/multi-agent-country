import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  exchangeApi,
  type Deviation,
  type Execution,
  type Increment,
  type Indicator,
  type NextYear,
  type ProcessView,
  type SessionUser,
} from '../../api/exchangeClient';
import { useFormError, useSend } from '../../lib/actions';
import { agencyName, dayText, signed } from '../../lib/exchange';
import { moneyFromText } from '../../lib/facts';
import { formatNumber, parseDecimal } from '../../lib/money';
import { availableBy, unpaidFor } from '../../lib/execution';
import { DATES } from '../../lib/obligations';
import { DEMO_SEATS } from '../../lib/seats';
import { planPath, seatPath } from '../../lib/workspace';
import { DateField, NumberField, SelectField, TextField } from '../fields';
import { Badge, Button, Card, CardHead, Icon } from '../ui';
import { AidCard } from './Aid';
import '../../review.css';

const DEVIATIONS: Record<Deviation['status'], { label: string; tone: 'warning' | 'danger' | 'info' | 'success' | 'neutral' }> = {
  open: { label: 'Ждём причину', tone: 'warning' },
  overdue: { label: 'Срок ответа прошёл', tone: 'danger' },
  answered: { label: 'Причина названа', tone: 'info' },
  replanned: { label: 'План скорректирован', tone: 'success' },
  corrected: { label: 'Факт исправлен', tone: 'neutral' },
};

function periodText(period: string): string {
  if (/^\d{4}$/.test(period)) return `Весь ${period} год`;
  if (period.includes('Q')) return `${period.slice(-1)} квартал`;
  return new Date(`${period}-01T00:00:00`).toLocaleDateString('ru-RU', { month: 'long' });
}

interface Shared {
  disabled: boolean;
  onSaved: () => void;
  onError: (reason: unknown) => void;
}

interface ExecutionProps extends Shared {
  view: ProcessView;
  user: SessionUser;
  panel: string | null;
  allocation: ReactNode;
  open: (tab: string) => void;
}

const AID_SEATS = ['EMERGENCY', 'GOVERNMENT', 'TREASURY', 'FINANCE', 'CONTROL', 'PARLIAMENT'];

function SeatLink({ process, agency, children }: { process: string; agency: string; children: ReactNode }) {
  const seat = DEMO_SEATS.find((s) => s.agency === agency);
  if (!seat) return <>{children}</>;
  return (
    <Link className="exec-role" to={seatPath(seat.login, process)} target="_blank" rel="noopener noreferrer"
      title={`Открыть кабинет «${seat.title}» в новой вкладке`}>
      {children} <Icon name="external" size={16} />
    </Link>
  );
}

/** После подписи в каждом кабинете открывается доступное ему действие. */
export function ExecutionCards({ view, user, panel, allocation, open, ...shared }: ExecutionProps) {
  const [data, setData] = useState<Execution | null>(null);
  const [reload, setReload] = useState(0);
  const { onError } = shared;

  useEffect(() => {
    let active = true;
    let timer = 0;
    const load = async (): Promise<void> => {
      try {
        const next = await exchangeApi.getExecution(view.process_id);
        if (active) setData(next);
      } catch (reason) {
        if (active) onError(reason);
      }
      if (active) timer = window.setTimeout(() => void load(), 5000);
    };
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [view.process_id, view.status, reload, onError]);

  if (!data) return <p role="status">Загружаем отчёты…</p>;
  if (!data.signed) return <Card>Отчёты появятся после подписания росписи.</Card>;
  const mine = data.indicators.some((row) => row.editable);
  const needsReply = data.deviations.some((row) => row.mine && ['open', 'overdue'].includes(row.status));
  const canPay = data.payments?.editable;
  const tabs: [string, string][] = [];
  if (data.payments) tabs.push(['payments', 'Платежи']);
  if (data.indicators.length || data.deviations.length) tabs.push(['reports', 'План и факт']);
  if (allocation) tabs.push(['allocation', 'Роспись бюджета']);
  if (AID_SEATS.includes(user.agency)) tabs.push(['aid', 'Помощь при ЧС']);
  if (user.actions.includes('start_process') && data.active) tabs.push(['next', 'Следующий год']);
  const first = canPay ? 'payments' : user.agency === 'EMERGENCY' ? 'aid' : 'reports';
  const tab = tabs.find(([key]) => key === panel)?.[0] ?? tabs.find(([key]) => key === first)?.[0] ?? tabs[0]?.[0];
  const notes: Record<string, string> = {
    payments: canPay
      ? 'Финансирование открыто. Проведите платёж или запишите движение денег по счетам.'
      : 'Здесь видны суммы, которые Казначейство уже перечислило по каждой статье расходов.',
    reports: needsReply ? 'Факт ниже плана. Укажите причину отклонения и как вы его устраните.' : mine
      ? 'Внесите результат вашего ведомства по отчёту. Система сравнит годовой факт с прогнозом.'
      : 'Результаты вносят сами ведомства. Выберите ведомство в таблице, чтобы открыть его кабинет.',
    allocation: 'Роспись показывает, сколько денег выделено, кому и на какие сроки. Проведённые суммы видны в платежах.',
    aid: 'Здесь учитывают помощь при чрезвычайных ситуациях. Служба ЧС подаёт требование, Правительство разрешает выплату, Казначейство платит.',
    next: 'Минфин может оценить остаток денег и обязательства, которые перейдут в следующий бюджет.',
  };
  const signed = view.status === 'signed';
  const archived = !data.active;
  const heading = archived ? 'Роспись заменена' : signed ? 'Роспись подписана' :
    view.status === 'superseded' ? 'Роспись пока действует' : 'Согласование завершено';
  const note = archived ? 'Это история исполнения прежней версии. Новые платежи проводят по действующей росписи.' :
    signed ? 'Казначейство ещё не открыло финансирование. До этого платежи недоступны.' :
    notes[tab] ?? 'У вашего ведомства нет показателей или выплат по этому плану.';
  const saved = () => {
    setReload((value) => value + 1);
    shared.onSaved();
  };
  return (
    <div className="exec-work">
      <header className="exec-head">
        <div>
          <h2>{heading}</h2>
          <p>{note}</p>
        </div>
        <div className="exec-actions">
          {tab === 'reports' && needsReply && (
            <Button size="sm" onClick={() => document.getElementById('exec-deviations')?.scrollIntoView({ block: 'start' })}>
              Объяснить отклонение <Icon name="arrow" size={16} />
            </Button>
          )}
          {signed && user.agency === 'TREASURY' && (
            <Link className="btn btn--primary btn--sm" to={planPath(view.process_id, 'approve')}>К открытию финансирования</Link>
          )}
          {!archived && user.agency !== 'TREASURY' && (signed || tab === 'payments' || !tab) && (
            <SeatLink agency="TREASURY" process={view.process_id}>Открыть Казначейство</SeatLink>
          )}
          {view.approval?.protocol && (
            <Link className="btn btn--secondary btn--sm" to={'/protocol?run=' + data.run_id}>
              <Icon name="document" size={16} /> Протокол решения
            </Link>
          )}
        </div>
      </header>
      {tabs.length > 1 && (
        <nav className="plan-sub" aria-label="Исполнение бюджета">
          {tabs.map(([key, title]) => (
            <button type="button" key={key} aria-pressed={tab === key} onClick={() => open(key)}>{title}</button>
          ))}
        </nav>
      )}
      {tab === 'reports' && (
        <>
          {data.indicators.length > 0 && <Indicators process={view.process_id} data={data} {...shared} onSaved={saved} />}
          {data.deviations.length > 0 && <Deviations rows={data.deviations} {...shared} onSaved={saved} />}
        </>
      )}
      {tab === 'payments' && data.payments && <Payments data={data} {...shared} onSaved={saved} />}
      {tab === 'allocation' && allocation}
      {tab === 'aid' && <AidCard processId={view.process_id} status={view.status} {...shared} />}
      {tab === 'next' && <NextYearCard planId={view.plan_id} {...shared} />}
    </div>
  );
}

function Indicators({ process, data, disabled, onSaved, onError }: Shared & { process: string; data: Execution }) {
  const mine = data.indicators.filter((row) => row.editable);
  return (
    <Card>
      <CardHead title="План и факт" subtitle={mine.length
        ? 'Гарантия — обязательный минимум. Прогноз — ожидаемый результат за год.'
        : 'Отклонение — разница между результатом за год и прогнозом. Прочерк означает, что годового отчёта пока нет.'} />
      <div className="table-scroll">
        <table className="data-table plan-figures exec-facts">
          <thead>
            <tr>
              <th scope="col">Показатель</th>
              <th scope="col">Гарантия</th>
              <th scope="col">Прогноз</th>
              <th scope="col">Факт за год</th>
              <th scope="col">Отклонение</th>
            </tr>
          </thead>
          <tbody>
            {data.indicators.map((row) => {
              const fact = yearFact(row);
              return (
                <tr key={row.goal}>
                  <th scope="row">
                    {row.title}
                    <div className="muted-text">
                      {!row.editable && data.active
                        ? <SeatLink agency={row.owner} process={process}>{agencyName(row.owner)}</SeatLink>
                        : agencyName(row.owner)} · {row.unit}
                    </div>
                  </th>
                  <td data-label="Гарантия">{formatNumber(row.guaranteed)}</td>
                  <td data-label="Прогноз">{formatNumber(row.forecast)}</td>
                  <td data-label="Факт за год">
                    {fact ? formatNumber(fact.value) : '—'}
                    {fact ? <div className="muted-text">{fact.evidence}</div> : null}
                  </td>
                  <td data-label="Отклонение">{fact ? signed(String(fact.value - parseDecimal(row.forecast))) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data.accuracy?.length ? (
        <ul className="kg-links">
          {data.accuracy.map((row) => (
            <li key={row.goal}>
              Точность прогноза «{row.title}»: средняя ошибка {signed(row.mean)}, средняя абсолютная {formatNumber(row.absolute)}{' '}
              ({row.unit}), наблюдений {row.count}.
            </li>
          ))}
        </ul>
      ) : null}
      {mine.map((row) => (
        <FactForm key={row.goal} row={row} runId={data.run_id} periods={data.periods} disabled={disabled} onSaved={onSaved} onError={onError} />
      ))}
    </Card>
  );
}

function yearFact(row: Indicator) {
  return row.facts.find((fact) => fact.effective && /^\d{4}$/.test(fact.period));
}

function FactForm({ row, runId, periods, disabled, ...rest }: Shared & { row: Indicator; runId: number; periods: string[] }) {
  const [period, setPeriod] = useState(periods[0]);
  const [value, setValue] = useState('');
  const [evidence, setEvidence] = useState('');
  const { sending, send, error } = useSend(rest);
  const known = row.facts.find((fact) => fact.effective && fact.period === period);
  const number = parseDecimal(value);
  const valid = Number.isInteger(number) && number >= 0;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const done = await send((key) => exchangeApi.recordFact(runId, {
      goal: row.goal, period, value: number, evidence_code: evidence.trim(), corrects: known?.id ?? null,
    }, key));
    if (done) {
      setValue('');
      setEvidence('');
    }
  }

  return (
    <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
      <div className="form-grid form-grid--3">
        <SelectField label={`${row.title}: период`} value={period} onValueChange={setPeriod} disabled={disabled || sending}
          options={periods.map((item) => ({ value: item, label: periodText(item) }))} />
        <NumberField label="Факт" unit={row.unit} value={value} onValueChange={setValue} disabled={disabled || sending} inputMode="numeric" required
          error={value && !valid ? 'Укажите целое число.' : undefined} />
        <TextField label="Документ" value={evidence} onValueChange={setEvidence} disabled={disabled || sending} required hint="Например, Отчёт 12" />
      </div>
      {known ? (
        <p className="muted-text">
          За этот период уже внесено {formatNumber(known.value)}. Новая запись исправит её, прежняя останется в истории.
        </p>
      ) : null}
      <div className="card-footer-actions">
        <Button type="submit" disabled={disabled || sending || !valid || !value || !evidence.trim()}>
          {sending ? 'Сохраняем…' : known ? 'Исправить факт' : 'Внести факт'}
        </Button>
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </form>
  );
}

function Deviations({ rows, disabled, ...rest }: Shared & { rows: Deviation[] }) {
  return (
    <Card id="exec-deviations">
      <CardHead title="Отклонения" subtitle="Объяснения ведомств не меняют исходный прогноз" />
      {rows.map((row) => (
        <section key={row.id} className="exchange-fact">
          <div className="exchange-run-head">
            <strong>{agencyName(row.agency)}</strong>
            <Badge tone={DEVIATIONS[row.status].tone}>{DEVIATIONS[row.status].label}</Badge>
          </div>
          <p>{row.explanation} <span className="muted-text">правило {row.rule_code}</span></p>
          {row.reason ? (
            <p>Причина: {row.reason}. Мера: {row.measure}. Отвечает {row.responsible}, срок {dayText(row.measure_due ?? '')}.</p>
          ) : row.status === 'corrected' ? null : (
            <p className="muted-text">Ответ нужен до {dayText(row.due_on)}.</p>
          )}
          {row.mine && (row.status === 'open' || row.status === 'overdue') ? <AnswerForm row={row} disabled={disabled} {...rest} /> : null}
        </section>
      ))}
    </Card>
  );
}

function AnswerForm({ row, disabled, ...rest }: Shared & { row: Deviation }) {
  const [form, setForm] = useState({ reason: '', measure: '', responsible: '', due_on: '' });
  const { sending, send, error } = useSend(rest);
  const locked = disabled || sending;
  const edit = (field: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [field]: value }));
  const ready = form.reason.trim().length > 2 && form.measure.trim().length > 2 && form.responsible.trim() && form.due_on;
  return (
    <form className="exchange-riskform" onSubmit={(event) => {
      event.preventDefault();
      void send((key) => exchangeApi.explain(row.id, form, key));
    }}>
      <div className="form-grid form-grid--2">
        <TextField label="Причина" value={form.reason} onValueChange={edit('reason')} disabled={locked} required />
        <TextField label="Что сделаете" value={form.measure} onValueChange={edit('measure')} disabled={locked} required />
        <TextField label="Ответственный" value={form.responsible} onValueChange={edit('responsible')} disabled={locked} required />
        <DateField label="Срок" value={form.due_on} onValueChange={edit('due_on')} disabled={locked} />
      </div>
      <div className="card-footer-actions">
        <Button type="submit" disabled={locked || !ready}>{sending ? 'Отправляем…' : 'Отправить ответ'}</Button>
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </form>
  );
}

function Payments({ data, disabled, ...rest }: Shared & { data: Execution }) {
  const payments = data.payments!;
  const [form, setForm] = useState({ code: '', due: DATES[1], amount: '', paid_on: DATES[1], evidence_code: '' });
  const [receipt, setReceipt] = useState('');
  const editor = useRef<HTMLFormElement>(null);
  const { sending, send, error } = useSend(rest);
  const locked = disabled || sending;
  const amount = moneyFromText(form.amount);
  const line = payments.rows.find((row) => row.code === form.code);
  const available = line && availableBy(line, form.due);
  const flow = payments.flows.find((row) => row.code === form.code);
  const edit = (field: keyof typeof form) => (value: string) => {
    setReceipt('');
    setForm((prev) => ({
      ...prev, [field]: value,
      ...(field === 'due' && prev.due === prev.paid_on ? { paid_on: value } : {}),
    }));
  };

  function fill(code: string, day: string, left: number) {
    setReceipt('');
    setForm({ code, due: day, amount: String(left).replace('.', ','), paid_on: day, evidence_code: '' });
    editor.current?.scrollIntoView({ block: 'center' });
    editor.current?.querySelector<HTMLInputElement>('#payment-doc')?.focus({ preventScroll: true });
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (locked || !amount || (!line && !flow)) return;
    const done = await send((key) => exchangeApi.recordPayment(data.run_id, {
      ...form, amount, evidence_code: form.evidence_code.trim(), kind: flow ? 'flow' : 'payment',
    }, key));
    if (done) {
      setReceipt(`Проведено · ${line?.title ?? flow?.title} · ${formatNumber(amount)} млн · ${form.evidence_code.trim()}`);
      setForm((previous) => ({ ...previous, amount: '', evidence_code: '' }));
    }
  }

  return (
    <Card className="exec-payments">
      <CardHead title="Платежи по росписи" subtitle={payments.editable
        ? 'Нажмите на сумму в графике, чтобы заполнить форму, или выберите строку вручную.'
        : 'Роспись задаёт предельные суммы по срокам. Уже проведённые платежи сохраняются и после корректировки.'} />
      {payments.editable && (
        <form ref={editor} className="exec-payment" onSubmit={(event) => void submit(event)}>
          <div className="exec-payment-grid">
            <SelectField label="Что проводим" value={form.code} onValueChange={edit('code')} disabled={locked} options={[
              { value: '', label: 'Выберите строку' },
              ...payments.rows.map((row) => ({ value: row.code, label: row.title })),
              ...payments.flows.map((row) => ({ value: row.code, label: `Движение по счетам · ${row.title}` })),
            ]} />
            <SelectField label="Срок по плану" value={form.due} onValueChange={edit('due')} disabled={locked}
              options={DATES.map((day) => ({ value: day, label: dayText(day) }))} />
            <NumberField label="Сумма" unit="млн" value={form.amount} onValueChange={edit('amount')} disabled={locked} required
              error={form.amount && !amount ? 'Укажите сумму.' : undefined} />
            <DateField label="Дата платежа" value={form.paid_on} onValueChange={edit('paid_on')} disabled={locked} required />
            <TextField id="payment-doc" label="Документ" value={form.evidence_code} onValueChange={edit('evidence_code')} disabled={locked} required placeholder="Например, ПП-15" />
            <Button type="submit" disabled={locked || !form.code || !amount || !form.paid_on || !form.evidence_code.trim()}>
              {sending ? 'Проводим…' : 'Провести'}
            </Button>
          </div>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          {receipt ? <p role="status" className="exec-receipt"><Icon name="check" size={16} />{receipt}</p> :
            available !== undefined ? (
              <p className={amount && Number(amount) > available ? 'field-error' : 'muted-text'} role="status">
                По этой строке к {dayText(form.due)} можно провести ещё {formatNumber(available)} млн с учётом всех предыдущих платежей.
              </p>
            ) : flow ? <p className="muted-text">Это движение денег по счетам. Оно войдёт в расчёт остатка на следующий год.</p> : null}
        </form>
      )}
      <h3>График выплат <span>Проведено из запланированного, млн</span></h3>
      <div className="table-scroll">
        <table className="data-table plan-figures exec-schedule">
          <thead>
            <tr>
              <th scope="col">Строка росписи</th>
              {DATES.map((day) => <th scope="col" key={day}>{dayText(day)}</th>)}
            </tr>
          </thead>
          <tbody>
            {payments.rows.map((row) => (
              <tr key={row.code}>
                <th scope="row">{row.title} <span className="muted-text">· {row.code}</span></th>
                {DATES.map((day) => {
                  const left = unpaidFor(row, day);
                  const text = <>{formatNumber(row.paid[day] ?? '0')} <span>из {formatNumber(row.planned[day] ?? '0')}</span></>;
                  return (
                    <td key={day} data-label={dayText(day)} className={line === row && form.due === day ? 'picked' : ''}>
                      {payments.editable && left > 0 ? (
                        <button type="button" className="exec-fill" disabled={locked}
                          aria-label={`Подставить ${formatNumber(left)} млн · ${row.title} · ${dayText(day)}`}
                          onClick={() => fill(row.code, day, left)}>{text}</button>
                      ) : row.paid[day] || Number(row.planned[day]) ? text : '—'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {payments.entries.length ? (
        <section className="report-group">
          <h4>Записи о платежах · {payments.entries.length}</h4>
          <ul className="exchange-decisions">
            {payments.entries.map((row) => (
              <li key={row.id}>
                {dayText(row.paid_on)}: {row.title}, {formatNumber(row.amount)} млн, {row.evidence}.{row.effective ? '' : ' Исправлено новой записью.'}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Card>
  );
}

const EMPTY = { project: '', article: '', expected: '', included: '' };

/** Что переходит в следующий год: доходы, договоры и остаток. */
function NextYearCard({ planId, disabled, onError }: Shared & { planId: number }) {
  const [rows, setRows] = useState<Increment[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [draft, setDraft] = useState<NextYear | null>(null);
  const [busy, setBusy] = useState(false);
  const failure = useFormError(onError);
  const expected = moneyFromText(form.expected);
  const included = form.included.trim() ? moneyFromText(form.included) : null;
  const ready = form.project.trim() && form.article.trim() && expected && included !== undefined;

  async function count(next: Increment[]): Promise<void> {
    setBusy(true);
    failure.clear();
    try {
      setDraft(await exchangeApi.nextYear(planId, next));
      setRows(next);
      setForm(EMPTY);
    } catch (reason) {
      failure.report(reason);
    } finally {
      setBusy(false);
    }
  }

  const edit = (field: keyof typeof EMPTY) => (value: string) => setForm((previous) => ({ ...previous, [field]: value }));
  return (
    <Card>
      <CardHead
        title="Перенос в следующий год"
        subtitle="Предпросмотр без сохранения. В расчёт входит только прирост сверх базы."
        actions={draft ? undefined : (
          <Button variant="secondary" size="sm" disabled={disabled || busy} onClick={() => void count([])}>Посчитать перенос</Button>
        )}
      />
      {draft ? (
        <>
          <ul className="kg-links exchange-goals">
            <li>Доходы: {formatNumber(draft.income.base)} в базе, с приростом {formatNumber(draft.income.total)} млн.</li>
            {draft.income.rows.map((row) => (
              <li key={`${row.project}-${row.article}`}>
                {row.project}, {row.article}: ожидается {formatNumber(row.expected)},{' '}
                {row.included === null ? 'учтённая часть неизвестна' : `уже учтено ${formatNumber(row.included)}`}, добавлено {formatNumber(row.added)} млн.
              </li>
            ))}
            {draft.obligations.map((row) => <li key={row.code}>Договор «{row.title}»: осталось заплатить {formatNumber(row.amount)} млн.</li>)}
            {Number(draft.claims) ? <li>Непогашенные требования о помощи: {formatNumber(draft.claims)} млн, войдут в резерв следующего года.</li> : null}
            <li>Заново не подают: {draft.not_requested_again.join(', ')}. Они уже в обязательствах.</li>
            <li>
              {draft.balance.closing === null
                ? `Остаток на счетах не посчитан, нет сведений: ${draft.balance.missing.join(', ').toLowerCase()}.`
                : `Остаток на счетах ${formatNumber(draft.balance.closing)} млн, свободно ${formatNumber(draft.balance.opening)}.`}
            </li>
          </ul>
          <form className="exchange-riskform" onSubmit={(event) => {
            event.preventDefault();
            void count([...rows, { project: form.project.trim(), article: form.article.trim(), expected: expected!, included: included ?? null }]);
          }}>
            <div className="form-grid form-grid--4">
              <TextField label="Проект" value={form.project} onValueChange={edit('project')} disabled={busy} required />
              <TextField label="Статья дохода" value={form.article} onValueChange={edit('article')} disabled={busy} required hint="Например, T04" />
              <NumberField label="Ожидаемый прирост" unit="млн" value={form.expected} onValueChange={edit('expected')} disabled={busy} required />
              <NumberField label="Уже в базе" unit="млн" value={form.included} onValueChange={edit('included')} disabled={busy} hint="Пусто, если неизвестно" />
            </div>
            <div className="card-footer-actions">
              <Button type="submit" disabled={disabled || busy || !ready}>{busy ? 'Считаем…' : 'Добавить прирост'}</Button>
            </div>
          </form>
        </>
      ) : null}
      {failure.error ? <p className="field-error" role="alert">{failure.error}</p> : null}
    </Card>
  );
}

/** Подписанный план меняют только с причиной. Она относится ко всем формам ниже. */
export function CorrectionCard({ reason, onReason }: { reason: string; onReason: (value: string) => void }) {
  return (
    <Card className="plan-correction">
      <CardHead title="Корректировка плана" subtitle="Изменения вступят в силу после подписания новой версии" />
      <TextField label="Причина корректировки" value={reason} onValueChange={onReason} required placeholder="Укажите причину перед сохранением" />
    </Card>
  );
}
