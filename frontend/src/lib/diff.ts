import type { Plan } from '../types';
import { formatDate } from './dates';
import { formatMoney, formatNumber, formatPct, parseDecimal } from './money';

export interface DiffItem {
  path: string;
  label: string;
  before: string;
  after: string;
}

function some(value: string | undefined | null): string {
  return value === undefined || value === null ? '—' : value;
}

function moneyDiff(value: string | undefined | null): string {
  return formatMoney(some(value));
}

function numDiff(value: string | undefined | null): string {
  return formatNumber(some(value));
}

function pctDiff(value: string | undefined | null): string {
  return formatPct(some(value));
}

function dateDiff(value: string | undefined | null): string {
  return formatDate(value);
}

function addIfChanged(
  items: DiffItem[],
  path: string,
  label: string,
  before: string | undefined,
  after: string | undefined,
  format: (value: string | undefined | null) => string,
): void {
  const left = some(before);
  const right = some(after);
  if (left === right) return;
  items.push({
    path,
    label,
    before: format(before),
    after: format(after),
  });
}

function numericChanged(left: string | undefined, right: string | undefined): boolean {
  const leftValue = parseDecimal(left);
  const rightValue = parseDecimal(right);
  if (Number.isFinite(leftValue) && Number.isFinite(rightValue)) {
    return Math.abs(leftValue - rightValue) > 0.005;
  }
  return some(left) !== some(right);
}

