import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExamplesClient } from '../api/examplesClient';
import { CASES } from '../data/cases';
import { formatDate } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { useApp } from '../state/AppContext';
import { Badge, Button, Card, CardHead, Icon, InfoNote, PageHeader } from '../components/ui';

interface CheckRow {
  id: string;
  title: string;
  expected: string;
  actual: string;
  passed: boolean;
  error?: string;
}

async function runChecks(): Promise<CheckRow[]> {
  const api = new ExamplesClient();
  const rows: CheckRow[] = [];
  const push = (
    id: string,
    title: string,
    expected: string,
    actual: string,
    passed: boolean,
    error?: string,
  ) => rows.push({ id, title, expected, actual, passed, error });

  const rate8 = await api.loadCase('rate_8');
  push(
    'rate_8',
    'Ставка 8 %, только S1',
    'Лимит 150 млн; проценты 10; обязательства 9 800',
    `Лимит ${formatMoney(rate8.latestRun?.result.commonLimit)}; проценты ${formatMoney(rate8.latestRun?.result.alpha.S1.interest)}; обязательства ${formatMoney(rate8.latestRun?.result.alpha.S1.obligations)}`,
    rate8.latestRun?.result.commonLimit === '150' &&
      rate8.latestRun?.result.alpha.S1.interest === '10' &&
      rate8.latestRun?.result.alpha.S1.obligations === '9800',
  );

  const rate10 = await api.loadCase('rate_10');
  push(
    'rate_10',
    'Ставка 10 %, только S1',
    'Лимит 148; проценты 12; обязательства 9 802; в истории 2 расчёта',
    `Лимит ${formatMoney(rate10.latestRun?.result.commonLimit)}; проценты ${formatMoney(rate10.latestRun?.result.alpha.S1.interest)}; обязательства ${formatMoney(rate10.latestRun?.result.alpha.S1.obligations)}; расчётов ${rate10.runs.length}`,
    rate10.latestRun?.result.commonLimit === '148' &&
      rate10.latestRun?.result.alpha.S1.interest === '12' &&
      rate10.latestRun?.result.alpha.S1.obligations === '9802' &&
      rate10.runs.length === 2,
  );

  const budget = await api.loadCase('budget');
  push(
    'budget',
    'Четыре сценария и две заявки',
    'Лимиты 150/148/129/109; общий 109; выбран A; худший эффект +8',
    `Лимиты ${['S1', 'S2', 'S3', 'S4'].map((code) => formatMoney(budget.latestRun?.result.limits[code], false)).join('/')}; общий ${formatMoney(budget.latestRun?.result.commonLimit)}; выбран ${budget.latestRun?.result.selected.join(' + ') || '—'}; худший ${budget.latestRun?.result.worstEffect}`,
    budget.latestRun?.result.commonLimit === '109' &&
      budget.latestRun?.result.selected.join('+') === 'A' &&
      budget.latestRun?.result.worstEffect === '8',
  );

  const switchB = await api.loadCase('switch_b');
  push(
    'switch_b',
    'Выгода B в S4 увеличена до 70',
    'Выбран B с худшим эффектом +10; доступны оба расчёта',
    `Выбран ${switchB.latestRun?.result.selected.join(' + ') || '—'}; худший ${switchB.latestRun?.result.worstEffect}; расчётов ${switchB.runs.length}`,
    switchB.latestRun?.result.selected.join('+') === 'B' &&
      switchB.latestRun?.result.worstEffect === '10' &&
      switchB.runs.length === 2,
  );

  const minimum = await api.loadCase('minimum_103');
  push(
    'minimum_103',
    'Минимум услуги 103 пациента',
    'Статус no_feasible_plan; конкретные нарушения по вариантам',
    `Статус ${minimum.latestRun?.result.status}; пройдено вариантов ${minimum.latestRun?.result.variants.filter((variant) => variant.feasible).length}; нарушений ${minimum.latestRun?.result.variants.reduce((total, variant) => total + variant.violations.length, 0)}`,
    minimum.latestRun?.result.status === 'no_feasible_plan' &&
      minimum.latestRun?.result.variants.filter((variant) => variant.feasible).length === 0,
  );

  const hours = await api.loadCase('hours_5');
  push(
    'hours_5',
    'Доступная мощность 5 часов',
    'A отклонён по мощности; выбран B; эффект +5',
    `Выбран ${hours.latestRun?.result.selected.join(' + ') || '—'}; худший ${hours.latestRun?.result.worstEffect}; нарушение A: ${hours.latestRun?.result.variants.find((variant) => variant.projects.join('+') === 'A')?.violations.map((violation) => violation.code).join(', ')}`,
    hours.latestRun?.result.selected.join('+') === 'B' &&
      hours.latestRun?.result.worstEffect === '5' &&
      Boolean(hours.latestRun?.result.variants.find((variant) => variant.projects.join('+') === 'A')?.violations.some((violation) => violation.code === 'capacity')),
  );

  const cashOk = await api.loadCase('cash_ok');
  const cashOkResult = cashOk.latestRun?.result.cash;
  push(
    'cash_ok',
    'Касса 30 / 90 / 190',
    'Гибкие выплаты 0/30/30; итог 190',
    `Гибкие ${cashOkResult?.flexibleApproved.join('/')}; накоплено ${cashOkResult?.cumulativePayments.join('/')}`,
    cashOkResult?.flexibleApproved.join('/') === '0/30/30' &&
      cashOkResult?.cumulativePayments.join('/') === '30/90/190',
  );

  const cashGap = await api.loadCase('cash_gap');
  const gap = cashGap.latestRun?.result.gap;
  push(
    'cash_gap',
    'Касса на июнь 55 млн',
    'К 30.06.2027 требуется 60, доступно 55, разрыв 5; отбор остановлен',
    `${gap ? `${formatDate(gap.date)}: требуется ${formatMoney(gap.required)}, доступно ${formatMoney(gap.available)}, разрыв ${formatMoney(gap.gap)}` : '—'}; статус ${cashGap.latestRun?.result.status}; выбрано ${cashGap.latestRun?.result.selected.length}`,
    cashGap.latestRun?.result.status === 'cash_gap' &&
      gap?.required === '60' &&
      gap?.available === '55' &&
      gap?.gap === '5' &&
      cashGap.latestRun?.result.selected.length === 0,
  );

  const missing = await api.loadCase('missing_value');
  let missingError: unknown = null;
  try {
    await api.runPlan(missing.plan.id, missing.plan.revision, ['S1', 'S2', 'S3', 'S4']);
  } catch (caught) {
    missingError = caught;
  }
  const fieldPath =
    missingError && typeof missingError === 'object' && 'errors' in missingError
      ? ((missingError as { errors: Array<{ path: string }> }).errors[0]?.path ?? '—')
      : '—';
  push(
    'missing_value',
    'Пустой прогноз A в S4',
    'HTTP 422 и путь projects.0.gross_benefit.S4; пустое значение не равно нулю',
    `Ошибка: ${(missingError as { status?: number } | null)?.status ?? '—'}; путь ${fieldPath}; запусков ${missing.runs.length}`,
    (missingError as { status?: number } | null)?.status === 422 &&
      fieldPath === 'projects.0.gross_benefit.S4' &&
      missing.runs.length === 0,
  );

  const fact = await api.loadCase('fact');
  const factResponse = await api.addFact(fact.latestRun!.id, {
    indicator: 'service',
    scenario: 'S1',
    territory: 'Северная провинция',
    date: '2028-06-30',
    value: '99',
    source: 'Реестр медицинских наблюдений',
  });
  push(
    'fact',
    'Факт 99 при прогнозе 102',
    'Прогноз 102; факт 99; отклонение −3',
    `Прогноз ${factResponse.fact.forecast}; факт ${factResponse.fact.value}; отклонение ${factResponse.fact.deviation}`,
    factResponse.fact.forecast === '102' &&
      factResponse.fact.value === '99' &&
      factResponse.fact.deviation === '-3',
  );

  return rows;
}

