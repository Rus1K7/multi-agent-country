import { useEffect, useState, type FormEvent } from 'react';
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
import { useActionKey, useFormError } from '../../lib/actions';
import { agencyName, dayText, signed } from '../../lib/exchange';
import { moneyFromText } from '../../lib/facts';
import { formatNumber, parseDecimal } from '../../lib/money';
import { DATES } from '../../lib/obligations';
import { NumberField, SelectField, TextField } from '../fields';
import { Badge, Button, Card, CardHead, InfoNote } from '../ui';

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

/** Поле с датой: в общем наборе полей его нет. */
function DateField({ id, label, value, onValueChange, disabled }: {
  id: string;
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">{label}</label>
      <div className="input-wrap">
        <input id={id} type="date" className="input" value={value} disabled={disabled} onChange={(event) => onValueChange(event.target.value)} />
      </div>
    </div>
  );
}

interface Shared {
  disabled: boolean;
  onSaved: () => void;
  onError: (reason: unknown) => void;
}

/** Одна отправка формы: ключ, занятость и ошибка рядом с формой. */
function useSend({ onSaved, onError }: Pick<Shared, 'onSaved' | 'onError'>) {
  const [sending, setSending] = useState(false);
  const key = useActionKey();
  const failure = useFormError(onError);
  async function send(action: (key: string) => Promise<unknown>): Promise<boolean> {
    setSending(true);
    failure.clear();
    try {
      await action(key.current());
      onSaved();
      return true;
    } catch (reason) {
      failure.report(reason);
      return false;
    } finally {
      key.reset();
      setSending(false);
    }
  }
  return { sending, send, error: failure.error };
}

/** Факты, отклонения и платежи подписанного плана. */
export function ExecutionCards({ view, user, ...shared }: Shared & { view: ProcessView; user: SessionUser }) {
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

  if (!data?.signed) return null;
  const saved = () => {
    setReload((value) => value + 1);
    shared.onSaved();
  };
  return (
    <>
      <Indicators data={data} {...shared} onSaved={saved} />
      {data.deviations.length ? <Deviations rows={data.deviations} {...shared} onSaved={saved} /> : null}
      {data.payments ? <Payments data={data} {...shared} onSaved={saved} /> : null}
      {user.actions.includes('start_process') && data.active ? <NextYearCard planId={view.plan_id} {...shared} /> : null}
    </>
  );
}

function Indicators({ data, disabled, onSaved, onError }: Shared & { data: Execution }) {
  const mine = data.indicators.filter((row) => row.editable);
  return (
    <Card>
      <CardHead title="План и факт" subtitle="Прогноз взят из подписанного расчёта и больше не меняется. С ним сравнивают только итог года." />
      <div className="table-scroll">
        <table className="data-table">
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
                    <div className="muted-text">{agencyName(row.owner)}, {row.unit}</div>
                  </th>
                  <td>{formatNumber(row.guaranteed)}</td>
                  <td>{formatNumber(row.forecast)}</td>
                  <td>
                    {fact ? formatNumber(fact.value) : '—'}
                    {fact ? <div className="muted-text">{fact.evidence}</div> : null}
                  </td>
                  <td>{fact ? signed(String(fact.value - parseDecimal(row.forecast))) : '—'}</td>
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
    <Card>
      <CardHead title="Отклонения" subtitle="Причину, меру, ответственного и срок называет ведомство. Прогноз при этом не переписывают." />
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
        <DateField id={`answer-${row.id}`} label="Срок" value={form.due_on} onValueChange={edit('due_on')} disabled={locked} />
      </div>
      <div className="card-footer-actions">
        <Button type="submit" disabled={locked || !ready}>{sending ? 'Отправляем…' : 'Отправить ответ'}</Button>
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </form>
  );
}

const PLAN_DAY = '2027-06-30'; // план на 2027 год, поэтому сегодняшняя дата здесь не подходит

