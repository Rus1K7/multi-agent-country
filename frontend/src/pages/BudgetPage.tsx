import { useCalculatorPanel, CalculatorExamples as ExamplesDialog } from '../components/Layout';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { useApp } from '../state/AppContext';
import { Badge, Button, Card, CardHead, EmptyState, Icon, InfoNote, PageHeader } from '../components/ui';
import { DateField, NumberField } from '../components/fields';
import { formatMoney, formatNumber, parseDecimal, sumNumbers } from '../lib/money';
import type { IncomeItem } from '../types';

function scenariosSummary(codes: string[]): string {
  if (codes.length === 0) return 'сценарии не выбраны';
  if (codes.length === 4 && ['S1', 'S2', 'S3', 'S4'].every((code) => codes.includes(code))) {
    return 'S1–S4';
  }
  return codes.join(', ');
}

function taxPreview(item: IncomeItem): number {
  if (item.kind !== 'profit_tax') return parseDecimal(item.amount) || 0;
  const base = parseDecimal(item.base) || 0;
  const rate = parseDecimal(item.ratePct) || 0;
  const collection = parseDecimal(item.collectionPct) || 0;
  return (base * rate * collection) / 10000;
}

export default function BudgetPage() {
  const {
    currentPlan,
    latestRun,
    activeScenario,
    setActiveScenario,
    updatePlan,
    createDraft,
    loadExample,
    isBusy,
    dirty,
    stale,
    fieldErrorMap,
    showToast,
  } = useApp();
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [params] = useSearchParams();
  const scenario = params.get('scenario');
  const errorIndex = currentPlan?.scenarios.findIndex((s) => s.code === scenario);
  const hasIncomeError = Object.keys(fieldErrorMap).some((path) =>
    path.startsWith('scenarios.' + errorIndex + '.incomes.'),
  );
  const { panel, open, tabs } = useCalculatorPanel(
    scenario ? (hasIncomeError ? 'income' : 'loans') : 'scenarios',
    { scenarios: 'Сценарии', income: 'Доходы', loans: 'Долг и фонды' },
  );
  useEffect(() => {
    if (scenario && currentPlan?.scenarios.some((s) => s.code === scenario)) setActiveScenario(scenario);
  }, [scenario, currentPlan?.id]);

  if (!currentPlan) {
    return (
      <>
        <PageHeader
          title="Бюджет"
          description="Доходы, долг, фонды и сценарии. Условия одного сценария редактируются отдельно, а для расчёта можно выбрать несколько."
        />
        <EmptyState
          icon="wallet"
          title="Нет черновика расчёта"
          description="Создайте черновик бюджета или откройте учебный пример. В примере уже заполнены девять статей доходов, заём, резерв и четыре сценария."
          actions={
            <>
              <Button onClick={() => void createDraft()} disabled={isBusy}>
                <Icon name="plus" size={17} />
                Создать черновик расчёта
              </Button>
              <Button variant="secondary" onClick={() => setExamplesOpen(true)} disabled={isBusy}>
                <Icon name="layers" size={17} />
                Загрузить пример
              </Button>
            </>
          }
        />
        <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
      </>
    );
  }

  if (currentPlan.kind === 'cash') {
    const latestRunId = latestRun?.id;
    return (
      <>
        <PageHeader
          title="Бюджет"
          description="Кассовый пример показывает отдельный фрагмент обязательств. Параметры доходов, займа и фондов в нём не заданы."
          actions={
            <Button variant="secondary" size="sm" onClick={() => setExamplesOpen(true)} disabled={isBusy}>
              <Icon name="layers" size={16} />
              Загрузить пример
            </Button>
          }
        />
        <Card>
          <CardHead title="Кассовый пример" kicker="Обязательства и календарь" />
          <InfoNote tone="info" title="Где смотреть расчёт">
            В этом примере доступны обязательства, платёжный календарь и кассовый результат. Для бюджета с
            доходами, займом и заявками откройте годовой пример.
          </InfoNote>
          <div className="card-footer-actions">
            <Link
              to={latestRunId ? `/obligations?run=${latestRunId}` : '/obligations'}
              className="btn btn--primary btn--md"
            >
              Открыть обязательства
              <Icon name="arrow" size={16} />
            </Link>
            <Button variant="secondary" onClick={() => void loadExample('budget')} disabled={isBusy}>
              Открыть годовой бюджет
            </Button>
          </div>
        </Card>
        <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
      </>
    );
  }

  const activeIndex = currentPlan.scenarios.findIndex((scenario) => scenario.code === activeScenario);
  const active = activeIndex >= 0 ? currentPlan.scenarios[activeIndex] : undefined;
  const selectedCount = currentPlan.selectedScenarios.length;
  const activeSelected = currentPlan.selectedScenarios.includes(activeScenario);
  const latestAlpha = latestRun?.result.alpha[activeScenario];
  const latestLimit = latestRun?.result.limits[activeScenario];
  const debtIndex = currentPlan.obligations.findIndex((entry) => entry.category === 'debt');
  const debtRow = debtIndex >= 0 ? currentPlan.obligations[debtIndex] : undefined;
  const debtAmount = debtRow
    ? (parseDecimal(debtRow.volume) || 0) * (parseDecimal(debtRow.tariff) || 0) +
      (parseDecimal(debtRow.fixed) || 0)
    : 0;
  const incomePreview = active ? sumNumbers(active.incomes.map(taxPreview)) : 0;

  function updateIncome(
    index: number,
    field: 'amount' | 'base' | 'ratePct' | 'collectionPct',
    value: string,
  ): void {
    updatePlan((draft) => {
      const scenario = draft.scenarios.find((entry) => entry.code === activeScenario);
      if (!scenario) return;
      const item = scenario.incomes[index];
      if (item) item[field] = value;
    });
  }

  function setRateField(
    field:
      | 'ratePct'
      | 'marginPp'
      | 'reviewDate'
      | 'debt'
      | 'newLoans'
      | 'carryover'
      | 'fundTransfer'
      | 'fundContribution'
      | 'withholding'
      | 'reserve'
      | 'extraAid',
    value: string,
  ): void {
    updatePlan((draft) => {
      const scenario = draft.scenarios.find((entry) => entry.code === activeScenario);
      if (scenario) scenario[field] = value;
    });
  }

  function toggleScenario(code: string, checked: boolean): void {
    if (!checked && selectedCount === 1 && currentPlan?.selectedScenarios.includes(code)) {
      showToast('Для расчёта нужен хотя бы один сценарий.', 'warning');
      return;
    }
    updatePlan((draft) => {
      const current = new Set(draft.selectedScenarios);
      if (checked) {
        current.add(code);
      } else {
        current.delete(code);
      }
      draft.selectedScenarios = draft.scenarios
        .map((scenario) => scenario.code)
        .filter((scenarioCode) => current.has(scenarioCode));
    });
  }

  function scenarioFieldError(path: string): string | undefined {
    return fieldErrorMap[path]?.message;
  }

  function setDebtRepayment(value: string): void {
    if (debtIndex < 0) return;
    updatePlan((draft) => {
      const row = draft.obligations[debtIndex];
      if (!row) return;
      const base = (parseDecimal(row.volume) || 0) * (parseDecimal(row.tariff) || 0);
      row.fixed = String(Math.max(0, (parseDecimal(value) || 0) - base));
    });
  }

  function incomeError(itemIndex: number, field: string): string | undefined {
    if (activeIndex < 0) return undefined;
    return fieldErrorMap[`scenarios.${activeIndex}.incomes.${itemIndex}.${field}`]?.message;
  }

  return (
    <>
      <PageHeader
        title="Бюджет"
        description="Каждый сценарий описывает один и тот же год при разных условиях. Для отбора проектов берётся наименьший лимит из отмеченных сценариев."
      />
      {tabs}
      {dirty || stale ? (
        <InfoNote tone="warning">
          Лимиты относятся к прошлому расчёту. Нажмите «Рассчитать», чтобы обновить их.
        </InfoNote>
      ) : null}

      {panel === 'scenarios' ? (
        <Card>
          <CardHead
            title="Сценарии"
            subtitle="Отметьте сценарии для сравнения. Кнопка «Изменить» откроет параметры выбранного сценария."
            actions={<Badge tone="info">{selectedCount} в расчёте</Badge>}
          />
          <div className="table-scroll">
            <table className="data-table scenario-table">
              <caption className="visually-hidden">Сценарии бюджета и их лимиты</caption>
              <thead>
                <tr>
                  <th scope="col">Параметры</th>
                  <th scope="col">Сценарий</th>
                  <th scope="col">Исходные условия</th>
                  <th scope="col">В расчёте</th>
                  <th scope="col">Лимит последнего расчёта</th>
                </tr>
              </thead>
              <tbody>
                {currentPlan.scenarios.map((scenario) => {
                  const isActive = scenario.code === activeScenario;
                  const included = currentPlan.selectedScenarios.includes(scenario.code);
                  const limit = latestRun ? latestRun.result.limits[scenario.code] : undefined;
                  return (
                    <tr
                      key={scenario.code}
                      className={`${isActive ? 'is-viewed' : ''} ${included ? 'is-included' : 'is-excluded'}`}
                    >
                      <td>
                        <button
                          type="button"
                          className={`view-button ${isActive ? 'is-active' : ''}`}
                          onClick={() => {
                            setActiveScenario(scenario.code);
                            open('income');
                          }}
                          aria-label={`Изменить сценарий ${scenario.code}`}
                        >
                          <Icon name="arrow" size={15} />
                          Изменить
                        </button>
                      </td>
                      <td>
                        <div className="scenario-table-code">
                          <strong>{scenario.code}</strong>
                          <span>{scenario.label}</span>
                        </div>
                      </td>
                      <td className="scenario-description">{scenario.description}</td>
                      <td>
                        <label className="checkbox-inline">
                          <input
                            type="checkbox"
                            checked={included}
                            onChange={(event) => toggleScenario(scenario.code, event.target.checked)}
                            disabled={isBusy}
                            aria-label={`Включить ${scenario.code} в расчёт`}
                          />
                          <span>{included ? 'включён' : 'выключен'}</span>
                        </label>
                      </td>
                      <td className="numeric-cell">
                        {limit ? formatMoney(limit) : '—'}
                        {limit && stale ? <Badge tone="warning">устарел</Badge> : null}
                        {limit && !included ? <Badge tone="neutral">не в расчёте</Badge> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={4}>
                    Общий лимит последнего расчёта — минимум по сценариям
                  </th>
                  <td className="numeric-cell">
                    <strong>
                      {latestRun?.result.commonLimit ? formatMoney(latestRun.result.commonLimit) : '—'}
                    </strong>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="scenario-table-notes">
            <span>
              <Icon name="info" size={15} /> Любой сценарий можно отключить без потери его значений.
            </span>
            <span>
              <Icon name="lock" size={15} /> Для запуска минимум один сценарий.
            </span>
          </div>
        </Card>
      ) : (
        <Card className="editor-card">
          <CardHead
            title={active ? 'Сценарий ' + active.code + ' · ' + active.label : 'Параметры сценария'}
            subtitle={active ? 'Исходные условия. ' + active.description : undefined}
            actions={
              <>
                <div className="scenario-tabs" role="tablist" aria-label="Редактор сценария">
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
                {active ? (
                  <Badge tone={activeSelected ? 'success' : 'neutral'}>
                    {activeSelected ? 'в расчёте' : 'не в расчёте'}
                  </Badge>
                ) : null}
              </>
            }
          />
          {active ? (
            <>
              {panel === 'income' ? (
                <section className="editor-section">
                  <div className="editor-section-head">
                    <h3>Доходы</h3>
                    <span className="muted-text">
                      Оценка по введённым данным: <strong>{formatMoney(incomePreview)}</strong>
                    </span>
                  </div>
                  <div className="table-scroll">
                    <table className="data-table income-table">
                      <caption className="visually-hidden">Статьи доходов сценария {active.code}</caption>
                      <thead>
                        <tr>
                          <th scope="col">Статья</th>
                          <th scope="col">База</th>
                          <th scope="col">Ставка</th>
                          <th scope="col">Собираемость</th>
                          <th scope="col">Сумма</th>
                        </tr>
                      </thead>
                      <tbody>
                        {active.incomes.map((item, index) => (
                          <tr key={item.id}>
                            <th scope="row">
                              <div className="income-name">{item.name}</div>
                              {item.note ? <div className="income-note">{item.note}</div> : null}
                            </th>
                            {item.kind === 'profit_tax' ? (
                              <>
                                <td>
                                  <input
                                    className="input input--cell"
                                    value={item.base ?? ''}
                                    onChange={(event) => updateIncome(index, 'base', event.target.value)}
                                    aria-label={`${item.name}: налоговая база`}
                                    inputMode="decimal"
                                    aria-invalid={Boolean(incomeError(index, 'base'))}
                                    disabled={isBusy}
                                  />
                                  {incomeError(index, 'base') ? (
                                    <div className="table-error">{incomeError(index, 'base')}</div>
                                  ) : null}
                                </td>
                                <td>
                                  <div className="cell-with-unit">
                                    <input
                                      className="input input--cell"
                                      value={item.ratePct ?? ''}
                                      onChange={(event) => updateIncome(index, 'ratePct', event.target.value)}
                                      aria-label={`${item.name}: ставка`}
                                      inputMode="decimal"
                                      aria-invalid={Boolean(incomeError(index, 'ratePct'))}
                                      disabled={isBusy}
                                    />
                                    <span>%</span>
                                  </div>
                                  {incomeError(index, 'ratePct') ? (
                                    <div className="table-error">{incomeError(index, 'ratePct')}</div>
                                  ) : null}
                                </td>
                                <td>
                                  <div className="cell-with-unit">
                                    <input
                                      className="input input--cell"
                                      value={item.collectionPct ?? ''}
                                      onChange={(event) =>
                                        updateIncome(index, 'collectionPct', event.target.value)
                                      }
                                      aria-label={`${item.name}: собираемость`}
                                      inputMode="decimal"
                                      aria-invalid={Boolean(incomeError(index, 'collectionPct'))}
                                      disabled={isBusy}
                                    />
                                    <span>%</span>
                                  </div>
                                  {incomeError(index, 'collectionPct') ? (
                                    <div className="table-error">{incomeError(index, 'collectionPct')}</div>
                                  ) : null}
                                </td>
                                <td className="numeric-cell">
                                  <span className="computed-cell">{formatMoney(taxPreview(item))}</span>
                                  <div className="income-note">предварительная оценка</div>
                                </td>
                              </>
                            ) : (
                              <>
                                <td colSpan={3} className="income-fixed-cell">
                                  <span className="muted-text">фиксированная сумма</span>
                                </td>
                                <td>
                                  <div className="cell-with-unit">
                                    <input
                                      className="input input--cell"
                                      value={item.amount ?? ''}
                                      onChange={(event) => updateIncome(index, 'amount', event.target.value)}
                                      aria-label={`${item.name}: сумма`}
                                      inputMode="decimal"
                                      aria-invalid={Boolean(incomeError(index, 'amount'))}
                                      disabled={isBusy}
                                    />
                                    <span>млн</span>
                                  </div>
                                  {incomeError(index, 'amount') ? (
                                    <div className="table-error">{incomeError(index, 'amount')}</div>
                                  ) : null}
                                </td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <th scope="row" colSpan={4}>
                            Сумма доходов по введённым данным
                          </th>
                          <td className="numeric-cell">
                            <strong>{formatMoney(incomePreview)}</strong>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </section>
              ) : (
                <section className="editor-section">
                  <div className="editor-section-head">
                    <h3>Долг и фонды</h3>
                    <span className="muted-text">
                      {latestRun
                        ? `Лимит прошлого расчёта — ${formatMoney(latestLimit)}`
                        : 'Расчёт ещё не выполнялся'}
                    </span>
                  </div>
                  <div className="form-grid form-grid--2">
                    <NumberField
                      label="Ставка ЦБ"
                      value={active.ratePct}
                      onValueChange={(value) => setRateField('ratePct', value)}
                      unit="%"
                      hint="Если ставка меняется с 1 января, новая ставка действует весь год."
                      error={scenarioFieldError(`scenarios.${activeIndex}.ratePct`)}
                      disabled={isBusy}
                    />
                    <NumberField
                      label="Надбавка к ставке"
                      value={active.marginPp}
                      onValueChange={(value) => setRateField('marginPp', value)}
                      unit="п.п."
                      error={scenarioFieldError(`scenarios.${activeIndex}.marginPp`)}
                      disabled={isBusy}
                    />
                    <DateField
                      label="Дата пересмотра ставки"
                      value={active.reviewDate}
                      onValueChange={(value) => setRateField('reviewDate', value)}
                      hint="1 января — весь год; 1 июля — два полугодия."
                      error={scenarioFieldError(`scenarios.${activeIndex}.reviewDate`)}
                      disabled={isBusy}
                    />
                    <NumberField
                      label="Сумма займа"
                      value={active.debt}
                      onValueChange={(value) => setRateField('debt', value)}
                      unit="млн"
                      error={scenarioFieldError(`scenarios.${activeIndex}.debt`)}
                      disabled={isBusy}
                    />
                    <NumberField
                      label="Погашение долга"
                      value={String(debtAmount)}
                      onValueChange={setDebtRepayment}
                      unit="млн"
                      hint={
                        debtRow
                          ? 'Строка реестра обязательств с признаком «долг».'
                          : 'В реестре нет строки погашения.'
                      }
                      error={
                        debtIndex >= 0 ? fieldErrorMap[`obligations.${debtIndex}.fixed`]?.message : undefined
                      }
                      disabled={isBusy || !debtRow}
                    />
                    <div className="form-readonly">
                      <span className="form-readonly-label">Проценты по займу</span>
                      <strong>{latestAlpha ? formatMoney(latestAlpha.interest) : '—'}</strong>
                      <span className="field-hint">
                        {formatNumber(active.ratePct)} % + {formatNumber(active.marginPp)} п.п. от{' '}
                        {formatMoney(active.debt)}
                      </span>
                    </div>
                    <NumberField
                      label="Новые займы"
                      value={active.newLoans}
                      onValueChange={(value) => setRateField('newLoans', value)}
                      unit="млн"
                      error={scenarioFieldError(`scenarios.${activeIndex}.newLoans`)}
                      disabled={isBusy}
                    />
                    <NumberField
                      label="Свободный остаток"
                      value={active.carryover}
                      onValueChange={(value) => setRateField('carryover', value)}
                      unit="млн"
                      error={scenarioFieldError(`scenarios.${activeIndex}.carryover`)}
                      disabled={isBusy}
                    />
                    <NumberField
                      label="Перевод из фонда"
                      value={active.fundTransfer}
                      onValueChange={(value) => setRateField('fundTransfer', value)}
                      unit="млн"
                      error={scenarioFieldError(`scenarios.${activeIndex}.fundTransfer`)}
                      disabled={isBusy}
                    />
                    <NumberField
                      label="Взнос в фонд"
                      value={active.fundContribution}
                      onValueChange={(value) => setRateField('fundContribution', value)}
                      unit="млн"
                      error={scenarioFieldError(`scenarios.${activeIndex}.fundContribution`)}
                      disabled={isBusy}
                    />
                    <NumberField
                      label="Удержание вне росписи"
                      value={active.withholding}
                      onValueChange={(value) => setRateField('withholding', value)}
                      unit="млн"
                      error={scenarioFieldError(`scenarios.${activeIndex}.withholding`)}
                      disabled={isBusy}
                    />
                    <NumberField
                      label="Чрезвычайный резерв"
                      value={active.reserve}
                      onValueChange={(value) => setRateField('reserve', value)}
                      unit="млн"
                      error={scenarioFieldError(`scenarios.${activeIndex}.reserve`)}
                      disabled={isBusy}
                    />
                    <NumberField
                      label="Помощь сверх резерва"
                      value={active.extraAid}
                      onValueChange={(value) => setRateField('extraAid', value)}
                      unit="млн"
                      error={scenarioFieldError(`scenarios.${activeIndex}.extraAid`)}
                      disabled={isBusy}
                    />
                  </div>
                  <div className="budget-mini-summary">
                    <span>
                      <small>Доходы</small>
                      <strong>{latestAlpha ? formatMoney(latestAlpha.income) : '—'}</strong>
                    </span>
                    <span>
                      <small>Предел выплат</small>
                      <strong>{latestAlpha ? formatMoney(latestAlpha.paymentCap) : '—'}</strong>
                    </span>
                    <span>
                      <small>Обязательства</small>
                      <strong>{latestAlpha ? formatMoney(latestAlpha.obligations) : '—'}</strong>
                    </span>
                    <span>
                      <small>Лимит</small>
                      <strong>{latestLimit ? formatMoney(latestLimit) : '—'}</strong>
                    </span>
                  </div>
                  {latestRun && latestAlpha ? (
                    <p className="muted-text">
                      Последний расчёт № {latestRun.id} по {scenariosSummary(latestRun.scenarioCodes)}.
                      {stale ? ' После правок требуется пересчёт.' : ''}
                    </p>
                  ) : (
                    <p className="muted-text">
                      Предел выплат, обязательства и лимит появятся после первого расчёта.
                    </p>
                  )}
                </section>
              )}
            </>
          ) : (
            <InfoNote tone="warning">Сценарий для просмотра не найден.</InfoNote>
          )}
        </Card>
      )}
      <div className="calc-next">
        {panel !== 'scenarios' && (
          <button type="button" className="text-link" onClick={() => open('scenarios')}>
            Все сценарии
          </button>
        )}
        {panel === 'income' && (
          <Button variant="secondary" size="sm" onClick={() => open('loans')}>
            Долг и фонды <Icon name="arrow" size={16} />
          </Button>
        )}
        <Link to="/obligations" className="text-link">
          К обязательствам <Icon name="arrow" size={16} />
        </Link>
      </div>

      <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
    </>
  );
}
