import type { Plan } from '../types';
import { buildBudgetPlan, buildCashPlan } from './planFixtures';

export type CaseView = 'overview' | 'result' | 'obligations' | 'projects' | 'history';

export interface CaseSeed {
  label: string;
  snapshot: Plan;
  scenarioCodes: string[];
}

export interface CaseFactPrefill {
  indicator: 'service' | 'effect';
  scenario: string;
  territory: string;
  date: string;
  value: string;
  source: string;
}

export interface CaseFocus {
  projectId?: string;
  scenario?: string;
}

export interface CaseDefinition {
  id: string;
  label: string;
  title: string;
  group: string;
  description: string;
  expected: string;
  snapshot: Plan;
  scenarioCodes: string[];
  seeds: CaseSeed[];
  autoRun: boolean;
  view: CaseView;
  hint?: string;
  focus?: CaseFocus;
  factPrefill?: CaseFactPrefill;
}

function withBudgetScenarioRate(plan: Plan, scenarioCode: string, ratePct: string): Plan {
  const next = structuredClone(plan);
  const scenario = next.scenarios.find((entry) => entry.code === scenarioCode);
  if (scenario) scenario.ratePct = ratePct;
  return next;
}

function baseBudgetCase(name: string, selectedScenarios: string[]): Plan {
  return buildBudgetPlan({
    name,
    selectedScenarios,
  });
}

const rate8Plan = (() => {
  const plan = baseBudgetCase('Бюджет 2027 — расчёт ставки', ['S1']);
  return plan;
})();

const rate10Plan = withBudgetScenarioRate(
  baseBudgetCase('Бюджет 2027 — расчёт ставки', ['S1']),
  'S1',
  '10',
);

const budgetPlan = baseBudgetCase('Бюджет 2027 — четыре сценария', ['S1', 'S2', 'S3', 'S4']);

const switchBPlan = (() => {
  const plan = structuredClone(budgetPlan);
  plan.name = 'Бюджет 2027 — выгода B в S4 равна 70';
  const projectB = plan.projects.find((project) => project.code === 'B');
  if (projectB) projectB.forecasts.S4.grossBenefit = '70';
  return plan;
})();

const minimum103Plan = (() => {
  const plan = structuredClone(budgetPlan);
  plan.name = 'Бюджет 2027 — минимум услуги 103';
  plan.service.minimum = '103';
  return plan;
})();

const hours5Plan = (() => {
  const plan = structuredClone(budgetPlan);
  plan.name = 'Бюджет 2027 — доступно 5 часов';
  plan.resource.total = '5';
  return plan;
})();

const missingValuePlan = (() => {
  const plan = structuredClone(budgetPlan);
  plan.name = 'Бюджет 2027 — пропущен прогноз A в S4';
  const projectA = plan.projects.find((project) => project.code === 'A');
  if (projectA && projectA.forecasts.S4) projectA.forecasts.S4.grossBenefit = '';
  return plan;
})();

const cashOkPlan = buildCashPlan();
const cashGapPlan = (() => {
  const plan = buildCashPlan();
  plan.name = 'Кассовый пример 2027 — касса на июнь 55 млн';
  if (plan.cash) {
    plan.cash.cumulativeAvailable = [...plan.cash.cumulativeAvailable];
    plan.cash.cumulativeAvailable[1] = '55';
  }
  return plan;
})();

const factPlan = (() => {
  const plan = structuredClone(budgetPlan);
  plan.name = 'Бюджет 2027 — факт по услуге A';
  return plan;
})();

