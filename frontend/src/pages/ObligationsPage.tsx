import { useCalculatorPanel, CalculatorExamples as ExamplesDialog } from '../components/Layout';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../state/AppContext';
import {
  Badge,
  Button,
  Card,
  CardHead,
  EmptyState,
  Icon,
  InfoNote,
  PageHeader,
  StatusBadge,
} from '../components/ui';
import { CashChart } from '../components/charts';
import { NumberField, TextField } from '../components/fields';
import { ObligationDialog } from '../components/ObligationDialog';
import { RuleDialog } from '../components/RuleDialog';
import { formatDate, formatDateTime, pluralRu } from '../lib/dates';
import { formatMoney, parseDecimal, toMoneyString } from '../lib/money';
import { availableHours, obligationAmount } from '../lib/engine';
import type { Obligation, Run } from '../types';

const PAYMENT_KIND_LABEL: Record<Obligation['paymentKind'], string> = {
  fixed: 'Фиксированный',
  flexible: 'Гибкий',
  interest: 'Проценты',
};

const CATEGORY_LABEL: Record<Obligation['category'], string> = {
  current: 'Текущие',
  debt: 'Долг',
};

function datesSummary(obligation: Obligation): string {
  if (obligation.paymentKind === 'flexible') {
    if (obligation.allowedDates.length === 0) return 'разрешённых дат нет';
    return obligation.allowedDates
      .map((date) => `${formatDate(date)} — ${formatMoney(obligation.requested[date] ?? '0')}`)
      .join('; ');
  }
  if (obligation.schedule.length === 0) return 'сроки не заданы';
  return obligation.schedule
    .map((cell) => `${formatDate(cell.date)}${cell.amount ? ` — ${formatMoney(cell.amount)}` : ''}`)
    .join('; ');
}

