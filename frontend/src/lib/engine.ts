import type {
  CashResult,
  DistributionRow,
  FundLine,
  GapInfo,
  IncomeLine,
  Obligation,
  Plan,
  Project,
  ResultStatus,
  RunResult,
  Scenario,
  ScenarioResult,
  Variant,
  Violation,
} from '../types';
import { fractionOfYearBefore, formatDate } from './dates';
import { formatMoney, formatSignedMoney, parseDecimal, round, sumNumbers, toMoneyString } from './money';
import { formatCount } from './units';

function valueOf(value: string | number | null | undefined): number {
  const parsed = typeof value === 'number' ? value : parseDecimal(value ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function money(value: number): string {
  return toMoneyString(round(value, 2), 2);
}

export function obligationAmount(obligation: Obligation): number {
  return round(
    valueOf(obligation.volume) * valueOf(obligation.tariff) + valueOf(obligation.fixed),
    2,
  );
}

export function calcInterest(scenario: Scenario): number {
  const debt = valueOf(scenario.debt);
  const rate = valueOf(scenario.ratePct);
  const previous =
    scenario.previousRatePct === undefined || scenario.previousRatePct === ''
      ? rate
      : valueOf(scenario.previousRatePct);
  const margin = valueOf(scenario.marginPp);
  const { before, after } = fractionOfYearBefore(scenario.reviewDate);
  const interest =
    (debt * ((previous + margin) * before + (rate + margin) * after)) / 100;
  return round(interest, 2);
}

function calcIncome(scenario: Scenario): { total: number; lines: IncomeLine[] } {
  const lines: IncomeLine[] = scenario.incomes.map((item) => {
    if (item.kind === 'profit_tax') {
      const amount =
        (valueOf(item.base) * valueOf(item.ratePct) * valueOf(item.collectionPct)) / 10000;
      return {
        id: item.id,
        name: item.name,
        amount: money(amount),
        note: item.note,
      };
    }
    return {
      id: item.id,
      name: item.name,
      amount: item.amount ?? '0',
      note: item.note,
    };
  });
  return { total: round(sumNumbers(lines.map((line) => line.amount)), 2), lines };
}

export function calcScenarioResult(plan: Plan, scenario: Scenario): ScenarioResult {
  const income = calcIncome(scenario);
  const interest = calcInterest(scenario);
  const currentObligations = round(
    sumNumbers(
      plan.obligations
        .filter((obligation) => obligation.category === 'current')
        .map(obligationAmount),
    ),
    2,
  );
  const debtRepayment = round(
    sumNumbers(
      plan.obligations
        .filter((obligation) => obligation.category === 'debt')
        .map(obligationAmount),
    ),
    2,
  );

  const paymentCapLines: FundLine[] = [
    { label: 'Доходы', amount: money(income.total) },
    { label: 'Перевод из фонда', amount: money(valueOf(scenario.fundTransfer)) },
    { label: 'Свободный остаток', amount: money(valueOf(scenario.carryover)) },
    { label: 'Новые займы', amount: money(valueOf(scenario.newLoans)) },
    { label: 'Взнос в фонд', amount: money(-valueOf(scenario.fundContribution)) },
    { label: 'Удержание', amount: money(-valueOf(scenario.withholding)) },
  ];
  const paymentCap = round(sumNumbers(paymentCapLines.map((line) => line.amount)), 2);
  const obligations = round(currentObligations + debtRepayment + interest, 2);
  const obligationLines: FundLine[] = [
    { label: 'Текущие выплаты по реестру', amount: money(currentObligations) },
    { label: 'Погашение долга', amount: money(debtRepayment) },
    { label: 'Проценты по займу', amount: money(interest) },
  ];
  const reserve = valueOf(scenario.reserve);
  const extraAid = valueOf(scenario.extraAid);
  const limit = round(paymentCap - obligations - reserve - extraAid, 2);

  return {
    scenario: scenario.code,
    ratePct: scenario.ratePct,
    marginPp: scenario.marginPp,
    reviewDate: scenario.reviewDate,
    income: money(income.total),
    paymentCap: money(paymentCap),
    interest: money(interest),
    currentObligations: money(currentObligations),
    debtRepayment: money(debtRepayment),
    obligations: money(obligations),
    reserve: money(reserve),
    extraAid: money(extraAid),
    limit: money(limit),
    incomeLines: income.lines,
    paymentCapLines,
    obligationLines,
  };
}

export function availableHours(plan: Plan): number {
  return round(
    valueOf(plan.resource.total) -
      valueOf(plan.resource.committed) -
      valueOf(plan.resource.emergencyReserved),
    2,
  );
}

function projectCostFor(project: Project, scenarioCode: string): number {
  return valueOf(project.forecasts[scenarioCode]?.cost);
}

function projectBenefitFor(project: Project, scenarioCode: string): number {
  return valueOf(project.forecasts[scenarioCode]?.grossBenefit);
}

function variantLabel(projects: string[]): string {
  if (projects.length === 0) return 'Без проектов';
  if (projects.length === 1) return `Только ${projects[0]}`;
  if (projects.length === 2) return `${projects[0]} и ${projects[1]}`;
  return projects.join(', ');
}

interface VariantContext {
  selectedScenarioCodes: string[];
  commonLimit: number;
  availableHours: number;
  minimum: number;
  base: number;
  unit: string;
  resourceUnit: string;
}

function buildVariant(
  plan: Plan,
  projectCodes: string[],
  context: VariantContext,
): Variant {
  const projects = projectCodes
    .map((code) => plan.projects.find((project) => project.code === code))
    .filter((project): project is Project => Boolean(project));

  const costPerScenario = context.selectedScenarioCodes.map((code) =>
    round(
      sumNumbers(projects.map((project) => projectCostFor(project, code))),
      2,
    ),
  );
  const maxCost = Math.max(0, ...costPerScenario);
  const hours = round(
    sumNumbers(projects.map((project) => valueOf(project.hours))),
    2,
  );
  const serviceIncrement = round(
    sumNumbers(projects.map((project) => valueOf(project.serviceIncrement))),
    2,
  );
  const patients = round(context.base + serviceIncrement, 2);

  const effects: Record<string, string> = {};
  for (const code of context.selectedScenarioCodes) {
    const benefit = sumNumbers(projects.map((project) => projectBenefitFor(project, code)));
    const cost = sumNumbers(projects.map((project) => projectCostFor(project, code)));
    effects[code] = money(benefit - cost);
  }
  const effectNumbers = context.selectedScenarioCodes.map((code) => valueOf(effects[code]));
  const worstEffect = effectNumbers.length > 0 ? Math.min(...effectNumbers) : Number.NaN;
  const worstIndex = effectNumbers.indexOf(worstEffect);
  const worstScenario =
    worstIndex >= 0 ? context.selectedScenarioCodes[worstIndex] : null;
  const worstEffectString = Number.isFinite(worstEffect) ? money(worstEffect) : null;

  const violations: Violation[] = [];
  if (patients < context.minimum - 0.005) {
    violations.push({
      code: 'service_min',
      ruleId: 'beta_service_min',
      requirement: money(context.minimum),
      available: money(patients),
      unit: context.unit,
      message: `Услугу получат ${formatCount(patients, context.unit)} при минимуме ${formatNumberForMessage(context.minimum)}.`,
      projectCodes: [...projectCodes],
    });
  }
  if (maxCost > context.commonLimit + 0.005) {
    violations.push({
      code: 'project_limit',
      ruleId: 'beta_project_limit',
      requirement: money(maxCost),
      available: money(context.commonLimit),
      unit: 'млн',
      message: `Стоимость ${formatMoney(maxCost)} при общем лимите ${formatMoney(context.commonLimit)}.`,
      projectCodes: [...projectCodes],
    });
  }
  if (hours > context.availableHours + 0.005) {
    violations.push({
      code: 'capacity',
      ruleId: 'alpha_capacity',
      requirement: money(hours),
      available: money(context.availableHours),
      unit: context.resourceUnit,
      message: `Нужно ${formatCount(hours, context.resourceUnit)} при доступных ${formatCount(context.availableHours, context.resourceUnit)}.`,
      projectCodes: [...projectCodes],
    });
  }

  return {
    key: projectCodes.length === 0 ? 'none' : projectCodes.join('+'),
    projects: [...projectCodes],
    label: variantLabel(projectCodes),
    feasible: violations.length === 0,
    cost: money(maxCost),
    hours: money(hours),
    patients: round(patients, 2),
    effects,
    worstEffect: worstEffectString,
    worstScenario,
    violations,
    serviceIncrement: round(serviceIncrement, 2),
  };
}

function formatNumberForMessage(value: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
}

function forEachProjectSubset(projects: Project[]): string[][] {
  const codes = projects.map((project) => project.code);
  const subsets: string[][] = [];
  const count = 1 << codes.length;
  for (let mask = 0; mask < count; mask += 1) {
    const subset: string[] = [];
    codes.forEach((code, index) => {
      if (mask & (1 << index)) subset.push(code);
    });
    subsets.push(subset);
  }
  return subsets;
}

function tieBreak(variant: Variant, plan: Plan, context: VariantContext): [number, number, number] {
  const target = valueOf(plan.service.target);
  const coverageBase = target > context.base ? target - context.base : 0;
  const coverage = coverageBase > 0 ? Math.min(1, Math.max(0, (variant.patients - context.base) / coverageBase)) : 0;
  const weight = valueOf(plan.service.weight);
  const cost = valueOf(variant.cost);
  const lexicographic = variant.projects.join('|').localeCompare('') === 0 ? 0 : 1;
  return [coverage * weight, -cost, lexicographic];
}

function compareVariants(
  left: Variant,
  right: Variant,
  plan: Plan,
  context: VariantContext,
): number {
  const leftWorst = left.worstEffect === null ? Number.NEGATIVE_INFINITY : valueOf(left.worstEffect);
  const rightWorst = right.worstEffect === null ? Number.NEGATIVE_INFINITY : valueOf(right.worstEffect);
  if (leftWorst !== rightWorst) return rightWorst - leftWorst;

  const leftTie = tieBreak(left, plan, context);
  const rightTie = tieBreak(right, plan, context);
  if (leftTie[0] !== rightTie[0]) return rightTie[0] - leftTie[0];
  if (leftTie[1] !== rightTie[1]) return rightTie[1] - leftTie[1];
  return left.projects.join(',').localeCompare(right.projects.join(','));
}

export function calcCash(plan: Plan): CashResult | undefined {
  if (!plan.cash) return undefined;
  const { dates, cumulativeAvailable } = plan.cash;
  const available = dates.map((_, index) => valueOf(cumulativeAvailable[index]));

  const fixedByDate = dates.map((date) =>
    round(
      sumNumbers(
        plan.obligations
          .filter((obligation) => obligation.paymentKind === 'fixed')
          .flatMap((obligation) =>
            obligation.schedule
              .filter((cell) => cell.date === date)
              .map((cell) => cell.amount),
          ),
      ),
      2,
    ),
  );
  const interestByDate = dates.map((date) =>
    round(
      sumNumbers(
        plan.obligations
          .filter((obligation) => obligation.paymentKind === 'interest')
          .flatMap((obligation) =>
            obligation.schedule
              .filter((cell) => cell.date === date)
              .map((cell) => cell.amount),
          ),
      ),
      2,
    ),
  );
  const flexibleRequested = dates.map((date) =>
    round(
      sumNumbers(
        plan.obligations
          .filter((obligation) => obligation.paymentKind === 'flexible')
          .map((obligation) => obligation.requested[date] ?? '0'),
      ),
      2,
    ),
  );

  const fixedCumulative = dates.map((_, index) =>
    round(
      sumNumbers(
        fixedByDate.slice(0, index + 1).map((value, offset) => value + interestByDate[offset]),
      ),
      2,
    ),
  );
  const cumulativeRequired = fixedCumulative.map((value) => money(value));
  const baseResult = (status: CashResult['status'], gap?: GapInfo): CashResult => {
    const flexibleByDate = dates.map(() => '0');
    const totalByDate = dates.map((_, index) =>
      money(fixedByDate[index] + interestByDate[index]),
    );
    return {
      dates: [...dates],
      cumulativeAvailable: dates.map((_, index) => money(available[index])),
      cumulativeRequired,
      fixedByDate: fixedByDate.map(money),
      flexibleByDate,
      interestByDate: interestByDate.map(money),
      totalByDate,
      cumulativePayments: dates.map((_, index) => {
        const total = sumNumbers(
          totalByDate.slice(0, index + 1).map((value) => value),
        );
        return money(total);
      }),
      flexibleRequested: flexibleRequested.map(money),
      flexibleApproved: dates.map(() => '0'),
      status,
      gap,
    };
  };

  // Сначала проверяем обязательные (фиксированные) платежи.
  for (let index = 0; index < dates.length; index += 1) {
    if (fixedCumulative[index] > available[index] + 0.005) {
      const gapValue = round(fixedCumulative[index] - available[index], 2);
      const gap: GapInfo = {
        kind: 'cash',
        date: dates[index],
        required: money(fixedCumulative[index]),
        available: money(available[index]),
        gap: money(gapValue),
        ruleId: 'alpha_cash',
        message: `К ${formatDate(dates[index])} требуется ${formatMoney(fixedCumulative[index])} обязательных выплат, доступно ${formatMoney(available[index])}. Не хватает ${formatMoney(gapValue)}.`,
      };
      return baseResult('cash_gap', gap);
    }
  }

  const allowedIndices = dates
    .map((date, index) => {
      const allowed = plan.obligations.some(
        (obligation) =>
          obligation.paymentKind === 'flexible' && obligation.allowedDates.includes(date),
      );
      return allowed ? index : -1;
    })
    .filter((index) => index >= 0);
  const totalFlexible = round(sumNumbers(flexibleRequested), 2);
  const lastAllowedIndex =
    allowedIndices.length > 0 ? allowedIndices[allowedIndices.length - 1] : -1;
  const capacity = dates.map((_, index) =>
    round(available[index] - fixedCumulative[index], 2),
  );
  if (totalFlexible > 0 && (lastAllowedIndex < 0 || capacity[lastAllowedIndex] + 0.005 < totalFlexible)) {
    const index = lastAllowedIndex >= 0 ? lastAllowedIndex : dates.length - 1;
    const required = round(fixedCumulative[index] + totalFlexible, 2);
    const gapValue = round(required - available[index], 2);
    const gap: GapInfo = {
      kind: 'cash',
      date: dates[index],
      required: money(required),
      available: money(available[index]),
      gap: money(gapValue),
      ruleId: 'alpha_cash',
      message: `Гибкие выплаты на ${formatMoney(totalFlexible)} не помещаются в кассу к ${formatDate(dates[index])}. Не хватает ${formatMoney(gapValue)}.`,
    };
    return baseResult('cash_gap', gap);
  }

  const approved = [...flexibleRequested];
  for (let index = 0; index < dates.length; index += 1) {
    const cumulative = round(
      sumNumbers(approved.slice(0, index + 1)),
      2,
    );
    if (cumulative > capacity[index] + 0.005) {
      let excess = round(cumulative - capacity[index], 2);
      // Уменьшаем более ранние разрешённые выплаты, затем переносим разницу
      // на последнюю разрешённую дату. Это сохраняет итог по обязательству.
      const amountToShift = excess;
      for (let j = index; j >= 0 && excess > 0.005; j -= 1) {
        if (!allowedIndices.includes(j)) continue;
        const take = Math.min(approved[j], excess);
        approved[j] = round(approved[j] - take, 2);
        excess = round(excess - take, 2);
      }
      if (excess > 0.005) {
        const required = round(fixedCumulative[index] + cumulative, 2);
        const gapValue = round(required - available[index], 2);
        const gap: GapInfo = {
          kind: 'cash',
          date: dates[index],
          required: money(required),
          available: money(available[index]),
          gap: money(gapValue),
          ruleId: 'alpha_cash',
          message: `К ${formatDate(dates[index])} не удаётся разместить гибкие выплаты в разрешённые сроки. Не хватает ${formatMoney(gapValue)}.`,
        };
        return baseResult('cash_gap', gap);
      }
      const future = allowedIndices.filter((value) => value > index);
      if (future.length === 0) {
        const required = round(fixedCumulative[index] + cumulative, 2);
        const gapValue = round(required - available[index], 2);
        const gap: GapInfo = {
          kind: 'cash',
          date: dates[index],
          required: money(required),
          available: money(available[index]),
          gap: money(gapValue),
          ruleId: 'alpha_cash',
          message: `К ${formatDate(dates[index])} не удаётся разместить гибкие выплаты в разрешённые сроки. Не хватает ${formatMoney(gapValue)}.`,
        };
        return baseResult('cash_gap', gap);
      }
      approved[future[future.length - 1]] = round(
        approved[future[future.length - 1]] + amountToShift,
        2,
      );
    }
  }

  const flexibleByDate = approved.map(money);
  const totalByDate = dates.map((_, index) =>
    money(fixedByDate[index] + interestByDate[index] + approved[index]),
  );
  const cumulativePayments = totalByDate.map((_, index) =>
    money(sumNumbers(totalByDate.slice(0, index + 1))),
  );
  return {
    dates: [...dates],
    cumulativeAvailable: dates.map((_, index) => money(available[index])),
    cumulativeRequired: cumulativePayments,
    fixedByDate: fixedByDate.map(money),
    flexibleByDate,
    interestByDate: interestByDate.map(money),
    totalByDate,
    cumulativePayments,
    flexibleRequested: flexibleRequested.map(money),
    flexibleApproved: flexibleByDate,
    status: 'ok',
  };
}

function distributionFor(plan: Plan, selected: string[]): DistributionRow[] {
  const rows: DistributionRow[] = [];
  for (const code of selected) {
    const project = plan.projects.find((entry) => entry.code === code);
    if (!project) continue;
    const cost = Math.max(
      ...plan.selectedScenarios.map((scenarioCode) =>
        valueOf(project.forecasts[scenarioCode]?.cost),
      ),
      0,
    );
    const schedule =
      project.schedule.length > 0
        ? project.schedule
        : [{ date: plan.service.date, sharePct: '100' }];
    for (const cell of schedule) {
      const share = valueOf(cell.sharePct);
      if (share <= 0) continue;
      rows.push({
        projectCode: project.code,
        projectName: project.name,
        agency: project.agency,
        budgetArticle: project.budgetArticle,
        territory: project.territory,
        date: cell.date,
        amount: money((cost * share) / 100),
      });
    }
  }
  return rows;
}

export function calcRun(plan: Plan, scenarioCodes: string[]): RunResult {
  const selectedScenarios = scenarioCodes
    .map((code) => plan.scenarios.find((scenario) => scenario.code === code))
    .filter((scenario): scenario is Scenario => Boolean(scenario));
  const alpha: Record<string, ScenarioResult> = {};
  for (const scenario of selectedScenarios) {
    alpha[scenario.code] = calcScenarioResult(plan, scenario);
  }

  const alphaValues = Object.values(alpha);
  const limits: Record<string, string> = {};
  for (const result of alphaValues) limits[result.scenario] = result.limit;
  const commonLimitNumber =
    alphaValues.length > 0 ? Math.min(...alphaValues.map((entry) => valueOf(entry.limit))) : 0;
  const commonLimit = alphaValues.length > 0 ? money(commonLimitNumber) : null;

  const resourceGapInfo = buildResourceGap(plan);
  const cash = calcCash(plan);
  const cashGap = cash?.gap;

  // Кассовый пример не участвует в выборе заявок: у него отдельный статус.
  if (plan.kind === 'cash') {
    const status: ResultStatus = cash?.status === 'cash_gap' ? 'cash_gap' : 'ok';
    const gap = cash?.gap;
    return {
      status,
      scenarioCodes: [...scenarioCodes],
      limits: {},
      commonLimit: null,
      alpha: {},
      selected: [],
      effectByScenario: {},
      worstEffect: null,
      worstScenario: null,
      balances: {},
      variants: [],
      distribution: [],
      cash,
      gap,
      message: gap?.message ?? 'Кассовый план выполним: выплаты обеспечены накопленной кассой.',
    };
  }

  const context: VariantContext = {
    selectedScenarioCodes: selectedScenarios.map((scenario) => scenario.code),
    commonLimit: commonLimitNumber,
    availableHours: availableHours(plan),
    minimum: valueOf(plan.service.minimum),
    base: valueOf(plan.service.base),
    unit: plan.service.unit || 'единиц',
    resourceUnit: plan.resource.unit || 'ч',
  };

  const budgetGap = buildBudgetGap(alphaValues);
  const variants = forEachProjectSubset(plan.projects).map((projects) =>
    buildVariant(plan, projects, context),
  );
  const feasible = variants.filter((variant) => variant.feasible);
  const emptyVariant = variants.find((variant) => variant.projects.length === 0) ?? null;
  const emptyFeasible = emptyVariant?.feasible ? emptyVariant : null;

  if (budgetGap) {
    return baseResult({
      status: 'budget_gap',
      scenarioCodes,
      limits,
      commonLimit,
      alpha,
      variants,
      emptyFeasible,
      gap: budgetGap,
      message: budgetGap.message,
    });
  }
  if (resourceGapInfo) {
    return baseResult({
      status: 'resource_gap',
      scenarioCodes,
      limits,
      commonLimit,
      alpha,
      variants,
      emptyFeasible,
      gap: resourceGapInfo,
      message: resourceGapInfo.message,
    });
  }
  if (cashGap) {
    return baseResult({
      status: 'cash_gap',
      scenarioCodes,
      limits,
      commonLimit,
      alpha,
      variants,
      emptyFeasible,
      cash,
      gap: cashGap,
      message: cashGap.message,
    });
  }
  if (feasible.length === 0) {
    return baseResult({
      status: 'no_feasible_plan',
      scenarioCodes,
      limits,
      commonLimit,
      alpha,
      variants,
      emptyFeasible: null,
      message: 'Ни один вариант не проходит ограничения. Уточните заявки или условия.',
    });
  }

  const winner = [...feasible].sort((left, right) =>
    compareVariants(left, right, plan, context),
  )[0];
  const selected = winner.projects;
  const costPerScenario: Record<string, string> = {};
  const balances: Record<string, string> = {};
  for (const scenario of selectedScenarios) {
    const cost = round(
      sumNumbers(
        selected.map((code) => {
          const project = plan.projects.find((entry) => entry.code === code);
          return project ? projectCostFor(project, scenario.code) : 0;
        }),
      ),
      2,
    );
    costPerScenario[scenario.code] = money(cost);
    balances[scenario.code] = money(valueOf(alpha[scenario.code].limit) - cost);
  }

  const effectByScenario = { ...winner.effects };
  const result: RunResult = {
    status: 'ok',
    scenarioCodes: [...scenarioCodes],
    limits,
    commonLimit,
    alpha,
    selected,
    effectByScenario,
    worstEffect: winner.worstEffect,
    worstScenario: winner.worstScenario,
    balances,
    variants,
    distribution: distributionFor(plan, selected),
    cash,
    gap: undefined,
    message:
      selected.length === 0
        ? 'Допустимый пустой набор: расходы на новые проекты не требуются.'
        : `Выбран ${selected.length === 1 ? 'проект' : 'набор'} ${selected.join(', ')}.`,
  };
  if (emptyFeasible) result.emptyFeasible = emptyFeasible;
  return result;
}

function buildResourceGap(plan: Plan): GapInfo | null {
  const available = availableHours(plan);
  if (available >= -0.005) return null;
  const required = round(
    valueOf(plan.resource.committed) + valueOf(plan.resource.emergencyReserved),
    2,
  );
  const total = valueOf(plan.resource.total);
  const gapValue = round(required - total, 2);
  return {
    kind: 'resource',
    required: money(required),
    available: money(total),
    gap: money(gapValue),
    ruleId: 'alpha_resource_gap',
    message: `Требуется ${formatCount(required, plan.resource.unit || 'ед.')} мощности, доступно ${formatCount(total, plan.resource.unit || 'ед.')}. Не хватает ${formatCount(gapValue, plan.resource.unit || 'ед.')}.`,
  };
}

function buildBudgetGap(alphaValues: ScenarioResult[]): GapInfo | null {
  const worst = [...alphaValues].sort(
    (left, right) => valueOf(left.limit) - valueOf(right.limit),
  )[0];
  if (!worst || valueOf(worst.limit) >= -0.005) return null;
  const required = round(
    valueOf(worst.obligations) + valueOf(worst.reserve) + valueOf(worst.extraAid),
    2,
  );
  const available = valueOf(worst.paymentCap);
  const gapValue = round(required - available, 2);
  return {
    kind: 'budget',
    scenario: worst.scenario,
    required: money(required),
    available: money(available),
    gap: money(gapValue),
    ruleId: 'alpha_budget_gap',
    message: `В сценарии ${worst.scenario} обязательства, резерв и помощь требуют ${formatMoney(required)} при пределе выплат ${formatMoney(available)}. Не хватает ${formatMoney(gapValue)}.`,
  };
}

function baseResult(input: {
  status: ResultStatus;
  scenarioCodes: string[];
  limits: Record<string, string>;
  commonLimit: string | null;
  alpha: Record<string, ScenarioResult>;
  variants: Variant[];
  emptyFeasible: Variant | null;
  gap?: GapInfo;
  cash?: CashResult;
  message?: string;
}): RunResult {
  return {
    status: input.status,
    scenarioCodes: [...input.scenarioCodes],
    limits: input.limits,
    commonLimit: input.commonLimit,
    alpha: input.alpha,
    selected: [],
    effectByScenario: {},
    worstEffect: null,
    worstScenario: null,
    balances: {},
    variants: input.variants,
    distribution: [],
    cash: input.cash,
    gap: input.gap,
    message: input.message,
    emptyFeasible: input.emptyFeasible,
  };
}

export function describeSelection(result: RunResult, plan: Plan): string[] {
  const lines: string[] = [];
  if (result.status === 'cash_gap' && result.gap) {
    lines.push(
      `К ${formatDate(result.gap.date)} не хватает ${formatMoney(result.gap.gap)}. Отбор проектов остановлен.`,
    );
    return lines;
  }
  if (result.status === 'budget_gap' && result.gap) {
    lines.push(result.gap.message);
    return lines;
  }
  if (result.status === 'resource_gap' && result.gap) {
    lines.push(result.gap.message);
    return lines;
  }
  if (result.status === 'no_feasible_plan') {
    lines.push('Ни один вариант не проходит ограничения. Проверьте причины отказа ниже.');
    return lines;
  }
  if (result.selected.length === 0) {
    lines.push('Допустимый пустой набор: проекты не требуются.');
    return lines;
  }
  const selected = result.selected;
  const winner = result.variants.find(
    (variant) => variant.projects.join('+') === selected.join('+'),
  );
  if (winner) {
    lines.push(
      `Минимум услуги выполнен: ${formatCount(winner.patients, plan.service.unit || 'единица')} при минимуме ${formatNumberForMessage(valueOf(plan.service.minimum))}.`,
    );
    if (result.worstEffect !== null) {
      lines.push(
        `Худший чистый эффект: ${formatSignedMoney(result.worstEffect)} в сценарии ${result.worstScenario ?? '—'}.`,
      );
    }
    const alternatives = result.variants.filter(
      (variant) => variant.feasible && variant.projects.length > 0 && variant.projects.join('+') !== selected.join('+'),
    );
    for (const alternative of alternatives) {
      if (alternative.worstEffect !== null) {
        lines.push(
          `${alternative.label} даёт ${formatSignedMoney(alternative.worstEffect)} в худшем сценарии.`,
        );
      }
    }
    const infeasible = result.variants.find(
      (variant) => !variant.feasible && variant.projects.length > 1,
    );
    if (infeasible) {
      const reasons = infeasible.violations.map((violation) => violation.message).join(' ');
      lines.push(`Совместный набор не проходит: ${reasons}`);
    }
  }
  return lines;
}

export function statusLabel(status: ResultStatus): string {
  switch (status) {
    case 'ok':
      return 'Расчёт выполнен';
    case 'budget_gap':
      return 'Не хватает бюджета';
    case 'cash_gap':
      return 'Кассовый разрыв';
    case 'resource_gap':
      return 'Не хватает ресурса';
    case 'no_feasible_plan':
      return 'Нет допустимого набора';
    default:
      return status;
  }
}
