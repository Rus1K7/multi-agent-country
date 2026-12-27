import { useCalculatorPanel, CalculatorExamples as ExamplesDialog } from '../components/Layout';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state/AppContext';
import {
  Badge,
  Button,
  Card,
  CardHead,
  EmptyState,
  Icon,
  InfoNote,
  MoneyBreakdown,
  PageHeader,
  StatusBadge,
} from '../components/ui';
import { DateField, NumberField } from '../components/fields';
import { formatDateTime, pluralRu } from '../lib/dates';
import { formatMoney, formatPct, formatPp, formatSignedMoney, parseDecimal, sumNumbers } from '../lib/money';
import { obligationAmount } from '../lib/engine';

type ScenarioField = 'ratePct' | 'marginPp' | 'reviewDate';

function scenariosSummary(codes: string[]): string {
  if (codes.length === 0) return 'сценарии не выбраны';
  if (codes.length === 4 && ['S1', 'S2', 'S3', 'S4'].every((code) => codes.includes(code))) {
    return 'S1–S4';
  }
  return codes.join(', ');
}

function ScenarioChips({
  selectedScenarios,
  limits,
}: {
  selectedScenarios: string[];
  limits: Record<string, string>;
}) {
  return (
    <div className="scenario-chips" aria-label="Выбранные сценарии">
      <span className="scenario-chips-label">
        {Object.keys(limits).length ? 'Лимиты по сценариям' : 'Выбранные сценарии'}
      </span>
      {selectedScenarios.map((code) => (
        <span key={code} className="scenario-chip">
          <strong>{code}</strong>
          {limits[code] && <span>{formatMoney(limits[code])}</span>}
        </span>
      ))}
    </div>
  );
}