export function diffPlans(left: Plan, right: Plan): DiffItem[] {
  const items: DiffItem[] = [];
  if (left.selectedScenarios.join(',') !== right.selectedScenarios.join(',')) {
    items.push({
      path: 'selectedScenarios',
      label: 'Набор сценариев для расчёта',
      before: left.selectedScenarios.join(', ') || '—',
      after: right.selectedScenarios.join(', ') || '—',
    });
  }

  const scenarioCodes = Array.from(
    new Set([
      ...left.scenarios.map((scenario) => scenario.code),
      ...right.scenarios.map((scenario) => scenario.code),
    ]),
  );
  for (const code of scenarioCodes) {
    const before = left.scenarios.find((scenario) => scenario.code === code);
    const after = right.scenarios.find((scenario) => scenario.code === code);
    if (!before || !after) {
      items.push({
        path: `scenario.${code}`,
        label: `Сценарий ${code}`,
        before: before ? 'есть' : 'нет',
        after: after ? 'есть' : 'нет',
      });
      continue;
    }
    const prefix = `scenarios.${code}`;
    addIfChanged(items, `${prefix}.rate_pct`, `Сценарий ${code} · ставка ЦБ`, before.ratePct, after.ratePct, pctDiff);
    addIfChanged(items, `${prefix}.margin_pp`, `Сценарий ${code} · надбавка`, before.marginPp, after.marginPp, (value) => `${formatNumber(some(value))} п.п.`);
    addIfChanged(items, `${prefix}.review_date`, `Сценарий ${code} · дата пересмотра`, before.reviewDate, after.reviewDate, dateDiff);
    addIfChanged(items, `${prefix}.fund_transfer`, `Сценарий ${code} · перевод из фонда`, before.fundTransfer, after.fundTransfer, moneyDiff);
    addIfChanged(items, `${prefix}.carryover`, `Сценарий ${code} · свободный остаток`, before.carryover, after.carryover, moneyDiff);
    addIfChanged(items, `${prefix}.new_loans`, `Сценарий ${code} · новые займы`, before.newLoans, after.newLoans, moneyDiff);
    addIfChanged(items, `${prefix}.fund_contribution`, `Сценарий ${code} · взнос в фонд`, before.fundContribution, after.fundContribution, moneyDiff);
    addIfChanged(items, `${prefix}.withholding`, `Сценарий ${code} · удержание`, before.withholding, after.withholding, moneyDiff);
    addIfChanged(items, `${prefix}.reserve`, `Сценарий ${code} · резерв`, before.reserve, after.reserve, moneyDiff);
    addIfChanged(items, `${prefix}.extra_aid`, `Сценарий ${code} · помощь сверх резерва`, before.extraAid, after.extraAid, moneyDiff);
    addIfChanged(items, `${prefix}.debt`, `Сценарий ${code} · сумма займа`, before.debt, after.debt, moneyDiff);

    for (const income of before.incomes) {
      const other = after.incomes.find((item) => item.id === income.id);
      if (!other) continue;
      if (income.kind === 'profit_tax') {
        addIfChanged(items, `${prefix}.profit_base`, `Сценарий ${code} · база налога на прибыль`, income.base, other.base, numDiff);
        addIfChanged(items, `${prefix}.profit_rate`, `Сценарий ${code} · ставка налога на прибыль`, income.ratePct, other.ratePct, pctDiff);
        addIfChanged(items, `${prefix}.profit_collection`, `Сценарий ${code} · собираемость налога`, income.collectionPct, other.collectionPct, pctDiff);
      } else {
        addIfChanged(items, `${prefix}.income.${income.id}`, `Сценарий ${code} · доход «${income.name}»`, income.amount, other.amount, moneyDiff);
      }
    }
  }

  const projectCodes = Array.from(
    new Set([
      ...left.projects.map((project) => project.code),
      ...right.projects.map((project) => project.code),
    ]),
  );
  for (const code of projectCodes) {
    const before = left.projects.find((project) => project.code === code);
    const after = right.projects.find((project) => project.code === code);
    if (!before || !after) {
      items.push({
        path: `project.${code}`,
        label: `Проект ${code}`,
        before: before ? 'есть' : 'нет',
        after: after ? 'есть' : 'нет',
      });
      continue;
    }
    addIfChanged(items, `project.${code}.hours`, `Проект ${code} · потребность в часах`, before.hours, after.hours, numDiff);
    addIfChanged(items, `project.${code}.service_increment`, `Проект ${code} · прирост услуги`, before.serviceIncrement, after.serviceIncrement, numDiff);
    const forecastCodes = Array.from(
      new Set([...Object.keys(before.forecasts), ...Object.keys(after.forecasts)]),
    );
    for (const scenarioCode of forecastCodes) {
      const beforeForecast = before.forecasts[scenarioCode];
      const afterForecast = after.forecasts[scenarioCode];
      addIfChanged(
        items,
        `project.${code}.cost.${scenarioCode}`,
        `Проект ${code} · цена ${scenarioCode}`,
        beforeForecast?.cost,
        afterForecast?.cost,
        moneyDiff,
      );
      addIfChanged(
        items,
        `project.${code}.benefit.${scenarioCode}`,
        `Проект ${code} · выгода ${scenarioCode}`,
        beforeForecast?.grossBenefit,
        afterForecast?.grossBenefit,
        moneyDiff,
      );
    }
  }

  addIfChanged(items, 'service.name', 'Услуга · название', left.service.name, right.service.name, some);
  addIfChanged(items, 'service.unit', 'Услуга · единица', left.service.unit, right.service.unit, some);
  addIfChanged(items, 'service.territory', 'Услуга · территория', left.service.territory, right.service.territory, some);
  addIfChanged(items, 'service.date', 'Услуга · дата оценки', left.service.date, right.service.date, dateDiff);
  addIfChanged(items, 'service.base', 'Услуга · базовое значение', left.service.base, right.service.base, numDiff);
  addIfChanged(items, 'service.minimum', 'Услуга · минимум', left.service.minimum, right.service.minimum, numDiff);
  addIfChanged(items, 'service.target', 'Услуга · цель', left.service.target, right.service.target, numDiff);
  addIfChanged(items, 'service.weight', 'Услуга · вес цели', left.service.weight, right.service.weight, numDiff);

  addIfChanged(items, 'discount_rate', 'Ставка дисконтирования · доля', left.discountRate ?? '0', right.discountRate ?? '0', numDiff);
  addIfChanged(items, 'resource.emergency_used', 'Ресурс · потрачено на помощь', left.resource.emergencyUsed ?? '0', right.resource.emergencyUsed ?? '0', numDiff);
  addIfChanged(items, 'resource.total', 'Ресурс · общая мощность', left.resource.total, right.resource.total, numDiff);
  addIfChanged(items, 'resource.committed', 'Ресурс · занято', left.resource.committed, right.resource.committed, numDiff);
  addIfChanged(items, 'resource.emergency_reserved', 'Ресурс · резерв помощи', left.resource.emergencyReserved, right.resource.emergencyReserved, numDiff);

  if (left.cash || right.cash) {
    const dates = left.cash?.dates ?? right.cash?.dates ?? [];
    for (const date of dates) {
      const leftIndex = left.cash?.dates.indexOf(date) ?? -1;
      const rightIndex = right.cash?.dates.indexOf(date) ?? -1;
      const before = leftIndex >= 0 ? left.cash?.cumulativeAvailable[leftIndex] : undefined;
      const after = rightIndex >= 0 ? right.cash?.cumulativeAvailable[rightIndex] : undefined;
      addIfChanged(items, `cash.${date}`, `Касса на ${formatDate(date)}`, before, after, moneyDiff);
    }
  }

  return items;
}

export function changedOutput(before: string | null | undefined, after: string | null | undefined): boolean {
  return some(before) !== some(after);
}

export function numericDifference(left: string | null | undefined, right: string | null | undefined): boolean {
  return numericChanged(left ?? undefined, right ?? undefined);
}
