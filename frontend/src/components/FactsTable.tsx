import type { Fact } from '../types';
import { formatDate } from '../lib/dates';
import { formatMoney, formatNumber, formatSignedMoney } from '../lib/money';
import { formatCount } from '../lib/units';

export function FactsTable({ facts }: { facts: Fact[] }) {
  if (facts.length === 0) return null;
  return (
    <div className="table-scroll">
      <table className="data-table facts-table">
        <caption className="visually-hidden">Факты по расчёту</caption>
        <thead>
          <tr>
            <th scope="col">Показатель</th>
            <th scope="col">Сценарий</th>
            <th scope="col">Дата</th>
            <th scope="col">Прогноз</th>
            <th scope="col">Факт</th>
            <th scope="col">Отклонение</th>
            <th scope="col">Источник</th>
          </tr>
        </thead>
        <tbody>
          {facts.map((fact) => (
            <tr key={fact.id}>
              <th scope="row">{fact.indicatorLabel}</th>
              <td>{fact.scenario}</td>
              <td>{formatDate(fact.date)}</td>
              <td className="numeric-cell">
                {fact.unit === 'млн'
                  ? formatMoney(fact.forecast)
                  : formatCount(Number(fact.forecast), fact.unit)}
              </td>
              <td className="numeric-cell">
                {fact.unit === 'млн'
                  ? formatMoney(fact.value)
                  : formatCount(Number(fact.value), fact.unit)}
              </td>
              <td
                className={`numeric-cell ${Number(fact.deviation) < 0 ? 'text-danger' : 'text-positive'}`}
              >
                {fact.unit === 'млн'
                  ? formatSignedMoney(fact.deviation)
                  : `${Number(fact.deviation) > 0 ? '+' : ''}${formatNumber(fact.deviation)}`}
              </td>
              <td>{fact.source}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