function StatCard({
  label,
  value,
  note,
  breakdown,
  tone,
}: {
  label: string;
  value: string;
  note?: string;
  breakdown?: ReactNode;
  tone?: 'highlight';
}) {
  return (
    <div className={`stat-card ${tone === 'highlight' ? 'stat-card--highlight' : ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {note ? <div className="stat-note">{note}</div> : null}
      {breakdown}
    </div>
  );
}

function ComparisonRow({
  label,
  before,
  after,
  changed,
  muted,
}: {
  label: string;
  before: string;
  after: string;
  changed: boolean;
  muted?: boolean;
}) {
  return (
    <tr className={`${changed ? 'compare-row--changed' : ''} ${muted ? 'compare-row--muted' : ''}`}>
      <th scope="row">
        {label}
        {changed ? <Badge tone="warning">изменено</Badge> : null}
      </th>
      <td>{before}</td>
      <td>{after}</td>
    </tr>
  );
}

function sameValue(left?: string | null, right?: string | null): boolean {
  if (left === undefined || left === null || right === undefined || right === null) return false;
  return Math.abs((parseDecimal(left) || 0) - (parseDecimal(right) || 0)) < 0.005;
}

export default function OverviewPage() {
  const {
    currentPlan,
    latestRun,
    recentRuns,
    runs,
    activeScenario,
    setActiveScenario,
    updatePlan,
    calculate,
    createDraft,
    copyRun,
    isBusy,
    isRunning,
    dirty,
    stale,
    fieldErrorMap,
  } = useApp();
  const { panel, tabs } = useCalculatorPanel('summary', {
    summary: 'Показатели',
    loan: 'Условия займа',
    compare: 'Сравнение',
  });
  const [examplesOpen, setExamplesOpen] = useState(false);

  if (!currentPlan) {
    return (
      <>
        <PageHeader title="Обзор" description="Проверьте бюджет и сравните заявки без отправки ведомствам" />
        <EmptyState
          icon="layers"
          title="С чего начать"
          description="В учебном примере уже есть заявки и сценарии. Для своих данных создайте черновик или откройте «Мои расчёты»."
          actions={
            <>
              <Button onClick={() => void createDraft()} disabled={isBusy}>
                <Icon name="plus" size={16} />
                Создать черновик расчёта
              </Button>
              <Button variant="secondary" onClick={() => setExamplesOpen(true)} disabled={isBusy}>
                <Icon name="layers" size={16} />
                Загрузить пример
              </Button>
            </>
          }
        />
        <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
      </>
    );
  }

  const isCash = currentPlan.kind === 'cash';
  const previousRun = recentRuns.find((entry) => entry.id !== latestRun?.id) ?? null;
  const activeScenarioData = currentPlan.scenarios.find((scenario) => scenario.code === activeScenario);
  const displayScenario =
    latestRun?.result.alpha[activeScenario] !== undefined ? activeScenario : latestRun?.scenarioCodes[0];
  const displayAlpha = displayScenario ? latestRun?.result.alpha[displayScenario] : undefined;
  const latestCommon = latestRun?.result.commonLimit ?? null;
  const previousCommon = previousRun?.result.commonLimit ?? null;
  const limitDelta =
    latestCommon !== null && previousCommon !== null
      ? parseDecimal(latestCommon) - parseDecimal(previousCommon)
      : null;
  const runScenarioCodes = latestRun?.scenarioCodes ?? currentPlan.selectedScenarios;
  const limitingScenarios = runScenarioCodes.filter(
    (code) =>
      latestCommon !== null &&
      latestRun?.result.limits[code] !== undefined &&
      parseDecimal(latestRun.result.limits[code]) === parseDecimal(latestCommon),
  );
  const comparisonScenario = displayScenario ?? currentPlan.selectedScenarios[0];
  const latestComparison = comparisonScenario ? latestRun?.result.alpha[comparisonScenario] : undefined;
  const previousComparison = comparisonScenario ? previousRun?.result.alpha[comparisonScenario] : undefined;
  const previousExists = Boolean(previousRun);
  const hasRun = Boolean(latestRun);
  const limitRows = runScenarioCodes
    .filter((code) => latestRun?.result.limits[code] !== undefined)
    .map((code) => ({
      label: `${code} · лимит на проекты`,
      value: latestRun ? formatMoney(latestRun.result.limits[code]) : '—',
    }));

  function editScenario(field: ScenarioField, value: string): void {
    updatePlan((draft) => {
      const scenario = draft.scenarios.find((entry) => entry.code === activeScenario);
      if (scenario) scenario[field] = value;
    });
  }

  function scenarioError(field: ScenarioField): string | undefined {
    const index = currentPlan?.scenarios.findIndex((entry) => entry.code === activeScenario) ?? -1;
    if (index < 0) return undefined;
    return fieldErrorMap[`scenarios.${index}.${field}`]?.message;
  }

  const headerActions = (
    <>
      <Button variant="secondary" size="sm" onClick={() => void createDraft()} disabled={isBusy}>
        <Icon name="plus" size={16} />
        Создать черновик расчёта
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          const runId = latestRun?.id ?? runs[0]?.id;
          if (runId) void copyRun(runId);
        }}
        disabled={isBusy || !(latestRun || runs[0])}
      >
        <Icon name="copy" size={16} />
        Скопировать расчёт
      </Button>
    </>
  );

  if (isCash) {
    const cash = latestRun?.result.cash;
    return (
      <>
        <PageHeader
          title="Обзор"
          description="Проверьте, хватает ли денег к каждой дате платежа. Доходы, займы и заявки в этом примере не участвуют."
          actions={headerActions}
        />
        <div className="scenario-chips-row">
          <ScenarioChips
            selectedScenarios={currentPlan.selectedScenarios}
            limits={latestRun?.result.limits ?? {}}
          />
        </div>
        {latestRun ? (
          <div className="grid grid--2">
            <Card>
              <CardHead
                title="Кассовый календарь"
                subtitle={`Расчёт № ${latestRun.id} · ${formatDateTime(latestRun.createdAt)}`}
                actions={<StatusBadge status={latestRun.status} />}
              />
              <div className="stat-row">
                <StatCard
                  label="Обязательства по фрагменту"
                  value={formatMoney(sumNumbers(currentPlan.obligations.map(obligationAmount)))}
                  note="без повторного счёта процентов"
                />
                <StatCard
                  label="Доступно к концу года"
                  value={formatMoney(cash?.cumulativeAvailable?.[cash.dates.length - 1] ?? '0')}
                />
                <StatCard
                  label="Выплаты по плану"
                  value={formatMoney(cash?.cumulativePayments?.[cash.dates.length - 1] ?? '0')}
                />
              </div>
              {cash?.status === 'cash_gap' && cash.gap ? (
                <InfoNote tone="danger" title="Кассовый разрыв">
                  {cash.gap.message} Отбор проектов остановлен.
                </InfoNote>
              ) : null}
              <div className="card-footer-actions">
                <Link className="btn btn--primary btn--md" to={`/obligations?run=${latestRun.id}`}>
                  Открыть календарь
                  <Icon name="arrow" size={16} />
                </Link>
                <Link className="btn btn--ghost btn--md" to="/result">
                  Открыть результат
                </Link>
              </div>
            </Card>
            <Card>
              <CardHead title="Почему это отдельный пример" />
              <p className="muted-text">
                На весь год денег может хватить, но к дате платежа нужная сумма ещё не поступит. Здесь можно
                проверить, какую часть выплаты получится перенести на другой разрешённый срок.
              </p>
              <InfoNote tone="info" title="Что проверить">
                Если к 30 июня доступно 55 млн вместо 90 млн, на выплаты не хватает 5 млн. Сравните два
                кассовых примера и посмотрите, как меняется график выплат.
              </InfoNote>
              <Button variant="secondary" onClick={() => setExamplesOpen(true)}>
                <Icon name="layers" size={16} />
                Выбрать пример
              </Button>
            </Card>
          </div>
        ) : (
          <EmptyState
            icon="calendar"
            title="Кассовый пример ещё не рассчитан"
            description="Нажмите «Рассчитать», чтобы проверить выплаты по датам. После расчёта откроется календарь с гибкими выплатами и разрывом, если он есть."
            actions={
              <Button onClick={() => void calculate()} disabled={isBusy}>
                {isRunning ? 'Расчёт…' : 'Рассчитать'}
              </Button>
            }
          />
        )}
        <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Обзор"
        description="Расчёт до согласования. Ведомства не получат эти данные."
        actions={headerActions}
      />
      {tabs}
      <div className="scenario-chips-row">
        <ScenarioChips
          selectedScenarios={currentPlan.selectedScenarios}
          limits={latestRun?.result.limits ?? {}}
        />
        {stale ? <Badge tone="warning">Данные изменились — нужен пересчёт</Badge> : null}
      </div>

      {panel === 'loan' && (
        <Card className="loan-card">
          <CardHead
            title="Условия займа"
            kicker="Сценарий для просмотра"
            subtitle={activeScenarioData ? `${activeScenario}: ${activeScenarioData.label}` : undefined}
            actions={
              activeScenarioData ? (
                <Badge tone={currentPlan.selectedScenarios.includes(activeScenario) ? 'success' : 'neutral'}>
                  {currentPlan.selectedScenarios.includes(activeScenario) ? 'в расчёте' : 'не в расчёте'}
                </Badge>
              ) : undefined
            }
          />
          <div className="scenario-tabs" role="tablist" aria-label="Сценарий для просмотра">
            {currentPlan.scenarios.map((scenario) => (
              <button
                key={scenario.code}
                type="button"
                role="tab"
                aria-selected={scenario.code === activeScenario}
                className={`scenario-tab ${scenario.code === activeScenario ? 'is-active' : ''}`}
                onClick={() => setActiveScenario(scenario.code)}
                disabled={isBusy}
              >
                {scenario.code}
              </button>
            ))}
          </div>
          {activeScenarioData ? (
            <div className="form-grid form-grid--2">
              <NumberField
                label="Ставка ЦБ"
                value={activeScenarioData.ratePct}
                onValueChange={(value) => editScenario('ratePct', value)}
                unit="%"
                hint="Ставка из сценария; применяется к расчёту процентов по займу."
                error={scenarioError('ratePct')}
                disabled={isBusy}
              />
              <NumberField
                label="Надбавка к ставке"
                value={activeScenarioData.marginPp}
                onValueChange={(value) => editScenario('marginPp', value)}
                unit="п.п."
                hint="Надбавка за риск в процентных пунктах."
                error={scenarioError('marginPp')}
                disabled={isBusy}
              />
              <DateField
                label="Дата пересмотра ставки"
                value={activeScenarioData.reviewDate}
                onValueChange={(value) => editScenario('reviewDate', value)}
                hint="Если пересмотр с 1 июля, проценты считаются за два полугодия."
                error={scenarioError('reviewDate')}
                disabled={isBusy}
              />
              <div className="form-readonly">
                <span className="form-readonly-label">Ставка для расчёта</span>
                <strong>
                  {formatPct(
                    parseDecimal(activeScenarioData.ratePct) + parseDecimal(activeScenarioData.marginPp),
                  )}
                </strong>
                <span className="field-hint">
                  {formatPp(activeScenarioData.marginPp)} надбавки к {formatPct(activeScenarioData.ratePct)}
                </span>
              </div>
            </div>
          ) : (
            <InfoNote tone="warning">В плане нет такого сценария.</InfoNote>
          )}
          <div className="loan-actions">
            <Link to="/budget" className="text-link">
              Все параметры бюджета
              <Icon name="chevron" size={16} />
            </Link>
          </div>
          {dirty || stale ? (
            <div className="stale-message" role="status">
              <Icon name="warning" size={16} />
              <span>
                {dirty ? 'В черновике есть несохранённые изменения.' : 'Данные изменились.'}{' '}
                {stale
                  ? 'Старые цифры помечены «Нужен пересчёт».'
                  : 'Нажмите «Рассчитать», чтобы обновить результат.'}
              </span>
            </div>
          ) : null}
        </Card>
      )}
      {panel === 'compare' && (
        <Card className="comparison-card">
          <CardHead
            title="Сравнение расчётов"
            kicker={latestRun ? `Расчёт № ${latestRun.id}` : 'Первый расчёт'}
            actions={
              <Badge tone="info">
                {runScenarioCodes.length === 1
                  ? `Включён только ${runScenarioCodes[0]}`
                  : `Включено ${runScenarioCodes.length} ${pluralRu(runScenarioCodes.length, 'сценарий', 'сценария', 'сценариев')}`}
              </Badge>
            }
          />
          {latestRun ? (
            <>
              <div className="limit-comparison">
                <div>
                  <div className="stat-label">Лимит на проекты</div>
                  <div className="limit-big">{formatMoney(latestCommon)}</div>
                </div>
                <div className="limit-delta-wrap">
                  {limitDelta !== null ? (
                    <Badge tone={limitDelta < 0 ? 'danger' : limitDelta > 0 ? 'success' : 'neutral'}>
                      {formatSignedMoney(limitDelta)}
                    </Badge>
                  ) : (
                    <span className="muted-text">нет предыдущего расчёта</span>
                  )}
                  {latestRun.status !== 'ok' ? <StatusBadge status={latestRun.status} /> : null}
                </div>
              </div>
              <div className="comparison-meta">
                {comparisonScenario ? `Сценарий ${comparisonScenario}` : 'Сценарий не выбран'}
                {previousRun ? ` · сравнение с расчётом № ${previousRun.id}` : ' · первый расчёт'}
                {stale ? <Badge tone="warning">Нужен пересчёт</Badge> : null}
              </div>
              <div className="table-scroll">
                <table className="data-table comparison-table">
                  <caption className="visually-hidden">Сравнение показателей до и после пересчёта</caption>
                  <thead>
                    <tr>
                      <th scope="col">Показатель</th>
                      <th scope="col">Было</th>
                      <th scope="col">Стало</th>
                    </tr>
                  </thead>
                  <tbody>
                    <ComparisonRow
                      label="Ставка ЦБ"
                      before={previousComparison ? formatPct(previousComparison.ratePct) : '—'}
                      after={latestComparison ? formatPct(latestComparison.ratePct) : '—'}
                      changed={Boolean(
                        previousComparison &&
                          latestComparison &&
                          previousComparison.ratePct !== latestComparison.ratePct,
                      )}
                    />
                    <ComparisonRow
                      label="Предел выплат"
                      before={previousComparison ? formatMoney(previousComparison.paymentCap) : '—'}
                      after={latestComparison ? formatMoney(latestComparison.paymentCap) : '—'}
                      changed={Boolean(
                        previousComparison &&
                          latestComparison &&
                          !sameValue(previousComparison.paymentCap, latestComparison.paymentCap),
                      )}
                    />
                    <ComparisonRow
                      label="Проценты по займу"
                      before={previousComparison ? formatMoney(previousComparison.interest) : '—'}
                      after={latestComparison ? formatMoney(latestComparison.interest) : '—'}
                      changed={Boolean(
                        previousComparison &&
                          latestComparison &&
                          !sameValue(previousComparison.interest, latestComparison.interest),
                      )}
                    />
                    <ComparisonRow
                      label="Обязательства"
                      before={previousComparison ? formatMoney(previousComparison.obligations) : '—'}
                      after={latestComparison ? formatMoney(latestComparison.obligations) : '—'}
                      changed={Boolean(
                        previousComparison &&
                          latestComparison &&
                          !sameValue(previousComparison.obligations, latestComparison.obligations),
                      )}
                    />
                    <ComparisonRow
                      label="Резерв"
                      before={previousComparison ? formatMoney(previousComparison.reserve) : '—'}
                      after={latestComparison ? formatMoney(latestComparison.reserve) : '—'}
                      changed={Boolean(
                        previousComparison &&
                          latestComparison &&
                          !sameValue(previousComparison.reserve, latestComparison.reserve),
                      )}
                      muted
                    />
                    <ComparisonRow
                      label="Лимит на проекты"
                      before={previousCommon !== null ? formatMoney(previousCommon) : '—'}
                      after={latestCommon !== null ? formatMoney(latestCommon) : '—'}
                      changed={
                        previousCommon !== null &&
                        latestCommon !== null &&
                        !sameValue(previousCommon, latestCommon)
                      }
                    />
                  </tbody>
                </table>
              </div>
              <div className="comparison-actions">
                <Link to="/result" className="text-link">
                  Открыть результат расчёта
                  <Icon name="chevron" size={16} />
                </Link>
                {previousRun ? (
                  <Link to="/history" className="text-link">
                    Сравнить в истории
                    <Icon name="chevron" size={16} />
                  </Link>
                ) : null}
              </div>
            </>
          ) : (
            <div className="no-result">
              <div className="no-result-icon">
                <Icon name="chart" size={30} />
              </div>
              <h3>Расчёт ещё не выполнялся</h3>
              <p>
                Заполните условия и нажмите «Рассчитать». Сервер проверит обязательства, резерв и доступную
                кассу, а затем выберет допустимый набор проектов.
              </p>
              <Button onClick={() => void calculate()} disabled={isBusy}>
                {isRunning ? 'Расчёт…' : 'Рассчитать'}
              </Button>
            </div>
          )}
        </Card>
      )}
      {panel === 'summary' && (
        <>
          <Card>
            <CardHead
              title="Итоги последнего расчёта"
              kicker={
                latestRun ? `Сценарий ${displayScenario ?? '—'} · расчёт № ${latestRun.id}` : 'Нет расчёта'
              }
              actions={
                <>
                  {latestRun && stale ? <Badge tone="warning">Нужен пересчёт</Badge> : null}
                  {latestRun ? <StatusBadge status={latestRun.status} /> : null}
                </>
              }
            />
            <div className="stat-grid calc-ledger">
              <StatCard
                label="Доходы"
                value={displayAlpha ? formatMoney(displayAlpha.income) : '—'}
                note={displayScenario ? `Сценарий ${displayScenario}` : undefined}
                breakdown={
                  displayAlpha ? (
                    <MoneyBreakdown
                      label="Расшифровка доходов"
                      rows={displayAlpha.incomeLines.map((line) => ({
                        label: line.name,
                        value: formatMoney(line.amount),
                        note: line.note,
                      }))}
                      total={formatMoney(displayAlpha.income)}
                    />
                  ) : null
                }
              />
              <StatCard
                label="Предел выплат"
                value={displayAlpha ? formatMoney(displayAlpha.paymentCap) : '—'}
                note="доходы, фонд, остаток и займы"
                breakdown={
                  displayAlpha ? (
                    <MoneyBreakdown
                      label="Откуда предел"
                      rows={displayAlpha.paymentCapLines.map((line) => ({
                        label: line.label,
                        value: formatMoney(line.amount),
                      }))}
                      total={formatMoney(displayAlpha.paymentCap)}
                    />
                  ) : null
                }
              />
              <StatCard
                label="Обязательства"
                value={displayAlpha ? formatMoney(displayAlpha.obligations) : '—'}
                note="текущие выплаты, долг и проценты"
                breakdown={
                  displayAlpha ? (
                    <MoneyBreakdown
                      label="Что входит"
                      rows={displayAlpha.obligationLines.map((line) => ({
                        label: line.label,
                        value: formatMoney(line.amount),
                      }))}
                      total={formatMoney(displayAlpha.obligations)}
                    />
                  ) : null
                }
              />
              <StatCard
                label="Резерв и помощь"
                value={
                  displayAlpha
                    ? formatMoney(Number(displayAlpha.reserve) + Number(displayAlpha.extraAid))
                    : '—'
                }
                note="чрезвычайный резерв"
                breakdown={
                  displayAlpha ? (
                    <MoneyBreakdown
                      label="Резерв"
                      rows={[
                        { label: 'Чрезвычайный резерв', value: formatMoney(displayAlpha.reserve) },
                        { label: 'Помощь сверх резерва', value: formatMoney(displayAlpha.extraAid) },
                      ]}
                      total={formatMoney(Number(displayAlpha.reserve) + Number(displayAlpha.extraAid))}
                    />
                  ) : null
                }
              />
              <StatCard
                label="Лимит на проекты"
                value={latestCommon !== null ? formatMoney(latestCommon) : '—'}
                note={limitingScenarios.length ? `Минимум в ${limitingScenarios.join(', ')}` : undefined}
                tone="highlight"
                breakdown={
                  latestRun ? (
                    <MoneyBreakdown
                      label="По сценариям"
                      rows={limitRows}
                      total={formatMoney(latestCommon)}
                      totalLabel="Минимум"
                    />
                  ) : null
                }
              />
            </div>
            {!hasRun ? (
              <p className="muted-text">
                Нажмите «Рассчитать», чтобы увидеть доходы, расходы и лимит на проекты.
              </p>
            ) : null}
          </Card>
          <div className="calc-next">
            <Link className="btn btn--secondary btn--sm" to="/budget">
              Выбрать сценарии <Icon name="arrow" size={16} />
            </Link>
            {latestRun && (
              <Link className="text-link" to="/result">
                Открыть решение по заявкам <Icon name="chevron" size={16} />
              </Link>
            )}
          </div>
        </>
      )}
      <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
    </>
  );
}
