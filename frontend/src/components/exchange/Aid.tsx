import { useEffect, useState, type FormEvent } from 'react';
import { exchangeApi, type Aid, type AidCheck, type AidClaim } from '../../api/exchangeClient';
import { useSend } from '../../lib/actions';
import { dayText, type Tone } from '../../lib/exchange';
import { moneyFromText } from '../../lib/facts';
import { formatNumber } from '../../lib/money';
import { DATES } from '../../lib/obligations';
import { DateField, NumberField, SelectField, TextField } from '../fields';
import { Badge, Button, Card, CardHead } from '../ui';

const STATES: Record<AidClaim['state'], { label: string; tone: Tone }> = {
  waiting: { label: 'Ждёт разрешения', tone: 'warning' },
  ready: { label: 'Можно платить', tone: 'info' },
  blocked: { label: 'Предел исчерпан', tone: 'danger' },
  paid: { label: 'Оплачено', tone: 'success' },
  closed: { label: 'Снято', tone: 'neutral' },
};

interface Shared {
  runId: number;
  disabled: boolean;
  onSaved: () => void;
  onError: (reason: unknown) => void;
}

/** Требования о помощи: подтверждает Служба ЧС, разрешает Правительство, платит Казначейство. */
export function AidCard({ processId, status, disabled, onSaved, onError }: Omit<Shared, 'runId'> & { processId: string; status: string }) {
  const [data, setData] = useState<Aid | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    let timer = 0;
    const load = async (): Promise<void> => {
      try {
        const next = await exchangeApi.getAid(processId);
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
  }, [processId, status, reload, onError]);

  if (!data) return <p role="status">Загружаем требования о помощи…</p>;
  if (!data.signed) return <Card>Помощь при ЧС доступна после подписания росписи.</Card>;
  const shared = {
    runId: data.run_id,
    disabled,
    onError,
    onSaved: () => {
      setReload((value) => value + 1);
      onSaved();
    },
  };
  const open = data.claims.filter((row) => row.state !== 'paid' && row.state !== 'closed');
  const ready = open.filter((row) => row.state === 'ready');
  const action = data.can === 'claim' ? 'Внесите новое требование или уточните подтверждённую сумму.' :
    data.can === 'authorize' ? 'Укажите, сколько можно выплатить по требованию Службы ЧС.' :
    data.can === 'pay' && ready.length ? 'Проверьте свободный остаток на счёте, затем укажите сумму и документ.' :
    data.can === 'pay' && open.length ? 'Пока нет доступных выплат. Проверьте разрешение Правительства и лимит фонда.' :
    data.can === 'pay' ? 'Открытых требований нет. Обычные выплаты находятся в разделе «Платежи».' :
    'Здесь видны требования и выплаты за счёт чрезвычайного фонда и дополнительных средств.';
  return (
    <Card className="exec-aid">
      <CardHead
        title="Помощь при чрезвычайных ситуациях"
        subtitle={action}
      />
      <ul className="aid-balance">
        {data.sources.map((row) => (
          <li key={row.code}>
            <strong>{row.title}, млн</strong>
            <dl>
              <div><dt>Предел</dt><dd>{formatNumber(row.limit)}</dd></div>
              <div><dt>Выплачено</dt><dd>{formatNumber(row.paid)}</dd></div>
              <div><dt>К выплате</dt><dd>{formatNumber(Number(row.accepted) - Number(row.paid))}</dd></div>
              <div><dt>Свободно</dt><dd>{formatNumber(row.free)}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
      {data.claims.length ? (
        <div className="table-scroll exchange-goals">
          <table className="data-table plan-figures exec-claims">
            <thead>
              <tr>
                <th scope="col">Требование, млн</th>
                <th scope="col">Сумма</th>
                <th scope="col">Принято</th>
                <th scope="col">Разрешено</th>
                <th scope="col">Выплачено</th>
                <th scope="col">Состояние</th>
              </tr>
            </thead>
            <tbody>
              {data.claims.map((row) => (
                <tr key={row.number}>
                  <th scope="row">
                    {row.event}
                    <div className="muted-text">
                      {[row.source === 'AID' ? 'сверх резерва' : '', row.due ? `к ${dayText(row.due)}` : '', row.evidence].filter(Boolean).join(', ')}
                    </div>
                  </th>
                  <td data-label="Сумма">{formatNumber(row.amount)}</td>
                  <td data-label="Принято">{formatNumber(row.accepted)}</td>
                  <td data-label="Разрешено">{row.authority === null ? '—' : formatNumber(row.authority)}</td>
                  <td data-label="Выплачено">{formatNumber(row.paid)}</td>
                  <td data-label="Состояние">
                    <Badge tone={STATES[row.state].tone}>{STATES[row.state].label}</Badge>
                    {Number(row.uncovered) ? (
                      <div className="muted-text">Не покрыто {formatNumber(row.uncovered)}, нужно отдельное решение</div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted-text">Требований пока нет.</p>}
      {data.can === 'claim' ? <ClaimForm {...shared} claims={data.claims} withExtra={data.sources.some((row) => row.code === 'AID')} /> : null}
      {data.can === 'authorize' ? <AuthorityForm {...shared} claims={open.filter((row) => row.number)} /> : null}
      {data.can === 'pay' && ready.length ? (
        <PaymentForm key={ready.map((r) => r.number + '-' + r.paid + '-' + r.authority).join(',')} {...shared} claims={ready} />
      ) : null}
      {data.payments.length ? (
        <section className="report-group">
          <h4>Выплаты · {data.payments.length}</h4>
          <ul className="exchange-decisions">
            {data.payments.map((row) => (
              <li key={row.id}>
                {dayText(row.paid_on)}: {row.event}, {formatNumber(row.amount)} млн, {row.evidence}, на счёте было{' '}
                {formatNumber(row.cash)}.{row.effective ? '' : ' Исправлено новой записью.'}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Card>
  );
}

const NEW = 'new';

function ClaimForm({ runId, claims, withExtra, disabled, ...rest }: Shared & { claims: AidClaim[]; withExtra: boolean }) {
  const [target, setTarget] = useState(NEW);
  const [form, setForm] = useState({ event: '', amount: '', due: DATES[1], source: 'RESERVE', evidence: '' });
  const { sending, send, error } = useSend(rest);
  const locked = disabled || sending;
  const amount = moneyFromText(form.amount);
  const edit = (field: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [field]: value }));
  const known = claims.find((row) => String(row.number) === target);

  function pick(value: string): void {
    setTarget(value);
    const row = claims.find((item) => String(item.number) === value);
    if (row) {
      setForm({ event: row.event, amount: row.amount.replace('.', ','), due: row.due ?? DATES[1], source: row.source, evidence: '' });
    }
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const done = await send((key) => exchangeApi.addClaim(runId, {
      event: form.event.trim(), amount, due: form.due, source: form.source, evidence_code: form.evidence.trim(), corrects: known?.id ?? null,
    }, key));
    if (done) {
      setTarget(NEW);
      setForm((previous) => ({ ...previous, event: '', amount: '', evidence: '' }));
    }
  }

  return (
    <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
      <div className="form-grid form-grid--3">
        <SelectField label="Что вносим" value={target} onValueChange={pick} disabled={locked} options={[
          { value: NEW, label: 'Новое требование' },
          ...claims.filter((row) => row.id !== null).map((row) => ({ value: String(row.number), label: `Уточнить: ${row.event}` })),
        ]} />
        <TextField label="Событие" value={form.event} onValueChange={edit('event')} disabled={locked} required hint="Без имён пострадавших" />
        <NumberField label="Подтверждённая сумма" unit="млн" value={form.amount} onValueChange={edit('amount')} disabled={locked} required
          hint={known ? 'Если страховщик заплатил сам, укажите остаток' : undefined} />
        <SelectField label="Нужно к сроку" value={form.due} onValueChange={edit('due')} disabled={locked}
          options={DATES.map((day) => ({ value: day, label: dayText(day) }))} />
        {withExtra ? (
          <SelectField label="Источник" value={form.source} onValueChange={edit('source')} disabled={locked || Boolean(known)}
            options={[{ value: 'RESERVE', label: 'Чрезвычайный фонд' }, { value: 'AID', label: 'Помощь сверх резерва' }]} />
        ) : null}
        <TextField label="Документ" value={form.evidence} onValueChange={edit('evidence')} disabled={locked} required hint="Например, Акт 3" />
      </div>
      <div className="card-footer-actions">
        <Button type="submit" disabled={locked || !form.event.trim() || !amount || !form.evidence.trim()}>
          {sending ? 'Сохраняем…' : known ? 'Уточнить требование' : 'Внести требование'}
        </Button>
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </form>
  );
}

function AuthorityForm({ runId, claims, disabled, ...rest }: Shared & { claims: AidClaim[] }) {
  const [number, setNumber] = useState('');
  const [amount, setAmount] = useState('');
  const [basis, setBasis] = useState('');
  const { sending, send, error } = useSend(rest);
  const locked = disabled || sending;
  const value = moneyFromText(amount);
  if (!claims.length) return <p className="muted-text">Требований, по которым нужно решение, нет.</p>;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const done = await send((key) => exchangeApi.authorizeClaim(runId, Number(number), { amount: value, basis: basis.trim() }, key));
    if (done) {
      setNumber('');
      setAmount('');
      setBasis('');
    }
  }

  return (
    <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
      <div className="form-grid form-grid--3">
        <SelectField label="Требование" value={number} onValueChange={setNumber} disabled={locked} options={[
          { value: '', label: 'Выберите требование' },
          ...claims.map((row) => ({ value: String(row.number), label: `${row.event}, ${formatNumber(row.amount)} млн` })),
        ]} />
        <NumberField label="Разрешить выплатить всего" unit="млн" value={amount} onValueChange={setAmount} disabled={locked} required
          hint="Вместе с уже выплаченным" />
        <TextField label="Основание" value={basis} onValueChange={setBasis} disabled={locked} required hint="Например, Распоряжение 5" />
      </div>
      <div className="card-footer-actions">
        <Button type="submit" disabled={locked || !number || !value || !basis.trim()}>{sending ? 'Сохраняем…' : 'Разрешить'}</Button>
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </form>
  );
}

/** Сначала сервер считает доступную сумму по остатку на счёте, затем Казначейство платит. */
function PaymentForm({ runId, claims, disabled, ...rest }: Shared & { claims: AidClaim[] }) {
  const [number, setNumber] = useState(String(claims[0].number));
  const [form, setForm] = useState({ cash: '', amount: '', paid_on: '2027-06-30', evidence: '' });
  const [found, setFound] = useState<AidCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const { sending, send, error } = useSend(rest);
  const locked = disabled || sending || checking;
  const cash = moneyFromText(form.cash);
  const amount = moneyFromText(form.amount);

  function edit(field: keyof typeof form) {
    return (value: string) => {
      setForm((previous) => ({ ...previous, [field]: value }));
      if (field === 'cash') setFound(null); // прежний ответ относился к другому остатку
    };
  }

  async function check(): Promise<void> {
    setChecking(true);
    try {
      const next = await exchangeApi.checkClaim(runId, Number(number), cash!);
      setFound(next);
      setForm((previous) => ({ ...previous, amount: next.payable.replace('.', ',') }));
    } catch (reason) {
      rest.onError(reason);
    } finally {
      setChecking(false);
    }
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const done = await send((key) => exchangeApi.payClaim(runId, Number(number), {
      amount, cash, paid_on: form.paid_on, evidence_code: form.evidence.trim(),
    }, key));
    if (done) {
      setFound(null);
      setForm((previous) => ({ ...previous, cash: '', amount: '', evidence: '' }));
    }
  }

  return (
    <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
      <div className="form-grid form-grid--2">
        <SelectField label="Требование" value={number} disabled={locked}
          onValueChange={(value) => { setNumber(value); setFound(null); }}
          options={claims.map((row) => ({ value: String(row.number), label: `${row.event}, осталось ${formatNumber(Number(row.amount) - Number(row.paid))} млн` }))} />
        <NumberField label="Свободно на счёте по выписке" unit="млн" value={form.cash} onValueChange={edit('cash')} disabled={locked} required
          hint="После всех платежей, срок которых наступил" />
      </div>
      {found ? (
        <>
          <p role="status">
            Сейчас можно выплатить <strong>{formatNumber(found.payable)} млн</strong>. Ограничение — {found.reason}. Не покрыто{' '}
            {formatNumber(found.uncovered)} млн. <span className="muted-text">Остаток источника {formatNumber(found.left)},
            свободно {formatNumber(found.free)}, разрешено ещё {formatNumber(found.authority)}.</span>
          </p>
          <div className="form-grid form-grid--3">
            <NumberField label="Выплатить" unit="млн" error={Number(amount) > Number(found.payable) ? "Сумма больше доступной" : undefined} value={form.amount} onValueChange={edit('amount')} disabled={locked} required />
            <DateField label="Дата платежа" value={form.paid_on} onValueChange={edit('paid_on')} disabled={locked} required />
            <TextField label="Документ" value={form.evidence} onValueChange={edit('evidence')} disabled={locked} required hint="Например, ПП-9" />
          </div>
        </>
      ) : null}
      <div className="card-footer-actions">
        {found ? (
          <Button type="submit" disabled={locked || !Number(amount) || Number(amount) > Number(found.payable) || !form.paid_on || !form.evidence.trim()}>
            {sending ? 'Проводим…' : 'Выплатить'}
          </Button>
        ) : (
          <Button onClick={() => void check()} disabled={locked || !cash}>
            {checking ? 'Считаем…' : 'Сколько можно выплатить'}
          </Button>
        )}
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </form>
  );
}
