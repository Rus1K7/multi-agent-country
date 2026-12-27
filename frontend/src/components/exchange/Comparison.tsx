import { useEffect, useState } from 'react';
import {
  exchangeApi,
  type Comparison,
  type Pair,
  type RunSummary,
  type Sensitivity,
} from '../../api/exchangeClient';
import {
  BALANCE_ROWS,
  closeness,
  conditionName,
  conditionValue,
  describeChange,
  describeOutcome,
  describeThreshold,
  holdsText,
  matters,
  sensitivityName,
  withUnit,
} from '../../lib/comparison';
import { formatDateTime } from '../../lib/dates';
import { agencyName, choiceText, signed } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { SelectField } from '../fields';
import { Button, Card, CardHead, InfoNote } from '../ui';

interface Shared {
  onError: (reason: unknown) => void;
}

function percent(value: string | null): string {
  return value === null ? '—' : `${formatNumber(value)} %`;
}

function change(pair: Pair): string {
  return pair.delta === null ? '—' : signed(pair.delta);
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** Две версии плана рядом: что поменяли, что из этого вышло и сошёлся ли баланс. */
export function ComparisonCard({ planId, refresh, onError }: Shared & { planId: number; refresh: string }) {
  const [data, setData] = useState<Comparison | null>(null);
  const [part, setPart] = useState(0);
  const [picked, setPicked] = useState<{ base: number; other: number } | null>(null);

  useEffect(() => {
    let active = true;
    exchangeApi
      .compare(planId, picked?.base, picked?.other)
      .then((next) => {
        if (active) setData(next);
      })
      .catch((reason: unknown) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [planId, refresh, picked, onError]);

  if (!data) return <p role="status">Загружаем версии плана…</p>;
  if (data.base === null || data.other === null)
    return <Card>Для сравнения нужны две версии плана с завершённым расчётом.</Card>;
  const { base, other } = data;
  const ready = data.versions.filter((row) => row.run);
  const options = (keep: (revision: number) => boolean) =>
    ready
      .filter((row) => keep(row.revision))
      .map((row) => ({
        value: String(row.revision),
        label: `Версия ${row.revision}${row.revision === data.signed ? ', подписана' : ''} · ${formatDateTime(row.created_at)}`,
      }));
  const titles = Object.fromEntries((data.goals ?? []).map((row) => [row.goal, row.title]));
  const reasons = data.versions.filter((row) => row.reason && row.revision > base && row.revision <= other);
  const balance = data.balance ?? [];
  const moved = balance.filter((row) => row.rows.length);
  return (
    <Card>
      <CardHead
        title="Сравнение версий"
        subtitle="Сравниваются последние расчёты двух версий плана. Прежние расчёты не меняются."
      />
      <div className="form-grid form-grid--2">
        <SelectField
          label="Было"
          value={String(base)}
          options={options((revision) => revision < other)}
          onValueChange={(value) => setPicked({ base: Number(value), other })}
        />
        <SelectField
          label="Стало"
          value={String(other)}
          options={options((revision) => revision > base)}
          onValueChange={(value) => setPicked({ base, other: Number(value) })}
        />
      </div>
      <div className="exchange-outcome">
        <InfoNote tone="info">{describeOutcome(data)}</InfoNote>
      </div>
      <nav className="plan-sub" aria-label="Что сравнить">
        {['Показатели', 'Условия', 'Сценарии и баланс'].map((name, i) => (
          <button type="button" key={name} onClick={() => setPart(i)} aria-pressed={part === i}>
            {name}
          </button>
        ))}
      </nav>
      {part === 0 && (
        <div className="table-scroll exchange-goals">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Показатель</th>
                <th scope="col">Цель</th>
                <th scope="col">Прогноз был</th>
                <th scope="col">Прогноз стал</th>
                <th scope="col">Изменение</th>
                <th scope="col">Доля цели</th>
              </tr>
            </thead>
            <tbody>
              {data.goals?.map((row) => (
                <tr key={row.goal} className={Number(row.forecast.delta) ? 'is-viewed' : ''}>
                  <th scope="row">
                    {row.title}
                    <div className="muted-text">
                      {agencyName(row.owner)}, {row.unit}
                    </div>
                  </th>
                  <td>{formatNumber(row.target.other)}</td>
                  <td>{formatNumber(row.forecast.base)}</td>
                  <td>{formatNumber(row.forecast.other)}</td>
                  <td>{change(row.forecast)}</td>
                  <td>
                    {row.target_pct.base === row.target_pct.other
                      ? percent(row.target_pct.other)
                      : `${percent(row.target_pct.base)}, стало ${percent(row.target_pct.other)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {part === 1 && (
        <>
          <h3>Что изменили</h3>
          <ul className="kg-links exchange-goals">
            {data.changes?.map((row, index) => (
              <li key={index}>{describeChange(row)}</li>
            ))}
            {reasons.map((row) => (
              <li key={`reason-${row.revision}`}>
                Причина версии {row.revision}: {row.reason}.
              </li>
            ))}
          </ul>
          {data.conditions?.length ? (
            <div className="table-scroll exchange-goals">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Условие расчёта</th>
                    <th scope="col">Было</th>
                    <th scope="col">Стало</th>
                    <th scope="col">Изменение</th>
                  </tr>
                </thead>
                <tbody>
                  {data.conditions.map((row) => (
                    <tr key={[row.code, row.subject, row.goal, row.scenario].join()}>
                      <th scope="row">{conditionName(row, titles)}</th>
                      <td>{conditionValue(row, 'base')}</td>
                      <td>{conditionValue(row, 'other')}</td>
                      <td>{change(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted-text">Условия расчёта совпадают.</p>
          )}
        </>
      )}
      {part === 2 && (
        <section className="report-group">
          <h4>Как изменились сценарии и баланс</h4>
          <div className="table-scroll exchange-goals">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Сценарий, млн</th>
                  <th scope="col">Лимит</th>
                  <th scope="col">Эффект</th>
                  <th scope="col">Остаток после проектов</th>
                </tr>
              </thead>
              <tbody>
                {data.scenarios?.map((row) => (
                  <tr key={row.code}>
                    <th scope="row">{row.code}</th>
                    {[row.limit, row.effect, row.left].map((pair, index) => (
                      <td key={index}>
                        {formatNumber(pair.other)}
                        <div className="muted-text">было {formatNumber(pair.base)}</div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="kg-links">
            {moved.map((row) => (
              <li key={row.scenario}>
                Лимит {row.scenario}:{' '}
                {row.rows
                  .map((part) => `${BALANCE_ROWS[part.code] ?? part.code} ${signed(part.effect)}`)
                  .join(', ')}{' '}
                млн.
              </li>
            ))}
            {balance.some((row) => row.ok === null) ? (
              <li>В одной из версий ещё не было баланса, сверить его нельзя.</li>
            ) : balance.every((row) => row.ok) ? (
              <li>Баланс обеих версий сошёлся{moved.length ? '' : ', лимиты прежние'}.</li>
            ) : null}
          </ul>
        </section>
      )}
      {balance.some((row) => row.ok === false) ? (
        <InfoNote tone="danger" title="Баланс не сошёлся">
          Сценарии:{' '}
          {balance
            .filter((row) => row.ok === false)
            .map((row) => row.scenario)
            .join(', ')}
          . Сверьте строки лимита.
        </InfoNote>
      ) : null}
    </Card>
  );
}

/** При каком изменении условий победит другой набор. */
export function SensitivityCard({ run, disabled, onError }: Shared & { run: RunSummary; disabled: boolean }) {
  const [data, setData] = useState<Sensitivity | null>(null);
  const [busy, setBusy] = useState(false);
  if (run.preliminary || run.result !== 'ok' || run.certainty !== 'optimal')
    return <Card>Пороги можно рассчитать после окончательного выбора проектов.</Card>;

  async function count(): Promise<void> {
    setBusy(true);
    try {
      setData(await exchangeApi.getSensitivity(run.run_id));
    } catch (reason) {
      onError(reason);
    } finally {
      setBusy(false);
    }
  }

  const rows = data?.rows.filter(matters).sort((left, right) => closeness(left) - closeness(right)) ?? [];
  const calm = data?.rows.filter((row) => !matters(row)) ?? [];
  return (
    <Card>
      <CardHead
        title="Насколько устойчив выбор"
        subtitle="Меняем одно условие, остальные прежние. Для каждого значения модель заново сравнивает все наборы."
        actions={
          data ? undefined : (
            <Button variant="secondary" size="sm" disabled={disabled || busy} onClick={() => void count()}>
              {busy ? 'Считаем…' : 'Найти пороги'}
            </Button>
          )
        }
      />
      {data ? (
        <>
          <p>
            Выбран набор {choiceText(data.chosen, data.volumes) || 'без проектов'}, худший эффект{' '}
            {signed(data.effect)} млн.
            {data.runner_up
              ? ` Следующий набор ${data.runner_up.projects.join(' + ') || 'без проектов'} отстаёт на ${formatNumber(data.runner_up.gap)} млн.`
              : ''}
          </p>
          <div className="table-scroll exchange-goals">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Условие</th>
                  <th scope="col">Сейчас</th>
                  <th scope="col">Выбор прежний</th>
                  <th scope="col">Что изменит выбор</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.code}-${row.subject}`}>
                    <th scope="row">{sensitivityName(row)}</th>
                    <td>{withUnit(row.value, row.unit)}</td>
                    <td>{holdsText(row)}</td>
                    <td>
                      {[row.down, row.up].map((side, index) => {
                        const text = describeThreshold(side);
                        return text ? <div key={index}>{text}</div> : null;
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {calm.length ? (
            <p className="muted-text">
              Выбор не зависит от таких условий:{' '}
              {calm.map((row) => lowerFirst(sensitivityName(row))).join(', ')}.
            </p>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}
