import type {
  CashPlan,
  Forecast,
  IncomeItem,
  Obligation,
  Plan,
  Project,
  Scenario,
} from '../types';
import { parseDecimal, round, toMoneyString } from '../lib/money';

export const BASE_INCOME_WITHOUT_PROFIT = '6810';
export const BASE_INCOME_OTHER = [
  { id: 'customs', name: 'Таможенные пошлины', amount: '600' },
  { id: 'rent-interest', name: 'Аренда и проценты', amount: '350' },
  { id: 'dividends', name: 'Дивиденды', amount: '400' },
  { id: 'rent', name: 'Рента', amount: '800' },
  { id: 'paid-services', name: 'Платные услуги', amount: '300' },
  { id: 'duties', name: 'Пошлины и сборы', amount: '200' },
  { id: 'fines', name: 'Штрафы и прочие доходы', amount: '100' },
  { id: 'grants', name: 'Гранты', amount: '100' },
];

export function incomeItems(profitBase: string): IncomeItem[] {
  return [
    {
      id: 'taxes',
      name: 'Налоги (без налога на прибыль)',
      kind: 'fixed',
      amount: BASE_INCOME_WITHOUT_PROFIT,
      note: 'В базовом примере налоги 7 000, из них 190 — налог на прибыль.',
    },
    {
      id: 'profit-tax',
      name: 'Налог на прибыль',
      kind: 'profit_tax',
      base: profitBase,
      ratePct: '20',
      collectionPct: '95',
      note: 'Прибыль × ставка × собираемость. База 1 000 даёт 190.',
    },
    ...BASE_INCOME_OTHER.map((item) => ({
      id: item.id,
      name: item.name,
      kind: 'fixed' as const,
      amount: item.amount,
    })),
  ];
}

function obligation(
  id: string,
  recipient: string,
  agency: string,
  basis: string,
  amount: { volume: string; tariff: string; fixed: string },
  note?: string,
): Obligation {
  const total = round(
    (parseDecimal(amount.volume) || 0) * (parseDecimal(amount.tariff) || 0) +
      (parseDecimal(amount.fixed) || 0),
    2,
  );
  return {
    id,
    recipient,
    agency,
    territory: 'Все территории',
    basis,
    volume: amount.volume,
    tariff: amount.tariff,
    fixed: amount.fixed,
    category: 'current',
    paymentKind: 'fixed',
    schedule: [{ date: '2027-12-31', amount: toMoneyString(total) }],
    allowedDates: [],
    requested: {},
    note,
  };
}

export const BUDGET_OBLIGATIONS: Obligation[] = [
  obligation(
    'obl-salaries',
    'Работники бюджетной сферы',
    'Минтруд',
    'Штатное расписание 2027',
    { volume: '35000', tariff: '0.1', fixed: '0' },
    '35 000 ставок × 0,1 млн. Зарплаты и взносы.',
  ),
  obligation(
    'obl-institutions',
    'Подведомственные учреждения',
    'Минздрав',
    'Содержание сети учреждений',
    { volume: '250', tariff: '10', fixed: '0' },
    '250 учреждений × 10 млн на содержание.',
  ),
  obligation(
    'obl-contracts',
    'Действующие контракты',
    'Минстрой',
    'Реестр контрактов',
    { volume: '100', tariff: '20', fixed: '0' },
    'Ранее принятые обязательства по контрактам.',
  ),
  obligation(
    'obl-pensions',
    'Пенсионеры и льготники',
    'Социальный фонд',
    'Социальные выплаты',
    { volume: '1', tariff: '1000', fixed: '0' },
  ),
  obligation(
    'obl-other',
    'Прочие получатели',
    'Минфин',
    'Прочие расходы',
    { volume: '1', tariff: '0', fixed: '710' },
  ),
  {
    ...obligation(
      'obl-debt',
      'Держатели облигаций',
      'Минфин',
      'График погашения государственного займа',
      { volume: '1', tariff: '0', fixed: '80' },
    ),
    category: 'debt',
    note: 'Погашение основного долга не входит в текущие выплаты.',
  },
];

function forecast(
  date: string,
  grossBenefit: string,
  cost: string,
  source: string,
  assumptions: string,
): Forecast {
  return { date, grossBenefit, cost, source, assumptions };
}