function Payments({ data, disabled, ...rest }: Shared & { data: Execution }) {
  const payments = data.payments!;
  const [form, setForm] = useState({ code: '', due: DATES[1], amount: '', paid_on: PLAN_DAY, evidence_code: '' });
  const { sending, send, error } = useSend(rest);
  const locked = disabled || sending;
  const amount = moneyFromText(form.amount);
  const edit = (field: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [field]: value }));
  const flows = new Set(payments.flows.map((row) => row.code));

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const done = await send((key) => exchangeApi.recordPayment(data.run_id, {
      ...form, amount, evidence_code: form.evidence_code.trim(), kind: flows.has(form.code) ? 'flow' : 'payment',
    }, key));
    if (done) setForm((previous) => ({ ...previous, amount: '', evidence_code: '' }));
  }

  return (
    <Card>
      <CardHead title="Платежи по росписи" subtitle="Казначейство платит в пределах строки и срока. Оплаченное новая версия плана не отменяет." />
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Строка росписи, млн</th>
              {DATES.map((day) => <th scope="col" key={day}>{dayText(day)}</th>)}
            </tr>
          </thead>
          <tbody>
            {payments.rows.map((row) => (
              <tr key={row.code}>
                <th scope="row">{row.title}<div className="muted-text">{row.code}</div></th>
                {DATES.map((day) => (
                  <td key={day}>
                    {row.paid[day] ? formatNumber(row.paid[day]) : '—'}
                    <div className="muted-text">план {formatNumber(row.planned[day] ?? '0')}</div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {payments.editable ? (
        <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
          <div className="form-grid form-grid--3">
            <SelectField label="Что проводим" value={form.code} onValueChange={edit('code')} disabled={locked} options={[
              { value: '', label: 'Выберите строку' },
              ...payments.rows.map((row) => ({ value: row.code, label: row.title })),
              ...payments.flows.map((row) => ({ value: row.code, label: `Движение по счетам: ${row.title}` })),
            ]} />
            <SelectField label="За срок" value={form.due} onValueChange={edit('due')} disabled={locked}
              options={DATES.map((day) => ({ value: day, label: dayText(day) }))} />
            <NumberField label="Сумма" unit="млн" value={form.amount} onValueChange={edit('amount')} disabled={locked} required
              error={form.amount && !amount ? 'Укажите сумму.' : undefined} />
            <DateField id="payment-date" label="Дата платежа" value={form.paid_on} onValueChange={edit('paid_on')} disabled={locked} />
            <TextField label="Документ" value={form.evidence_code} onValueChange={edit('evidence_code')} disabled={locked} required hint="Например, ПП-15" />
          </div>
          <div className="card-footer-actions">
            <Button type="submit" disabled={locked || !form.code || !amount || !form.paid_on || !form.evidence_code.trim()}>
              {sending ? 'Проводим…' : 'Провести'}
            </Button>
          </div>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
        </form>
      ) : null}
      {payments.entries.length ? (
        <details>
          <summary>Записей: {payments.entries.length}</summary>
          <ul className="exchange-decisions">
            {payments.entries.map((row) => (
              <li key={row.id}>
                {dayText(row.paid_on)}: {row.title}, {formatNumber(row.amount)} млн, {row.evidence}.{row.effective ? '' : ' Исправлено новой записью.'}
              </li>
            ))}
          </ul>
        </details>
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
        subtitle="Предварительный расчёт, он ничего не записывает. Из ожидаемого прироста добавляется только то, чего ещё нет в базе."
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
    <Card>
      <CardHead title="Корректировка плана" subtitle="Роспись подписана. Правка создаст новую версию, а действующая роспись останется в силе до новой подписи." />
      <TextField label="Причина корректировки" value={reason} onValueChange={onReason} required hint="Без причины правки ниже не сохранятся." />
      {reason.trim() ? null : <InfoNote tone="info">Укажите причину, затем измените нужные условия ниже.</InfoNote>}
    </Card>
  );
}
