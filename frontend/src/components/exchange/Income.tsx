import { useEffect, useRef, useState } from 'react';
import {
  exchangeApi,
  type ImportReport,
  type IncomeData,
  type IncomeScenario,
  type PlanView,
} from '../../api/exchangeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { share } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { Badge, Button, Card, CardHead, InfoNote } from '../ui';

const PERIODS = ['до 31.03', '01.04–30.06', '01.07–31.12'];

/** Доходы плана: загрузка книги, проверка до записи и просмотр действующих данных. */
export function Income({
  planId,
  disabled,
  onPublished,
  onError,
}: {
  planId?: number;
  disabled: boolean;
  onPublished: () => void;
  onError: (reason: unknown) => void;
}) {
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [repeated, setRepeated] = useState(false);
  const [busy, setBusy] = useState<'upload' | 'publish' | null>(null);
  const [reload, setReload] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  const publishKey = useActionKey();
  const failure = useFormError(onError);

  useEffect(() => {
    setReport(null);
  }, [planId]);

  useEffect(() => {
    if (planId === undefined) return;
    let active = true;
    exchangeApi
      .getPlan(planId)
      .then((next) => {
        if (active) setPlan(next);
      })
      .catch((reason: unknown) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [planId, reload, onError]);

  if (planId === undefined || !plan || plan.id !== planId) return <p role="status">Загружаем доходы…</p>;
  const income = plan.inputs?.income;

  async function upload(file: File | undefined): Promise<void> {
    if (!file || !plan) return;
    setBusy('upload');
    failure.clear();
    setReport(null);
    try {
      const batch = await exchangeApi.uploadIncome(plan.id, file, crypto.randomUUID());
      setRepeated(batch.repeated);
      publishKey.reset();
      setReport(await exchangeApi.getImport(batch.id));
    } catch (reason) {
      failure.report(reason);
    } finally {
      setBusy(null);
      // Иначе повторный выбор того же файла не вызовет событие.
      if (picker.current) picker.current.value = '';
    }
  }

  async function publish(): Promise<void> {
    if (!report) return;
    setBusy('publish');
    failure.clear();
    try {
      await exchangeApi.publishImport(report.id, report.plan_revision, publishKey.current());
      setReport(await exchangeApi.getImport(report.id));
      setReload((value) => value + 1);
      onPublished();
    } catch (reason) {
      failure.report(reason);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHead
        title="Доходы плана"
        subtitle={income?'Лимиты проектов рассчитаны по загруженной книге':'Для лимитов пока используются доходы из учебного примера'}
        actions={
          <>
            <input
              ref={picker}
              id="income-file"
              type="file"
              accept=".xlsx"
              className="visually-hidden"
              tabIndex={-1}
              aria-label="Книга доходов в формате xlsx"
              onChange={(event) => void upload(event.target.files?.[0])}
            />
            <Button variant="secondary" onClick={() => picker.current?.click()} disabled={disabled || busy !== null}>
              {busy === 'upload' ? 'Проверяем…' : 'Загрузить книгу'}
            </Button>
          </>
        }
      />
      {failure.error ? <p className="field-error" role="alert">{failure.error}</p> : null}
      {report ? (
        <Report
          report={report}
          repeated={repeated}
          disabled={disabled || busy !== null}
          publishing={busy === 'publish'}
          onPublish={() => void publish()}
          onClose={() => setReport(null)}
        />
      ) : null}
      {income ? <CurrentIncome income={income} /> : null}
    </Card>
  );
}

function Report({
  report,
  repeated,
  disabled,
  publishing,
  onPublish,
  onClose,
}: {
  report: ImportReport;
  repeated: boolean;
  disabled: boolean;
  publishing: boolean;
  onPublish: () => void;
  onClose: () => void;
}) {
  const { errors, warnings, changes } = report;
  return (
    <section className="exchange-import" aria-label="Проверка книги" aria-live="polite">
      <div className="exchange-run-head">
        <h3>{report.file_name}</h3>
        {errors.length ? (
          <Badge tone="danger">Ошибок: {errors.length}</Badge>
        ) : (
          <Badge tone={report.in_use ? 'success' : 'info'}>
            {report.in_use ? 'Действует в плане' : `Проверено строк: ${report.rows}`}
          </Badge>
        )}
      </div>
      {repeated ? <p>Эта партия уже загружалась. Вторая копия не создана.</p> : null}
      {errors.length ? (
        <>
          <p>Книгу нельзя опубликовать, данные плана не изменились. Исправьте ошибки и загрузите её снова.</p>
          <div className="table-scroll">
            <table className="income-errors data-table">
              <thead>
                <tr>
                  <th scope="col">Где</th>
                  <th scope="col">Код</th>
                  <th scope="col">Период</th>
                  <th scope="col">Что исправить</th>
                </tr>
              </thead>
              <tbody>
                {errors.map((error, index) => (
                  <tr key={index}>
                    <td>{error.sheet}{error.row ? `, строка ${error.row}` : ''}{error.cell ? ` (${error.cell})` : ''}</td>
                    <td>{error.code ?? '—'}</td>
                    <td>{error.period ?? '—'}</td>
                    <td>
                      {error.rule && <strong>{error.owner} · {error.rule}</strong>}
                      <div>{error.message}</div>
                      {error.action && <div>{error.action}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
      {warnings.length ? (
        <InfoNote tone="warning" title="Числа отличаются от контрольных в ТЗ">
          <ul className="exchange-decisions">
            {warnings.map((warning) => <li key={warning}>{warning}</li>)}
          </ul>
        </InfoNote>
      ) : null}
      {report.scenarios && !report.in_use ? (
        <>
          <h3>После публикации</h3>
          <Scenarios scenarios={report.scenarios} />
        </>
      ) : null}
      {changes && !changes.first && !report.in_use ? (
        <>
          <h3>Что изменится</h3>
          {changes.rows.length || changes.limits.length ? (
            <ul className="exchange-decisions">
              {changes.rows.map((row) => (
                <li key={row.code}>{row.code}, {row.name}: {formatNumber(row.before)} → {formatNumber(row.after)} млн</li>
              ))}
              {changes.limits.map((row) => (
                <li key={row.scenario}>Лимит проектов в {row.scenario}: {formatNumber(row.before)} → {formatNumber(row.after)} млн</li>
              ))}
            </ul>
          ) : (
            <p>Годовые суммы и лимиты прежние, отличаются график или параметры.</p>
          )}
        </>
      ) : null}
      <div className="card-footer-actions">
        {!errors.length && !report.in_use ? (
          <Button onClick={onPublish} disabled={disabled}>
            {publishing ? 'Публикуем…' : 'Опубликовать новой версией плана'}
          </Button>
        ) : null}
        <Button variant="ghost" onClick={onClose} disabled={publishing}>Закрыть</Button>
        {!errors.length && !report.in_use ? (
          <span className="muted-text">Начатое согласование по прежней версии остановится.</span>
        ) : null}
      </div>
    </section>
  );
}

function Scenarios({ scenarios }: { scenarios: Record<string, IncomeScenario> }) {
  return (
    <div className="table-scroll">
      <table className="income-sums data-table">
        <caption className="visually-hidden">От доходов к лимиту проектов, млн</caption>
        <thead>
          <tr>
            <th scope="col">Сценарий</th>
            <th scope="col">Доходы, млн</th>
            <th scope="col">Предел выплат, млн</th>
            <th scope="col">Обязательства, млн</th>
            <th scope="col">Резерв, млн</th>
            <th scope="col">Лимит проектов, млн</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(scenarios).map(([code, row]) => (
            <tr key={code}>
              <th scope="row">
                {code}
                <div className="muted-text">ставка ЦБ {formatNumber(Number(row.rate) * 100)} %</div>
              </th>
              <td>{formatNumber(row.income)}</td>
              <td>{formatNumber(row.payment_cap)}</td>
              <td>{formatNumber(row.obligations)}</td>
              <td>{formatNumber(row.reserve)}</td>
              <td><strong>{formatNumber(row.limit)}</strong></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CurrentIncome({ income }: { income: IncomeData }) {
  const [registry, setRegistry] = useState(false);
  const total = income.scenarios.S0.income;
  return (
    <div className="exchange-income">
      <h3>Сейчас в плане</h3>
      <Scenarios scenarios={income.scenarios} />
      <nav className="ng-subnav" aria-label="Разбивка доходов">
        <button type="button" aria-current={!registry ? 'page' : undefined} onClick={() => setRegistry(false)}>
          Статьи дохода в S0
        </button>
        <button type="button" aria-current={registry ? 'page' : undefined} onClick={() => setRegistry(true)}>
          Реестр и график поступлений · {income.rows.length}
        </button>
      </nav>
      <section className="report-group" hidden={registry}>
        <div className="table-scroll">
          <table className="income-sums data-table">
            <thead>
              <tr>
                <th scope="col">Статья</th>
                <th scope="col">Сумма, млн</th>
                <th scope="col">Доля от доходов {formatNumber(total)} млн</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(income.articles).map(([name, amount]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{formatNumber(amount)}</td>
                  <td>{share(amount, total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="report-group" hidden={!registry}>
        <div className="table-scroll exchange-table">
          <table className="income-sums data-table">
            <thead>
              <tr>
                <th scope="col">Строка</th>
                <th scope="col">База</th>
                <th scope="col">Ставка</th>
                <th scope="col">Оплачено</th>
                <th scope="col">За год, млн</th>
                {PERIODS.map((period) => <th scope="col" key={period}>{period}, млн</th>)}
              </tr>
            </thead>
            <tbody>
              {income.rows.map((row) => (
                <tr key={row.code}>
                  <th scope="row">
                    {row.name}
                    <div className="muted-text">{row.code} · {row.article} · {row.source}</div>
                  </th>
                  <td>{formatNumber(row.base)} {row.base_unit}</td>
                  <td>{row.rate_unit === 'доля' ? `${formatNumber(Number(row.rate) * 100)} %` : `${formatNumber(row.rate)} ${row.rate_unit}`}</td>
                  <td>{formatNumber(Number(row.paid) * 100)} %</td>
                  <td><strong>{formatNumber(row.amount)}</strong></td>
                  {row.calendar.map((flow, index) => <td key={PERIODS[index]}>{formatNumber(flow)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