export default function ObligationsPage() {
  const {
    currentPlan,
    latestRun,
    activeScenario,
    api,
    updatePlan,
    calculate,
    createDraft,
    loadExample,
    isBusy,
    isRunning,
    dirty,
    stale,
    fieldErrorMap,
  } = useApp();
  const [searchParams] = useSearchParams();
  const runParam = searchParams.get('run');
  const { panel, tabs } = useCalculatorPanel(
    searchParams.has('focus') || runParam || currentPlan?.kind === 'cash' ? 'calendar' : 'register',
    { register: 'Выплаты', calendar: 'Календарь', resource: 'Мощность' },
  );
  const focusDate = searchParams.get('focus');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [ruleId, setRuleId] = useState<string | null>(null);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [historicalRun, setHistoricalRun] = useState<Run | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const focusRef = useRef<HTMLTableRowElement | null>(null);

  const displayRun = runParam
    ? (historicalRun ?? (latestRun?.id === runParam ? latestRun : null))
    : latestRun;

  useEffect(() => {
    if (!runParam) {
      setHistoricalRun(null);
      setHistoryError(null);
      return;
    }
    if (latestRun?.id === runParam) {
      setHistoricalRun(null);
      setHistoryError(null);
      return;
    }
    let active = true;
    setLoadingHistory(true);
    setHistoryError(null);
    api
      .getRun(runParam)
      .then((run) => {
        if (active) setHistoricalRun(run);
      })
      .catch((caught: unknown) => {
        if (active) {
          setHistoryError(caught instanceof Error ? caught.message : 'Расчёт не найден.');
        }
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [runParam, latestRun?.id, api]);

  const displayCash = displayRun?.result.cash;

  useEffect(() => {
    if (!focusDate) return;
    focusRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focusDate, displayCash]);

  const summary = useMemo(() => {
    if (!currentPlan) {
      return { current: 0, debt: 0, interestRows: 0, total: 0, count: 0 };
    }
    const current = currentPlan.obligations
      .filter((obligation) => obligation.category === 'current' && obligation.paymentKind !== 'interest')
      .reduce((total, obligation) => total + obligationAmount(obligation), 0);
    const debt = currentPlan.obligations
      .filter((obligation) => obligation.category === 'debt')
      .reduce((total, obligation) => total + obligationAmount(obligation), 0);
    const interestRows = currentPlan.obligations
      .filter((obligation) => obligation.paymentKind === 'interest')
      .reduce((total, obligation) => total + obligationAmount(obligation), 0);
    return {
      current,
      debt,
      interestRows,
      total: current + debt,
      count: currentPlan.obligations.length,
    };
  }, [currentPlan]);

  if (!currentPlan) {
    return (
      <>
        <PageHeader
          title="Обязательства"
          description="Реестр выплат, сроки платежей, кассовый календарь и доступные мощности."
        />
        <EmptyState
          icon="calendar"
          title="Нет черновика расчёта"
          description="Создайте черновик или откройте учебный пример, чтобы проверить обязательства по датам и ресурсам."
          actions={
            <>
              <Button onClick={() => void createDraft()} disabled={isBusy}>
                Создать черновик расчёта
              </Button>
              <Button variant="secondary" onClick={() => setExamplesOpen(true)} disabled={isBusy}>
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
  const latestAlpha = displayRun?.result.alpha[activeScenario];
  const isHistoricalView = Boolean(runParam && latestRun?.id !== runParam);
  const staleForView = Boolean(stale && !runParam);
  const resource = currentPlan.resource;
  const resourceAvailable = availableHours(currentPlan);

  function updateResource(
    field: keyof typeof resource,
    value: string,
  ): void {
    updatePlan((draft) => {
      draft.resource[field] = value;
    });
  }

  function updateCashAvailable(index: number, value: string): void {
    updatePlan((draft) => {
      if (draft.cash) {
        draft.cash.cumulativeAvailable[index] = value;
      }
    });
  }

  function cashRowBalance(index: number): string {
    if (!displayCash) return '0';
    return toMoneyString(
      (parseDecimal(displayCash.cumulativeAvailable[index]) || 0) -
        (parseDecimal(displayCash.cumulativePayments[index]) || 0),
    );
  }

  return (
    <>
      <PageHeader
        title="Обязательства"
        description={
          isCash
            ? 'Сверьте поступления и выплаты по датам в платёжном календаре'
            : 'Проверьте обязательные выплаты и доступные часы работы. На проекты пойдёт только остаток.'
        }
      />{' '}
      {tabs}
      {dirty || staleForView ? (
        <InfoNote tone="warning" title="Данные изменились — нужен пересчёт">
          Календарь и суммы ниже относятся к последнему сохранённому расчёту. После правок нажмите
          «Рассчитать».
        </InfoNote>
      ) : null}
      {isHistoricalView && !loadingHistory && !historyError ? (
        <InfoNote tone="info" title={`Просмотр расчёта № ${displayRun?.id ?? runParam}`}>
          Это сохранённый расчёт. Форма ниже относится к текущему плану; для изменения условий нужна копия
          расчёта.
        </InfoNote>
      ) : null}
      {loadingHistory ? <p className="muted-text">Загружаем расчёт № {runParam}…</p> : null}
      {historyError ? <InfoNote tone="danger">{historyError}</InfoNote> : null}
      {panel === 'register' && (
        <>
          <div className="stat-grid stat-grid--4 calc-totals">
            <div className="stat-card">
              <div className="stat-label">Текущие выплаты</div>
              <div className="stat-value">{formatMoney(summary.current)}</div>
              <div className="stat-note">объём × тариф + фиксированная часть</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Погашение долга</div>
              <div className="stat-value">{formatMoney(summary.debt)}</div>
              <div className="stat-note">без процентов по займу</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Проценты по займу</div>
              <div className="stat-value">
                {latestAlpha
                  ? formatMoney(latestAlpha.interest)
                  : isCash
                    ? formatMoney(summary.interestRows)
                    : '—'}
              </div>
              <div className="stat-note">по ставке ЦБ и дате пересмотра</div>
            </div>
            <div className="stat-card stat-card--highlight">
              <div className="stat-label">Всего обязательств</div>
              <div className="stat-value">
                {latestAlpha
                  ? formatMoney(latestAlpha.obligations)
                  : isCash
                    ? formatMoney(summary.total + summary.interestRows)
                    : '—'}
              </div>
              <div className="stat-note">
                {displayRun ? `расчёт № ${displayRun.id}` : 'первый расчёт ещё не выполнен'}
              </div>
            </div>
          </div>

          <Card>
            <CardHead
              title="Реестр обязательств"
              kicker={`${summary.count} ${pluralRu(summary.count, 'строка', 'строки', 'строк')} · ${isCash ? 'кассовый пример' : 'бюджетный пример'}`}
            />
            <div className="table-scroll">
              <table className="data-table obligations-table">
                <caption className="visually-hidden">Реестр обязательств</caption>
                <thead>
                  <tr>
                    <th scope="col">Получатель и основание</th>
                    <th scope="col">Ведомство / территория</th>
                    <th scope="col">Объём × тариф</th>
                    <th scope="col">Фиксированная</th>
                    <th scope="col">Итого</th>
                    <th scope="col">Порядок и сроки</th>
                    <th scope="col">
                      <span className="visually-hidden">Действия</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {currentPlan.obligations.map((obligation, index) => (
                    <tr key={obligation.id}>
                      <th scope="row">
                        <div className="obligation-recipient">{obligation.recipient}</div>
                        <div className="obligation-basis">{obligation.basis}</div>
                        <div className="obligation-tags">
                          <Badge tone={obligation.category === 'debt' ? 'gold' : 'neutral'}>
                            {CATEGORY_LABEL[obligation.category]}
                          </Badge>
                        </div>
                      </th>
                      <td>
                        <div>{obligation.id==='obl-contracts'&&obligation.agency==='Минстрой'
                          ? <Link to="/state?tab=structure&org=BUILD">{obligation.agency}</Link>
                          : obligation.agency}</div>
                        <div className="muted-text">{obligation.territory}</div>
                      </td>
                      <td className="numeric-cell">
                        {formatMoney(obligation.volume, false)} × {formatMoney(obligation.tariff)}
                      </td>
                      <td className="numeric-cell">{formatMoney(obligation.fixed)}</td>
                      <td className="numeric-cell">
                        <strong>{formatMoney(obligationAmount(obligation))}</strong>
                      </td>
                      <td>
                        <div className="obligation-kind">{PAYMENT_KIND_LABEL[obligation.paymentKind]}</div>
                        <div className="obligation-dates">{datesSummary(obligation)}</div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="view-button"
                          onClick={() => setEditingIndex(index)}
                          disabled={isBusy}
                          aria-label={`Редактировать обязательство ${obligation.recipient}`}
                        >
                          Изменить
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={4}>
                      Итого по реестру без процентов
                    </th>
                    <td className="numeric-cell">
                      <strong>{formatMoney(summary.total)}</strong>
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>
        </>
      )}
      {panel === 'calendar' &&
        (isCash ? (
          <Card>
            <CardHead
              title="Платёжный календарь"
              kicker={displayRun ? `Расчёт № ${displayRun.id}` : 'Нет расчёта'}
              actions={displayRun ? <StatusBadge status={displayRun.status} /> : undefined}
              subtitle="Две линии — доступные деньги и платежи с начала года. Первая нехватка выделена датой и суммой."
            />
            {displayCash ? (
              <>
                {displayCash.gap ? (
                  <InfoNote tone="danger" title="Кассовый разрыв">
                    <div className="gap-message">
                      <span>{displayCash.gap.message}</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setRuleId(displayCash.gap?.ruleId ?? 'alpha_cash')}
                      >
                        Основание
                      </Button>
                    </div>
                  </InfoNote>
                ) : (
                  <InfoNote tone="success" title="Кассовый план выполним">
                    На каждую дату доступно не меньше обязательных выплат. Гибкие выплаты размещены в
                    разрешённые сроки.
                  </InfoNote>
                )}
                <CashChart cash={displayCash} focusDate={displayCash.gap?.date ?? focusDate ?? undefined} />
                <div className="table-scroll">
                  <table className="data-table cash-table">
                    <caption className="visually-hidden">Платежи по датам кассового плана</caption>
                    <thead>
                      <tr>
                        <th scope="col">Дата</th>
                        <th scope="col">Доступно</th>
                        <th scope="col">Фиксированные</th>
                        <th scope="col">Гибкие</th>
                        <th scope="col">Проценты</th>
                        <th scope="col">Итого за дату</th>
                        <th scope="col">Накоплено</th>
                        <th scope="col">Остаток</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayCash.dates.map((date, index) => {
                        const isFocus = date === (focusDate ?? displayCash.gap?.date);
                        const balance = parseDecimal(cashRowBalance(index)) || 0;
                        return (
                          <tr
                            key={date}
                            ref={isFocus ? focusRef : undefined}
                            className={`${isFocus ? 'cash-row--focus' : ''} ${
                              balance < -0.005 ? 'cash-row--danger' : ''
                            }`}
                          >
                            <th scope="row">{formatDate(date)}</th>
                            <td className="numeric-cell">
                              {formatMoney(displayCash.cumulativeAvailable[index])}
                            </td>
                            <td className="numeric-cell">{formatMoney(displayCash.fixedByDate[index])}</td>
                            <td className="numeric-cell">{formatMoney(displayCash.flexibleByDate[index])}</td>
                            <td className="numeric-cell">{formatMoney(displayCash.interestByDate[index])}</td>
                            <td className="numeric-cell">{formatMoney(displayCash.totalByDate[index])}</td>
                            <td className="numeric-cell">
                              {formatMoney(displayCash.cumulativePayments[index])}
                            </td>
                            <td className={`numeric-cell ${balance < -0.005 ? 'text-danger' : ''}`}>
                              {formatMoney(cashRowBalance(index))}
                              {balance < -0.005 ? <Badge tone="danger">дефицит</Badge> : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="calendar-details">
                  <div>
                    <h3>Гибкая строка</h3>
                    <div className="data-table-like">
                      <div className="data-row data-row--head">
                        <span>Дата</span>
                        <span>Заявка</span>
                        <span>Утверждено</span>
                      </div>
                      {displayCash.dates.map((date, index) => (
                        <div className="data-row" key={date}>
                          <span>{formatDate(date)}</span>
                          <span>{formatMoney(displayCash.flexibleRequested[index])}</span>
                          <span>{formatMoney(displayCash.flexibleApproved[index])}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h3>Кассовый план по датам</h3>
                    <div className="form-grid form-grid--3">
                      {currentPlan.cash?.cumulativeAvailable.map((value, index) => (
                        <NumberField
                          key={currentPlan.cash?.dates[index] ?? index}
                          label={`Доступно к ${formatDate(currentPlan.cash?.dates[index] ?? '')}`}
                          value={value}
                          onValueChange={(next) => updateCashAvailable(index, next)}
                          unit="млн"
                          error={fieldErrorMap[`cash.cumulative_available.${index}`]?.message}
                          disabled={isBusy}
                        />
                      ))}
                    </div>
                    <p className="field-hint">
                      Это накопленная доступная сумма с начала года. Даты и суммы гибкой строки задаются в
                      реестре обязательств.
                    </p>
                  </div>
                </div>
                {isHistoricalView ? (
                  <p className="muted-text">
                    Показан сохранённый расчёт № {displayRun?.id}.{' '}
                    {displayRun?.createdAt ? `от ${formatDateTime(displayRun.createdAt)}` : ''}
                  </p>
                ) : null}
              </>
            ) : (
              <div className="no-result no-result--compact">
                <h3>Календарь появится после расчёта</h3>
                <p>
                  Задайте доступные суммы по датам и нажмите «Рассчитать». Сервер проверит накопленные
                  обязательства и распределит гибкую выплату.
                </p>
                <Button onClick={() => void calculate()} disabled={isBusy}>
                  {isRunning ? 'Расчёт…' : 'Рассчитать'}
                </Button>
              </div>
            )}
          </Card>
        ) : (
          <Card>
            <CardHead title="Платёжный календарь" kicker="Учебный пример" />
            <InfoNote tone="info" title="В бюджете касса по датам не задана">
              Бюджетный пример проверяет годовой предел и обязательства. Отдельный кассовый пример показывает
              накопленную кассу по датам, гибкую строку и разрыв.
            </InfoNote>
            <div className="card-footer-actions">
              <Button variant="secondary" onClick={() => void loadExample('cash')} disabled={isBusy}>
                <Icon name="layers" size={16} />
                Открыть кассовый пример
              </Button>
            </div>
          </Card>
        ))}
      {panel === 'resource' && (
        <Card>
          <CardHead
            title="Доступная мощность"
            subtitle="Из общего времени вычитаются обязательства, часы помощи при ЧС и оставшийся резерв."
          />
          <div className="resource-grid">
            <div className="form-grid form-grid--2">
              <TextField
                label="Ресурс"
                value={resource.name}
                onValueChange={(value) => updateResource('name', value)}
                disabled={isBusy}
              />
              <TextField
                label="Единица измерения"
                value={resource.unit}
                onValueChange={(value) => updateResource('unit', value)}
                disabled={isBusy}
              />
              <TextField
                label="Территория"
                value={resource.territory}
                onValueChange={(value) => updateResource('territory', value)}
                disabled={isBusy}
              />
              <TextField
                label="Период"
                value={resource.period}
                onValueChange={(value) => updateResource('period', value)}
                disabled={isBusy}
              />
              <NumberField
                label="Общая мощность"
                value={resource.total}
                onValueChange={(value) => updateResource('total', value)}
                unit={resource.unit}
                error={fieldErrorMap['resource.total']?.message}
                disabled={isBusy}
              />
              <NumberField
                label="Занято обязательствами"
                value={resource.committed}
                onValueChange={(value) => updateResource('committed', value)}
                unit={resource.unit}
                error={fieldErrorMap['resource.committed']?.message}
                disabled={isBusy}
              />
              <NumberField
                label="Потрачено на помощь"
                value={resource.emergencyUsed ?? '0'}
                onValueChange={(value) => updateResource('emergencyUsed', value)}
                unit={resource.unit}
                inputMode="numeric"
                error={fieldErrorMap['resource.emergencyUsed']?.message}
                disabled={isBusy}
              />
              <NumberField
                label="Остаток резерва на помощь"
                value={resource.emergencyReserved}
                onValueChange={(value) => updateResource('emergencyReserved', value)}
                unit={resource.unit}
                error={fieldErrorMap['resource.emergencyReserved']?.message}
                disabled={isBusy}
              />
              <div className={`available-box ${resourceAvailable < 0 ? 'available-box--danger' : ''}`}>
                <span>Доступный остаток</span>
                <strong>
                  {resourceAvailable} {resource.unit}
                </strong>
                <small>
                  {resourceAvailable < 0
                    ? 'Отрицательный остаток: сначала нужно снять занятость или увеличить мощность.'
                    : 'Именно столько часов остаётся на новые заявки.'}
                </small>
              </div>
            </div>
          </div>
          <div className="card-footer-actions">
            <Link to="/applications" className="text-link">
              Посмотреть заявки и общую услугу
              <Icon name="chevron" size={16} />
            </Link>
            {fieldErrorMap['resource.total'] ? (
              <span className="field-error">{fieldErrorMap['resource.total'].message}</span>
            ) : null}
          </div>
        </Card>
      )}
      <ObligationDialog
        key={editingIndex ?? 'none'}
        index={editingIndex}
        onClose={() => setEditingIndex(null)}
      />
      <RuleDialog ruleId={ruleId} onClose={() => setRuleId(null)} />
      <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
    </>
  );
}
