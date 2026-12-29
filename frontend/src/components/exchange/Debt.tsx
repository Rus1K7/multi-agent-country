import { useState, type FormEvent } from 'react';
import type { PlanChange, PlanView, RunDetails } from '../../api/exchangeClient';
import { DEBT_LIMITS, dayText } from '../../lib/exchange';
import { moneyFromText } from '../../lib/facts';
import { formatNumber } from '../../lib/money';
import { NumberField, SelectField } from '../fields';
import { Button, Card, CardHead } from '../ui';
import { usePlanEditor } from './usePlanEditor';

/** Проценты по займу между датами пересмотра и пределы долга. */
export function DebtTable({ run }: { run: RunDetails }) {
  const debt = run.snapshot.debt;
  if (!debt) return null;
  const codes = Object.keys(debt.coupons);
  const days = debt.coupons[codes[0]].map((row) => row.from);
  const grown = Object.entries(run.snapshot.projects ?? {}).filter(([, row]) => Number(row.growth ?? 0) !== 0);
  return (
    <>
      <div className="table-scroll exchange-goals">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Проценты по займу</th>
              {codes.map((code) => <th scope="col" key={code}>{code}</th>)}
            </tr>
          </thead>
          <tbody>
            {days.map((day, index) => (
              <tr key={day}>
                <th scope="row">Купон с {dayText(day)}</th>
                {codes.map((code) => {
                  const row = debt.coupons[code][index];
                  return (
                    <td key={code}>
                      {formatNumber(row.amount)} млн
                      <div className="muted-text">{formatNumber(row.rate_pct)} % годовых</div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="kg-links exchange-goals">
        <li>
          Пределы долга:{' '}
          {debt.checks.map((row) => `${DEBT_LIMITS[row.code] ?? row.code} ${formatNumber(row.need)} из ${formatNumber(row.limit)} млн`).join('; ')}.
        </li>
        {grown.map(([code, row]) => (
          <li key={code}>Проект {code} подорожал на {formatNumber(row.growth)} млн: вырос процент по кредиту подрядчика.</li>
        ))}
      </ul>
    </>
  );
}

const FIXINGS: Record<string, { label: string; days: string[] }> = {
  once: { label: 'Раз в год, 1 января', days: ['2027-01-01'] },
  twice: { label: '1 января и 1 июля', days: ['2027-01-01', '2027-07-01'] },
  quarterly: { label: 'Каждый квартал', days: ['2027-01-01', '2027-04-01', '2027-07-01', '2027-10-01'] },
};

const NUMBERS = [
  { object: 'debt:LOAN', field: 'balance_limit', label: 'Предел долга на конец года', unit: 'млн' },
  { object: 'debt:LOAN', field: 'borrowing_limit', label: 'Предел новых займов', unit: 'млн' },
  { object: 'debt:LOAN', field: 'service_pct', label: 'Выплаты по долгу, доля доходов', unit: '%' },
  { object: 'credit:D', field: 'base', label: 'Кредит подрядчика, проект D', unit: 'млн' },
  { object: 'credit:D', field: 'agreed_pct', label: 'Процент по кредиту при подписании', unit: '%' },
  { object: 'credit:D', field: 'index_pct', label: 'Процент по кредиту сейчас', unit: '%' },
  { object: 'credit:D', field: 'pass_pct', label: 'Удорожание за счёт государства', unit: '%' },
];

type Budget = NonNullable<NonNullable<PlanView['inputs']>['budget']>;

function formOf(budget: Budget): Record<string, string> | null {
  const { debt, credit } = budget;
  if (!debt || !credit?.D) return null;
  const known = Object.entries(FIXINGS).find(([, item]) => item.days.join() === debt.fixings.join());
  const values: Record<string, string> = { fixings: known ? known[0] : 'other' };
  for (const { object, field } of NUMBERS) {
    const source = (object === 'debt:LOAN' ? debt : credit.D) as unknown as Record<string, string>;
    values[`${object}.${field}`] = source[field].replace('.', ',');
  }
  return values;
}

/** Условия займа и договора с подрядчиком. Саму ставку публикует ЦБ. */
export function LoanCard({
  planId,
  disabled,
  onSaved,
  onError,
}: {
  planId?: number;
  disabled: boolean;
  onSaved: () => void;
  onError: (reason: unknown) => void;
}) {
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const { plan, saving, save, error, touched, blocked } = usePlanEditor(planId, onSaved, onError);

  const budget = plan?.inputs?.budget;
  const before = budget ? formOf(budget) : null;
  if(!plan)return <p role="status">Загружаем условия…</p>;
  if (!budget?.debt || !before) return <p>В этом плане нет данных о займе или кредите</p>;
  const locked = disabled || saving || blocked;

  const changes: PlanChange[] = [];
  if (draft && draft.fixings !== before.fixings && FIXINGS[draft.fixings]) {
    changes.push({ object: 'debt:LOAN', field: 'fixings', value: FIXINGS[draft.fixings].days });
  }
  let wrong = false;
  for (const { object, field } of draft ? NUMBERS : []) {
    const id = `${object}.${field}`;
    if (draft![id] === before[id]) continue;
    const value = moneyFromText(draft![id]);
    if (value === undefined) wrong = true;
    else changes.push({ object, field, value });
  }

  function edit(id: string): (value: string) => void {
    return (value) => {
      touched();
      setDraft((previous) => (previous ? { ...previous, [id]: value } : previous));
    };
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (await save(changes)) setDraft(null);
  }

  const credit = budget.credit!.D;
  const options = Object.entries(FIXINGS).map(([value, item]) => ({ value, label: item.label }));
  if (before.fixings === 'other') options.push({ value: 'other', label: budget.debt.fixings.map(dayText).join(', ') });
  return (
    <Card>
      <CardHead
        title="Заём и кредит подрядчика"
        subtitle="Купон меняется по ставке ЦБ в даты пересмотра по договору"
        actions={
          draft ? undefined : (
            <Button variant="secondary" size="sm" disabled={locked} onClick={() => setDraft(before)}>
              Изменить условия займа
            </Button>
          )
        }
      />
      {draft ? (
        <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
          <div className="form-grid form-grid--3">
            <SelectField label="Пересмотр купона" value={draft.fixings} onValueChange={edit('fixings')} disabled={locked} options={options} />
            {NUMBERS.map(({ object, field, label, unit }) => (
              <NumberField key={`${object}.${field}`} label={label} unit={unit} value={draft[`${object}.${field}`]}
                onValueChange={edit(`${object}.${field}`)} disabled={locked}
                error={moneyFromText(draft[`${object}.${field}`]) === undefined ? 'Укажите число.' : undefined} />
            ))}
          </div>
          <div className="card-footer-actions">
            <Button type="submit" disabled={locked || wrong || changes.length === 0}>
              {saving ? 'Сохраняем…' : 'Сохранить новую версию плана'}
            </Button>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={saving}>Отмена</Button>
          </div>
        </form>
      ) : (
        <dl className="term-lines"><div><dt>Даты пересмотра купона</dt><dd>{budget.debt.fixings.map(dayText).join(', ')}</dd></div><div><dt>Кредит по проекту D</dt><dd>{formatNumber(credit.base)} млн</dd></div><div><dt>Ставка по договору</dt><dd>{formatNumber(credit.agreed_pct)} %</dd></div><div><dt>Текущая ставка</dt><dd>{formatNumber(credit.index_pct)} %</dd></div><div><dt>Доля удорожания за счёт бюджета</dt><dd>{formatNumber(credit.pass_pct)} %</dd></div></dl>
      )}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </Card>
  );
}