const SHARED_ASSUMPTIONS =
  'Ставка дисконтирования 0 %. Цена оплачивается сразу, выгода поступает через год.';

export const BUDGET_PROJECTS: Project[] = [
  {
    id: 'project-a',
    code: 'A',
    name: 'Наблюдение после выписки',
    agency: 'Минздрав',
    program: 'Национальная программа наблюдения',
    territory: 'Северная провинция',
    executor: 'Городская клиническая больница № 1',
    budgetArticle: 'Здравоохранение / профилактика повторных госпитализаций',
    fundingSource: 'Фонд развития здравоохранения',
    schedule: [{ date: '2027-01-15', sharePct: '100' }],
    hours: '6',
    serviceIncrement: '12',
    forecasts: {
      S1: forecast('2028-12-31', '84', '70', 'Пилот Минздрава, 2026', SHARED_ASSUMPTIONS),
      S2: forecast('2028-12-31', '82', '70', 'Пилот Минздрава, 2026', SHARED_ASSUMPTIONS),
      S3: forecast('2028-12-31', '80', '70', 'Пилот Минздрава, 2026', SHARED_ASSUMPTIONS),
      S4: forecast('2028-12-31', '78', '70', 'Пилот Минздрава, 2026', SHARED_ASSUMPTIONS),
    },
  },
  {
    id: 'project-b',
    code: 'B',
    name: 'Внедрение медицинской разработки',
    agency: 'Миннауки',
    program: 'Коммерциализация разработок',
    territory: 'Северная провинция',
    executor: 'Научный центр биомедицины',
    budgetArticle: 'Наука / внедрение разработок',
    fundingSource: 'Фонд научно-технического развития',
    schedule: [{ date: '2027-02-01', sharePct: '100' }],
    hours: '4',
    serviceIncrement: '10',
    forecasts: {
      S1: forecast('2028-12-31', '80', '60', 'Паспорт проекта Миннауки', SHARED_ASSUMPTIONS),
      S2: forecast('2028-12-31', '76', '60', 'Паспорт проекта Миннауки', SHARED_ASSUMPTIONS),
      S3: forecast('2028-12-31', '72', '60', 'Паспорт проекта Миннауки', SHARED_ASSUMPTIONS),
      S4: forecast('2028-12-31', '65', '60', 'Паспорт проекта Миннауки', SHARED_ASSUMPTIONS),
    },
  },
];

function scenario(params: {
  code: string;
  label: string;
  description: string;
  ratePct: string;
  profitBase: string;
  fundTransfer: string;
}): Scenario {
  return {
    code: params.code,
    label: params.label,
    description: params.description,
    ratePct: params.ratePct,
    previousRatePct: '8',
    marginPp: '2',
    reviewDate: '2027-01-01',
    incomes: incomeItems(params.profitBase),
    fundTransfer: params.fundTransfer,
    carryover: '100',
    newLoans: '80',
    fundContribution: '30',
    withholding: '20',
    reserve: '50',
    extraAid: '0',
    debt: '100',
  };
}

export function buildBudgetPlan(options?: {
  id?: string;
  name?: string;
  selectedScenarios?: string[];
}): Plan {
  return {
    id: options?.id ?? 'budget',
    year: '2027',
    name: options?.name ?? 'Бюджет 2027 — учебный пример',
    revision: 1,
    updatedAt: new Date().toISOString(),
    kind: 'budget',
    selectedScenarios: options?.selectedScenarios ?? ['S1', 'S2', 'S3', 'S4'],
    scenarios: [
      scenario({
        code: 'S1',
        label: 'Базовые условия',
        description: 'Ставка ЦБ 8 %, прибыль 1 000, перевод из фонда 20.',
        ratePct: '8',
        profitBase: '1000',
        fundTransfer: '20',
      }),
      scenario({
        code: 'S2',
        label: 'С января ставка ЦБ 10 %',
        description: 'Ставка выросла с 8 до 10 %, остальные условия базовые.',
        ratePct: '10',
        profitBase: '1000',
        fundTransfer: '20',
      }),
      scenario({
        code: 'S3',
        label: 'Прибыль снизилась до 900',
        description: 'К условиям S2 добавлено снижение налоговой базы.',
        ratePct: '10',
        profitBase: '900',
        fundTransfer: '20',
      }),
      scenario({
        code: 'S4',
        label: 'Перевод из фонда равен нулю',
        description: 'К условиям S3 добавлено отсутствие перевода из инвестиционного фонда.',
        ratePct: '10',
        profitBase: '900',
        fundTransfer: '0',
      }),
    ],
    service: {
      name: 'Наблюдение после выписки',
      unit: 'пациентов',
      territory: 'Северная провинция',
      date: '2028-12-31',
      base: '90',
      minimum: '100',
      target: '112',
      weight: '1',
    },
    resource: {
      name: 'Часы профильных специалистов',
      unit: 'ч',
      territory: 'Северная провинция',
      period: '2027',
      total: '8',
      committed: '0',
      emergencyReserved: '0',
    },
    projects: structuredClone(BUDGET_PROJECTS),
    obligations: structuredClone(BUDGET_OBLIGATIONS),
  };
}