export default function ChecksPage() {
  const { mode, loadCase } = useApp();
  const [rows, setRows] = useState<CheckRow[] | null>(null);
  const [running, setRunning] = useState(false);

  const run = useCallback(async () => {
    setRunning(true);
    try {
      setRows(await runChecks());
    } finally {
      setRunning(false);
    }
  }, []);

  useEffect(() => {
    void run();
  }, [run]);

  const passed = rows?.filter((row) => row.passed).length ?? 0;
  const total = rows?.length ?? CASES.length;

  return (
    <>
      <PageHeader
        title="Проверки ТЗ"
        description="Десять контрольных примеров из задания прогоняются в памяти, без изменения ваших черновиков. Это проверка локального демо-движка; в серверном режиме источником истины остаётся FastAPI."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void run()} disabled={running}>
            <Icon name="refresh" size={16} />
            {running ? 'Выполняем…' : 'Повторить'}
          </Button>
        }
      />
      <InfoNote tone={passed === total ? 'success' : 'warning'} title={`Пройдено ${passed} из ${total}`}>
        Проверки используют те же данные, что и режим локальных примеров. В серверном режиме
        дополнительно нужен прогон через API и Postman-коллекцию команды.
      </InfoNote>
      <Card>
        <CardHead
          title="Контрольные примеры"
          kicker="cases.*"
          actions={<Badge tone={passed === total ? 'success' : 'warning'}>{passed}/{total}</Badge>}
        />
        {running && !rows ? <p className="muted-text">Выполняем проверки…</p> : null}
        {rows ? (
          <div className="table-scroll">
            <table className="data-table checks-table">
              <caption className="visually-hidden">Результаты проверок контрольных примеров</caption>
              <thead>
                <tr>
                  <th scope="col">Пример</th>
                  <th scope="col">Проверка</th>
                  <th scope="col">Ожидание</th>
                  <th scope="col">Фактически</th>
                  <th scope="col">Статус</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className={row.passed ? '' : 'checks-row--failed'}>
                    <th scope="row">
                      <code>{row.id}</code>
                    </th>
                    <td>{row.title}</td>
                    <td>{row.expected}</td>
                    <td>{row.actual}</td>
                    <td>
                      {row.passed ? (
                        <Badge tone="success">
                          <Icon name="check" size={14} /> пройдено
                        </Badge>
                      ) : (
                        <Badge tone="danger">
                          <Icon name="warning" size={14} /> ошибка
                        </Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
      <Card>
        <CardHead title="Запустить пример вручную" kicker="Интерактивная проверка" />
        <p className="muted-text">
          Нажмите на пример, чтобы загрузить его в рабочее место. В режиме сервера локальные
          примеры недоступны: используются только кнопки режима и запросы к API.
        </p>
        <div className="checks-links">
          {CASES.map((entry) => (
            <Button
              key={entry.id}
              variant="secondary"
              size="sm"
              onClick={() => void loadCase(entry.id)}
              disabled={mode !== 'examples' || running}
            >
              {entry.id}
            </Button>
          ))}
        </div>
        <div className="card-footer-actions">
          <Link to="/overview" className="text-link">
            Вернуться к обзору
            <Icon name="chevron" size={14} />
          </Link>
        </div>
      </Card>
    </>
  );
}
