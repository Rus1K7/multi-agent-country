import type { FieldError, Plan } from '../types';
import { isBlank, parseDecimal, round, sumNumbers, toMoneyString } from './money';

function isNumeric(value: string | undefined): boolean {
  return Number.isFinite(parseDecimal(value));
}

function isIsoDate(value: string | undefined): boolean {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

function error(
  path: string,
  message: string,
  meta?: Partial<Pick<FieldError, 'projectCode' | 'scenario' | 'field'>>,
): FieldError {
  return { path, message, ...meta };
}

function validateBudgetScenario(plan: Plan, scenarioCode: string): FieldError[] {
  const errors: FieldError[] = [];
  const scenarioIndex = plan.scenarios.findIndex((scenario) => scenario.code === scenarioCode);
  if (scenarioIndex < 0) {
    errors.push(
      error('scenario_codes', `Сценарий ${scenarioCode} не найден в плане.`, {
        scenario: scenarioCode,
      }),
    );
    return errors;
  }
  const scenario = plan.scenarios[scenarioIndex];
  const prefix = `scenarios.${scenarioIndex}`;
  const numericFields: Array<[keyof typeof scenario, string]> = [
    ['ratePct', 'ставка ЦБ'],
    ['marginPp', 'надбавка'],
    ['reserve', 'резерв'],
    ['extraAid', 'помощь сверх резерва'],
    ['fundTransfer', 'перевод из фонда'],
    ['carryover', 'свободный остаток'],
    ['newLoans', 'новые займы'],
    ['fundContribution', 'взнос в фонд'],
    ['withholding', 'удержание'],
    ['debt', 'сумма займа'],
  ];
  for (const [field, label] of numericFields) {
    if (!isNumeric(String(scenario[field] ?? ''))) {
      errors.push(
        error(`${prefix}.${String(field)}`, `Заполните поле «${label}» числом.`, {
          scenario: scenarioCode,
          field: String(field),
        }),
      );
    }
  }
  if (!isIsoDate(scenario.reviewDate)) {
    errors.push(
      error(`${prefix}.reviewDate`, 'Укажите дату пересмотра в формате ГГГГ-ММ-ДД.', {
        scenario: scenarioCode,
        field: 'reviewDate',
      }),
    );
  }
  scenario.incomes.forEach((item, itemIndex) => {
    if (item.kind === 'profit_tax') {
      if (!isNumeric(item.base)) {
        errors.push(
          error(
            `${prefix}.incomes.${itemIndex}.base`,
            `Заполните налоговую базу в статье «${item.name}».`,
            { scenario: scenarioCode, field: 'base' },
          ),
        );
      }
      if (!isNumeric(item.ratePct)) {
        errors.push(
          error(
            `${prefix}.incomes.${itemIndex}.ratePct`,
            `Заполните ставку в статье «${item.name}».`,
            { scenario: scenarioCode, field: 'ratePct' },
          ),
        );
      }
      if (!isNumeric(item.collectionPct)) {
        errors.push(
          error(
            `${prefix}.incomes.${itemIndex}.collectionPct`,
            `Заполните собираемость в статье «${item.name}».`,
            { scenario: scenarioCode, field: 'collectionPct' },
          ),
        );
      }
    } else if (!isNumeric(item.amount)) {
      errors.push(
        error(
          `${prefix}.incomes.${itemIndex}.amount`,
          `Заполните сумму по статье «${item.name}».`,
          { scenario: scenarioCode, field: 'amount' },
        ),
      );
    }
  });
  plan.obligations.forEach((obligation, obligationIndex) => {
    for (const field of ['volume', 'tariff', 'fixed'] as const) {
      if (!isNumeric(obligation[field])) {
        errors.push(
          error(
            `obligations.${obligationIndex}.${field}`,
            `Заполните поле «${field}» в обязательстве «${obligation.recipient}».`,
            { field },
          ),
        );
      }
    }
  });
  return errors;
}

/** Ни один платёж не выпадает из кассы: даты входят в календарь, а сумма графика равна обязательству. */
function validatePayments(plan: Plan, obligationIndex: number): FieldError[] {
  const errors: FieldError[] = [];
  const obligation = plan.obligations[obligationIndex];
  const flexible = obligation.paymentKind === 'flexible';
  const path = `obligations.${obligationIndex}.${flexible ? 'requested' : 'schedule'}`;
  const calendar = plan.cash?.dates ?? [];
  const payments = flexible
    ? Object.entries(obligation.requested).map(([date, amount]) => ({
        date,
        amount,
        datePath: `${path}.${date}`,
        amountPath: `${path}.${date}`,
      }))
    : obligation.schedule.map((cell, index) => ({
        ...cell,
        datePath: `${path}.${index}.date`,
        amountPath: `${path}.${index}.amount`,
      }));

  for (const payment of payments) {
    if (isIsoDate(payment.date) && !calendar.includes(payment.date)) {
      errors.push(
        error(
          payment.datePath,
          `Даты платежа ${payment.date} нет в кассовом календаре, платёж не попадёт в расчёт. Проверьте дату.`,
        ),
      );
    }
    if (parseDecimal(payment.amount) < 0) {
      errors.push(error(payment.amountPath, 'Сумма платежа не может быть отрицательной.'));
    }
  }

  const parts = [obligation.volume, obligation.tariff, obligation.fixed].map(parseDecimal);
  const total = parts[0] * parts[1] + parts[2];
  const scheduled = sumNumbers(payments.map((payment) => payment.amount));
  if (Number.isFinite(total) && Math.abs(round(scheduled - total, 6)) > 0) {
    const name = obligation.basis || obligation.recipient || obligation.id;
    errors.push(
      error(
        path,
        `«${name}»: по датам указано ${toMoneyString(scheduled, 6)} млн, а обязательство составляет ${toMoneyString(total, 6)} млн. Суммы должны совпадать.`,
      ),
    );
  }
  return errors;
}

function validateCash(plan: Plan): FieldError[] {
  const errors: FieldError[] = [];
  if (!plan.cash) {
    return [error('cash', 'В кассовом примере нет календаря поступлений.')];
  }
  if (plan.cash.dates.length === 0) {
    errors.push(error('cash.dates', 'Добавьте хотя бы одну дату кассового плана.'));
  }
  if (plan.cash.dates.length !== plan.cash.cumulativeAvailable.length) {
    errors.push(
      error(
        'cash.cumulative_available',
        'Для каждой даты укажите накопленную доступную сумму.',
      ),
    );
  }
  plan.cash.cumulativeAvailable.forEach((value, index) => {
    if (!isNumeric(value)) {
      errors.push(
        error(
          `cash.cumulative_available.${index}`,
          `Заполните доступную сумму на ${plan.cash?.dates[index] ?? 'дату'}.`,
          { field: 'cumulativeAvailable' },
        ),
      );
    }
  });
  plan.obligations.forEach((obligation, obligationIndex) => {
    obligation.schedule.forEach((cell, cellIndex) => {
      if (!isIsoDate(cell.date)) {
        errors.push(
          error(
            `obligations.${obligationIndex}.schedule.${cellIndex}.date`,
            'Укажите дату платежа в формате ГГГГ-ММ-ДД.',
          ),
        );
      }
      if (!isNumeric(cell.amount)) {
        errors.push(
          error(
            `obligations.${obligationIndex}.schedule.${cellIndex}.amount`,
            'Заполните сумму платежа числом.',
          ),
        );
      }
    });
    if (obligation.paymentKind === 'flexible') {
      obligation.allowedDates.forEach((date, dateIndex) => {
        if (!isIsoDate(date)) {
          errors.push(
            error(
              `obligations.${obligationIndex}.allowed_dates.${dateIndex}`,
              'Укажите разрешённую дату в формате ГГГГ-ММ-ДД.',
            ),
          );
        }
      });
      for (const date of obligation.allowedDates) {
        if (!isNumeric(obligation.requested[date] ?? '')) {
          errors.push(
            error(
              `obligations.${obligationIndex}.requested.${date}`,
              `Заполните запрошенную сумму на ${date}.`,
            ),
          );
        }
      }
    }
    errors.push(...validatePayments(plan, obligationIndex));
  });
  return errors;
}

function validateProject(plan: Plan, projectIndex: number, scenarioCodes: string[]): FieldError[] {
  const errors: FieldError[] = [];
  const project = plan.projects[projectIndex];
  if (!project) return errors;
  const code = project.code || `project-${projectIndex}`;
  if (!project.code.trim()) {
    errors.push(
      error(`projects.${projectIndex}.code`, 'Укажите код проекта латинскими буквами.', {
        projectCode: project.code,
        field: 'code',
      }),
    );
  }
  if (plan.projects.some((entry, index) => index !== projectIndex && entry.code === project.code)) {
    errors.push(
      error(`projects.${projectIndex}.code`, `Код ${project.code} уже используется.`, {
        projectCode: project.code,
        field: 'code',
      }),
    );
  }
  if (!isNumeric(project.hours)) {
    errors.push(
      error(`projects.${projectIndex}.hours`, 'Укажите потребность в часах числом.', {
        projectCode: code,
        field: 'hours',
      }),
    );
  }
  if (!isNumeric(project.serviceIncrement)) {
    errors.push(
      error(
        `projects.${projectIndex}.service_increment`,
        'Укажите прирост услуги числом.',
        { projectCode: code, field: 'serviceIncrement' },
      ),
    );
  }
  if (isBlank(project.fundingSource)) {
    errors.push(
      error(
        `projects.${projectIndex}.funding_source`,
        `Укажите источник финансирования проекта ${code}. Без него заявка не считается разрешённой.`,
        { projectCode: code, field: 'fundingSource' },
      ),
    );
  }
  if (project.schedule.length === 0) {
    errors.push(
      error(
        `projects.${projectIndex}.schedule`,
        'Добавьте хотя бы одну долю оплаты по датам.',
        { projectCode: code, field: 'schedule' },
      ),
    );
  } else {
    const shares = project.schedule.map((cell) => parseDecimal(cell.sharePct));
    const sum = shares.reduce(
      (total, value) => total + (Number.isFinite(value) ? value : 0),
      0,
    );
    const hasInvalid = shares.some((value) => !Number.isFinite(value));
    if (hasInvalid || Math.abs(sum - 100) > 0.01) {
      errors.push(
        error(
          `projects.${projectIndex}.schedule`,
          `Сумма долей оплаты должна составлять 100 % (сейчас ${Math.round(sum * 100) / 100} %).`,
          { projectCode: code, field: 'schedule' },
        ),
      );
    }
    project.schedule.forEach((cell, cellIndex) => {
      if (shares[cellIndex] < 0) {
        errors.push(
          error(
            `projects.${projectIndex}.schedule.${cellIndex}.sharePct`,
            `Доля оплаты проекта ${code} не может быть отрицательной.`,
            { projectCode: code, field: 'schedule' },
          ),
        );
      }
      if (!isIsoDate(cell.date)) {
        errors.push(
          error(
            `projects.${projectIndex}.schedule.${cellIndex}.date`,
            'Укажите дату оплаты в формате ГГГГ-ММ-ДД.',
            { projectCode: code, field: 'schedule.date' },
          ),
        );
      }
    });
  }

  for (const scenarioCode of scenarioCodes) {
    const forecast = project.forecasts[scenarioCode];
    if (!forecast) {
      errors.push(
        error(
          `projects.${projectIndex}.gross_benefit.${scenarioCode}`,
          `Введите прогноз по проекту ${code} для сценария ${scenarioCode}.`,
          { projectCode: code, scenario: scenarioCode, field: 'gross_benefit' },
        ),
      );
      errors.push(
        error(
          `projects.${projectIndex}.cost.${scenarioCode}`,
          `Введите затраты по проекту ${code} для сценария ${scenarioCode}.`,
          { projectCode: code, scenario: scenarioCode, field: 'cost' },
        ),
      );
      continue;
    }
    if (!isNumeric(forecast.grossBenefit)) {
      errors.push(
        error(
          `projects.${projectIndex}.gross_benefit.${scenarioCode}`,
          `Введите прогноз по проекту ${code} для сценария ${scenarioCode}. Пустое значение не заменяется нулём.`,
          { projectCode: code, scenario: scenarioCode, field: 'gross_benefit' },
        ),
      );
    }
    if (!isNumeric(forecast.cost)) {
      errors.push(
        error(
          `projects.${projectIndex}.cost.${scenarioCode}`,
          `Введите затраты по проекту ${code} для сценария ${scenarioCode}.`,
          { projectCode: code, scenario: scenarioCode, field: 'cost' },
        ),
      );
    }
  }
  return errors;
}

export function validateForRun(plan: Plan, scenarioCodes: string[]): FieldError[] {
  const errors: FieldError[] = [];
  if (plan.kind === 'cash') {
    errors.push(...validateCash(plan));
    return errors;
  }
  if (!scenarioCodes.length) {
    errors.push(error('scenario_codes', 'Выберите хотя бы один сценарий для расчёта.'));
  }
  const uniqueCodes = Array.from(new Set(scenarioCodes));
  for (const code of uniqueCodes) {
    if (!plan.scenarios.some((scenario) => scenario.code === code)) {
      errors.push(
        error('scenario_codes', `Сценарий ${code} не найден в плане.`, { scenario: code }),
      );
    }
  }

  for (const scenarioCode of uniqueCodes) {
    errors.push(...validateBudgetScenario(plan, scenarioCode));
  }
  if (plan.discountRate !== undefined && (!isNumeric(plan.discountRate) || parseDecimal(plan.discountRate) < 0)) {
    errors.push(error('discountRate', 'Введите неотрицательную ставку дисконтирования.'));
  }
  const used = plan.resource.emergencyUsed;
  if (used !== undefined && (!/^\d+$/.test(used) || !Number.isSafeInteger(Number(used)))) {
    errors.push(error('resource.emergencyUsed', 'Укажите целое число часов от нуля.', { field: 'emergencyUsed' }));
  }
  if (!isNumeric(plan.service.base)) {
    errors.push(error('service.base', 'Укажите базовое значение услуги числом.'));
  }
  if (!isNumeric(plan.service.minimum)) {
    errors.push(error('service.minimum', 'Укажите минимум услуги числом.'));
  }
  if (!isIsoDate(plan.service.date)) {
    errors.push(error('service.date', 'Укажите дату оценки услуги.'));
  }
  for (const field of ['total', 'committed', 'emergencyReserved'] as const) {
    if (!isNumeric(plan.resource[field])) {
      errors.push(
        error(`resource.${field}`, 'Заполните мощность ресурса числом.', { field }),
      );
    }
  }
  plan.projects.forEach((_, index) => {
    errors.push(...validateProject(plan, index, uniqueCodes));
  });
  return errors;
}