export const CASES: CaseDefinition[] = [
  {
    id: 'rate_8',
    label: 'rate_8 — ставка 8 %',
    title: 'Ставка ЦБ 8 %',
    group: 'Первый показ',
    description:
      'Только сценарий S1. Ставка ЦБ 8 %, надбавка 2 п.п., пересмотр с 1 января. Проценты по займу 10, обязательства 9 800, лимит на проекты 150 млн.',
    expected: 'Лимит 150 млн; проценты 10; обязательства 9 800; включён только S1.',
    snapshot: rate8Plan,
    scenarioCodes: ['S1'],
    seeds: [],
    autoRun: true,
    view: 'overview',
  },
  {
    id: 'rate_10',
    label: 'rate_10 — ставка 10 %',
    title: 'Ставка ЦБ 10 %',
    group: 'Первый показ',
    description:
      'Ставка изменена с 8 до 10 % при прочих равных. В истории остаётся предыдущий расчёт со ставкой 8 %.',
    expected:
      'Лимит 150 → 148 млн; проценты 10 → 12; обязательства 9 800 → 9 802; виден предыдущий расчёт.',
    snapshot: rate10Plan,
    scenarioCodes: ['S1'],
    seeds: [
      {
        label: 'Предыдущий расчёт: ставка 8 %',
        snapshot: rate8Plan,
        scenarioCodes: ['S1'],
      },
    ],
    autoRun: true,
    view: 'overview',
  },
  {
    id: 'budget',
    label: 'budget — четыре сценария',
    title: 'Бюджет: четыре сценария и две заявки',
    group: 'Выбор проектов',
    description:
      'Включены S1–S4. Два неделимых проекта. Общий лимит равен минимуму из четырёх сценариев — 109 млн.',
    expected:
      'Лимиты 150 / 148 / 129 / 109; общий лимит 109; выбран A с худшим эффектом +8 млн; остатки S1 80, S4 39.',
    snapshot: budgetPlan,
    scenarioCodes: ['S1', 'S2', 'S3', 'S4'],
    seeds: [],
    autoRun: true,
    view: 'result',
  },
  {
    id: 'switch_b',
    label: 'switch_b — выгода B в S4 70',
    title: 'Смена победителя: выгода B в S4 70',
    group: 'Выбор проектов',
    description:
      'В копии расчёта выгода проекта B в сценарии S4 увеличена с 65 до 70 млн. Победителем становится B.',
    expected:
      'Выбран B с худшим эффектом +10 млн; A даёт +8; в истории доступны оба расчёта.',
    snapshot: switchBPlan,
    scenarioCodes: ['S1', 'S2', 'S3', 'S4'],
    seeds: [
      {
        label: 'Расчёт до изменения: выбран A',
        snapshot: budgetPlan,
        scenarioCodes: ['S1', 'S2', 'S3', 'S4'],
      },
    ],
    autoRun: true,
    view: 'result',
  },
  {
    id: 'minimum_103',
    label: 'minimum_103 — минимум 103',
    title: 'Минимум услуги 103 пациента',
    group: 'Выбор проектов',
    description:
      'Минимум услуги поднят с 100 до 103 пациентов. Одиночные заявки не достигают минимума, совместный набор нарушает лимит и мощность.',
    expected:
      'Статус no_feasible_plan; A — 102 пациента, B — 100; A+B — 112, но 130 > 109 млн и 10 > 8 часов; конкретные нарушения по всем вариантам.',
    snapshot: minimum103Plan,
    scenarioCodes: ['S1', 'S2', 'S3', 'S4'],
    seeds: [
      {
        label: 'Исходный расчёт: минимум 100',
        snapshot: budgetPlan,
        scenarioCodes: ['S1', 'S2', 'S3', 'S4'],
      },
    ],
    autoRun: true,
    view: 'result',
  },
  {
    id: 'hours_5',
    label: 'hours_5 — доступно 5 часов',
    title: 'Доступная мощность 5 часов',
    group: 'Выбор проектов',
    description:
      'Общая мощность снижена с 8 до 5 часов. Проект A требует 6 часов и исключается, проект B требует 4 часа и проходит.',
    expected:
      'A отклонён по мощности; выбран B с худшим эффектом +5 млн; совместный набор требует 10 часов.',
    snapshot: hours5Plan,
    scenarioCodes: ['S1', 'S2', 'S3', 'S4'],
    seeds: [
      {
        label: 'Исходный расчёт: доступно 8 часов',
        snapshot: budgetPlan,
        scenarioCodes: ['S1', 'S2', 'S3', 'S4'],
      },
    ],
    autoRun: true,
    view: 'result',
  },
  {
    id: 'cash_ok',
    label: 'cash_ok — касса 30 / 90 / 190',
    title: 'Кассовый пример: обязательства 190 млн',
    group: 'Кассовый календарь',
    description:
      'Отдельный фрагмент обязательств на 190 млн. Доступно 30, 90 и 190 млн. Гибкая строка: заявка 40 млн в июне и 20 млн в декабре, допустимый график — по 30 млн в июне и декабре.',
    expected:
      'Статус ok; гибкие выплаты 0 / 30 / 30; накопленные выплаты 30 / 90 / 190; итог за год 190 млн.',
    snapshot: cashOkPlan,
    scenarioCodes: ['S1'],
    seeds: [],
    autoRun: true,
    view: 'obligations',
  },
  {
    id: 'cash_gap',
    label: 'cash_gap — касса на июнь 55',
    title: 'Кассовый разрыв к 30 июня',
    group: 'Кассовый календарь',
    description:
      'Доступная к 30 июня сумма снижена с 90 до 55 млн. Договор № 1 требует 60 млн с начала года, поэтому разрыв 5 млн возникает до выбора проектов.',
    expected:
      'Статус cash_gap; дата 2027-06-30; требуется 60, доступно 55, разрыв 5; правило alpha_cash; отбор остановлен, июньская строка выделена.',
    snapshot: cashGapPlan,
    scenarioCodes: ['S1'],
    seeds: [
      {
        label: 'Исходный кассовый расчёт: доступно 90',
        snapshot: cashOkPlan,
        scenarioCodes: ['S1'],
      },
    ],
    autoRun: true,
    view: 'obligations',
  },
  {
    id: 'missing_value',
    label: 'missing_value — пустой прогноз A в S4',
    title: 'Пропущенный прогноз проекта A в S4',
    group: 'Ошибки и факты',
    description:
      'В сценарии S4 у проекта A пустая денежная выгода. Пустое значение нельзя подменять нулём: сервер должен вернуть 422 и путь к полю.',
    expected:
      'HTTP 422; путь projects.0.gross_benefit.S4; пояснение у поля; расчёт не создаётся.',
    snapshot: missingValuePlan,
    scenarioCodes: ['S1', 'S2', 'S3', 'S4'],
    seeds: [],
    autoRun: false,
    view: 'projects',
    hint: 'Прогноз проекта A для сценария S4 не заполнен. Пустое значение не заменяется нулём.',
    focus: { projectId: 'project-a', scenario: 'S4' },
  },
  {
    id: 'fact',
    label: 'fact — факт 99 при прогнозе 102',
    title: 'Факт по услуге: 99 пациентов',
    group: 'Ошибки и факты',
    description:
      'После расчёта с проектом A вводится факт 99 пациентов при прогнозе 102. Отклонение — −3, исходный прогноз сохраняется.',
    expected:
      'Прогноз 102; факт 99; отклонение −3; факт и исходный прогноз видны после обновления.',
    snapshot: factPlan,
    scenarioCodes: ['S1', 'S2', 'S3', 'S4'],
    seeds: [],
    autoRun: true,
    view: 'history',
    factPrefill: {
      indicator: 'service',
      scenario: 'S1',
      territory: 'Северная провинция',
      date: '2028-06-30',
      value: '99',
      source: 'Реестр медицинских наблюдений',
    },
  },
];

export const CASE_GROUPS = ['Первый показ', 'Выбор проектов', 'Кассовый календарь', 'Ошибки и факты'];

export function getCase(id: string): CaseDefinition | undefined {
  return CASES.find((entry) => entry.id === id);
}
