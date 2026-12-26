import type { CashRow, RunDetails } from '../../api/exchangeClient';
import { SOURCES, dayText } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';

type Field = 'total' | 'manual' | 'tied' | 'obligations' | 'reserve' | 'extra' | 'subsidies' | 'left';

const ROWS: Array<{ key: Field; label: string; optional?: boolean }> = [
  { key: 'total', label: 'Поступит с начала года' },
  { key: 'manual', label: '+ Ручная поправка', optional: true },
  { key: 'tied', label: '− Целевые деньги на договоры' },
  { key: 'obligations', label: '− Остальные обязательства' },
  { key: 'reserve', label: '− Чрезвычайный резерв' },
  { key: 'extra', label: '− Помощь сверх резерва', optional: true },
  { key: 'subsidies', label: '− Субсидии регионам', optional: true },
  { key: 'left', label: '= Свободно для проектов' },
];

/** Общая касса к каждому сроку. */
export function CashTable({ run }: { run: RunDetails }) {
  const calendar = run.snapshot.calendar ?? [];
  const general = calendar.filter((row) => row.source === 'GENERAL');
  if (general.length === 0) return null;
  const rows = ROWS.filter((row) => !row.optional || general.some((day) => Number(day[row.key] ?? 0) !== 0));
  const worst = general[general.length - 1].scenario;
  return (
    <>
      <div className="table-scroll exchange-goals">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Касса к сроку, млн</th>
              {general.map((day) => <th scope="col" key={day.date}>{dayText(day.date)}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={row.key === 'left' ? 'is-viewed' : ''}>
                <th scope="row">{row.label}</th>
                {general.map((day) => <td key={day.date}>{formatNumber(day[row.key])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="kg-links exchange-goals">
        {(run.snapshot.schedules ?? []).length > 1 ? (
          <li>
            Таблица построена по заявкам. При других разрешённых графиках к 30.06.2027 свободно:{' '}
            {run.snapshot.schedules!.slice(1).map((item) => `${formatNumber(item.left['2027-06-30'])} млн`).join(', ')}.
          </li>
        ) : null}
        <li>Конец года показан по сценарию {worst}: в нём денег меньше всего.</li>
        {calendar.filter((row) => row.source === 'CONTRACTS').map((row) => <li key={row.date}>{coverage(row)}</li>)}
      </ul>
    </>
  );
}

function coverage(row: CashRow): string {
  const start = `Договоры к ${dayText(row.date)}: обязательно ${formatNumber(row.need)} млн, доступно ${formatNumber(row.total)}`;
  return Number(row.left) < 0 ? `${start}, не хватает ${formatNumber(row.left.slice(1))} млн.` : `${start}.`;
}

/** Когда и сколько платить по строкам реестра. */
export function PaymentTable({ run }: { run: RunDetails }) {
  const payments = run.details.payments;
  if (!payments?.lines.length) return null;
  const days = Object.keys(payments.lines[0].amounts).sort();
  return (
    <>
      <div className="table-scroll exchange-goals">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">График платежей, млн</th>
              <th scope="col">За год</th>
              {days.map((day) => <th scope="col" key={day}>{dayText(day)}</th>)}
            </tr>
          </thead>
          <tbody>
            {payments.lines.map((line) => (
              <tr key={line.code}>
                <th scope="row">
                  {line.title}
                  <div className="muted-text">{line.code}, {SOURCES[line.source] ?? line.source}</div>
                </th>
                <td>{formatNumber(line.total)}</td>
                {days.map((day) => (
                  <td key={day}>
                    {formatNumber(line.amounts[day])}
                    {line.amounts[day] !== line.wish[day] ? (
                      <div className="muted-text">просили {formatNumber(line.wish[day])}</div>
                    ) : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {Number(payments.moved) !== 0 ? (
        <p className="muted-text exchange-goals">
          Часть платежей сдвинута в пределах договоров. Это ближайший к заявкам график, на который хватает денег.
        </p>
      ) : null}
    </>
  );
}