export function buildCashPlan(options?: { id?: string; name?: string }): Plan {
  const cash: CashPlan = {
    dates: ['2027-03-31', '2027-06-30', '2027-12-31'],
    cumulativeAvailable: ['30', '90', '190'],
  };
  const obligations: Obligation[] = [
    {
      id: 'cash-contract-1',
      recipient: 'Подрядчик по договору № 1',
      agency: 'Минздрав',
      territory: 'Северная провинция',
      basis: 'Договор № 1 от 12.01.2027',
      volume: '1',
      tariff: '0',
      fixed: '120',
      category: 'current',
      paymentKind: 'fixed',
      schedule: [
        { date: '2027-03-31', amount: '30' },
        { date: '2027-06-30', amount: '30' },
        { date: '2027-12-31', amount: '60' },
      ],
      allowedDates: [],
      requested: {},
      note: 'Фиксированный график: 30 — март, 30 — июнь, 60 — декабрь.',
    },
    {
      id: 'cash-contract-2',
      recipient: 'Подрядчик по договору № 2',
      agency: 'Минздрав',
      territory: 'Северная провинция',
      basis: 'Договор № 2 от 20.02.2027',
      volume: '1',
      tariff: '0',
      fixed: '60',
      category: 'current',
      paymentKind: 'flexible',
      schedule: [],
      allowedDates: ['2027-06-30', '2027-12-31'],
      requested: { '2027-06-30': '40', '2027-12-31': '20' },
      note: 'Гибкая выплата: разрешено перераспределять между июнем и декабрём.',
    },
    {
      id: 'cash-interest',
      recipient: 'Держатели облигаций',
      agency: 'Минфин',
      territory: 'Все территории',
      basis: 'Купонный доход по государственному займу',
      volume: '1',
      tariff: '0',
      fixed: '10',
      category: 'current',
      paymentKind: 'interest',
      schedule: [{ date: '2027-12-31', amount: '10' }],
      allowedDates: [],
      requested: {},
      note: 'Проценты за период: 10 млн в декабре.',
    },
  ];

  return {
    id: options?.id ?? 'cash',
    year: '2027',
    name: options?.name ?? 'Кассовый пример 2027 — обязательства 190 млн',
    revision: 1,
    updatedAt: new Date().toISOString(),
    kind: 'cash',
    selectedScenarios: ['S1'],
    scenarios: [
      {
        code: 'S1',
        label: 'Кассовый пример',
        description: 'Отдельный фрагмент обязательств на 190 млн. Показаны только выплаты и кассовый календарь.',
        ratePct: '0',
        previousRatePct: '0',
        marginPp: '0',
        reviewDate: '2027-01-01',
        incomes: [],
        fundTransfer: '0',
        carryover: '0',
        newLoans: '0',
        fundContribution: '0',
        withholding: '0',
        reserve: '0',
        extraAid: '0',
        debt: '0',
      },
    ],
    service: {
      name: 'Кассовый пример',
      unit: '',
      territory: 'Северная провинция',
      date: '2027-12-31',
      base: '0',
      minimum: '0',
      target: '0',
      weight: '0',
    },
    resource: {
      name: 'Ресурсы не заданы',
      unit: 'ч',
      territory: 'Северная провинция',
      period: '2027',
      total: '0',
      committed: '0',
      emergencyReserved: '0',
    },
    projects: [],
    obligations,
    cash,
  };
}
