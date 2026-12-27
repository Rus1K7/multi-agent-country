import type { Comparison, Condition, SensitivityRow, Threshold, VersionChange } from '../api/exchangeClient';
import { agencyName, choiceText, dayText, describeGap, describeViolation, fieldValue, signed } from './exchange';
import { formatNumber } from './money';

const EDITS: Record<string, string> = {
  'project.hours': 'часы проекта',
  'project.savings': 'экономия проекта',
  'project.nominal_cost': 'смета проекта',
  'project.additional_income': 'доход от проекта',
  'project.volume': 'запуск частями, проект',
  'scenario.limit': 'лимит в сценарии',
  'resource.total': 'рабочие часы',
  'cash.limit': 'касса к сроку',
  'subsidy.terms': 'условия субсидии',
  'fund.share_pct': 'доля дохода фонда',
  'fund.ceiling': 'потолок перевода из фонда',
  'fund.approved': 'утверждённый перевод из фонда',
  'reserve.coverage_pct': 'покрытие резерва',
  'reserve.approved': 'утверждённая сумма резерва',
  'reserve.extra': 'помощь сверх резерва',
  'obligation.new': 'новое обязательство',
  'obligation.terms': 'условия обязательства',
  'debt.fixings': 'даты пересмотра купона',
  'debt.balance_limit': 'предел долга',
  'debt.borrowing_limit': 'предел новых займов',
  'debt.service_pct': 'предел выплат по долгу',
  'credit.base': 'база кредита подрядчика, проект',
  'credit.agreed_pct': 'процент в договоре подрядчика, проект',
  'credit.index_pct': 'процент по кредиту подрядчика, проект',
  'credit.pass_pct': 'доля роста процентов в цене, проект',
  'credit.from': 'дата пересмотра цены, проект',
};

/** Код нужен, если таких объектов в плане несколько. */
const NAMED = ['project', 'scenario', 'subsidy', 'obligation', 'credit'];

export function describeChange(change: VersionChange): string {
  const start = `Версия ${change.revision}, ${agencyName(change.agency)}: `;
  if (change.kind === 'facts') return `${start}обновлены сведения ведомства.`;
  if (change.kind === 'import') return `${start}загружена книга доходов № ${change.import_id}.`;
  const [kind, code = ''] = (change.object ?? '').split(':');
  const name = EDITS[`${kind}.${change.field}`] ?? `${change.object}, ${change.field}`;
  const about = kind === 'cash' ? ` ${dayText(code)}` : NAMED.includes(kind) ? ` ${code}` : '';
  const value = change.value === null ? ' — убрано'
    : ['string', 'number'].includes(typeof change.value) ? ` — ${valueText(String(change.value))}` : '';
  return `${start}${name}${about}${value}.`;
}

function valueText(value: string): string {
  return /^-?\d+(\.\d+)?$/.test(value) ? formatNumber(value) : fieldValue(value);
}

const CONDITIONS: Record<string, string> = {
  limit: 'Лимит на проекты, млн',
  cash: 'Касса, млн',
  staff: 'Свободные рабочие часы',
  cost: 'Цена, млн',
  income: 'Доход, млн',
  savings: 'Экономия, млн',
  hours: 'Часы',
  admission: 'Допуск ведомств',
  source: 'Источник денег',
  volume_min: 'Наименьшая часть проекта, %',
  volume_step: 'Шаг объёма, %',
  expected: 'Ожидаемый прирост',
  guaranteed: 'Гарантированный прирост',
  goal_base: 'Уровень сейчас',
  goal_minimum: 'Обязательный минимум',
  goal_target: 'Цель',
  goal_weight: 'Вес цели',
  pair: 'Совместный выбор',
};

/** «Проект D: Цена, млн, S2». Цели называет паспорт показателя. */
export function conditionName(row: Condition, goals: Record<string, string>): string {
  const place = row.subject === null ? '' : row.code === 'cash' ? dayText(row.subject)
    : row.code === 'pair' ? row.subject.replace('+', ' и ') : `проект ${row.subject}`;
  return [CONDITIONS[row.code] ?? row.code, place, row.goal ? (goals[row.goal] ?? row.goal) : '', row.scenario ?? '']
    .filter(Boolean).join(' · ');
}

export function conditionValue(row: Condition, side: 'base' | 'other'): string {
  const value = row[side];
  if (value === null) return row.code === 'pair' ? 'разрешён' : '—';
  if (row.code === 'pair') return value === 'denied' ? 'запрещён' : 'не проверен';
  return valueText(value);
}

/** Главный ответ сравнения: сменился ли выбор и почему. */
export function describeOutcome(data: Comparison): string {
  const before = data.versions.find((row) => row.revision === data.base)?.run;
  const after = data.versions.find((row) => row.revision === data.other)?.run;
  if (!before || !after) return '';
  const was = choiceText(before.chosen, before.volumes) || 'без проектов';
  const now = choiceText(after.chosen, after.volumes) || 'без проектов';
  if (after.gap) return `Был выбран набор ${was}. Теперь отбор остановлен. ${describeGap(after.gap)}`;
  if (before.gap) return `Раньше отбор был остановлен. Теперь выбран набор ${now}.`;
  const effects = before.effect && after.effect
    ? ` Худший эффект: ${signed(before.effect)} млн, стал ${signed(after.effect)} млн.` : '';
  if (was === now) return `Выбор прежний: ${was}.${effects}`;
  const old = data.sets?.find((row) => row.base?.chosen)?.other;
  const why = !old ? ''
    : old.feasible ? ` Прежний набор по новым условиям возможен, но даёт ${signed(old.effect)} млн.`
      : ` Прежний набор больше не проходит. ${old.violations.map(describeViolation).join('. ')}.`;
  return `Выбор сменился: был ${was}, стал ${now}.${effects}${why}`;
}

export const BALANCE_ROWS: Record<string, string> = {
  opening: 'остаток',
  income: 'доходы',
  fund: 'перевод из фонда',
  borrowing: 'займы',
  contribution: 'взнос в фонд',
  manual: 'ручная поправка',
  obligations: 'обязательные выплаты',
  idle: 'целевые деньги без договоров',
  reserve: 'чрезвычайный резерв',
  extra: 'помощь сверх резерва',
  subsidies: 'субсидии',
};

const ROWS: Record<string, string> = {
  cost: 'Цена проекта',
  gain: 'Выгода казны от проекта',
  hours: 'Часы проекта',
  credit: 'Процент по кредиту подрядчика, проект',
  limit: 'Лимит на проекты',
  cash: 'Касса к',
  staff: 'Свободные рабочие часы',
};

const UNITS: Record<string, string> = { mln: 'млн', hours: 'ч', percent: '%' };

export function sensitivityName(row: SensitivityRow): string {
  if (row.code === 'minimum') return `Обязательный минимум: ${row.title ?? row.subject}`;
  const subject = row.subject && row.code === 'cash' ? dayText(row.subject) : row.subject;
  return [ROWS[row.code] ?? row.code, subject].filter(Boolean).join(' ');
}

export function withUnit(value: string, unit: string): string {
  return `${formatNumber(value)} ${UNITS[unit] ?? unit}`;
}

/** «от 41,81 до 62,8 млн»: где выбор остаётся прежним. */
export function holdsText(row: SensitivityRow): string {
  const low = row.down.changes === null ? '' : `от ${formatNumber(row.down.holds)}`;
  const high = row.up.changes === null ? '' : `до ${formatNumber(row.up.holds)}`;
  return `${[low, high].filter(Boolean).join(' ')} ${UNITS[row.unit] ?? row.unit}`;
}

/** Что произойдёт за порогом. */
export function describeThreshold(threshold: Threshold): string | null {
  if (threshold.changes === null) return threshold.checked === null ? 'порог не доказан' : null;
  const next = threshold.chosen?.length ? choiceText(threshold.chosen, threshold.volumes)
    : threshold.effect ? 'без проектов' : 'допустимого набора нет';
  const at = formatNumber(threshold.changes);
  if (!threshold.tied) return `${at}: ${next}`;
  const tie = `${at}: ничья ${threshold.tied.map((set) => set.join(' + ') || 'без проектов').join(' и ')}`;
  return threshold.chosen?.length ? `${tie}, дальше ${next}` : tie;
}

export function matters(row: SensitivityRow): boolean {
  return [row.down, row.up].some((side) => side.changes !== null || side.checked === null);
}

/** Насколько близок порог, в долях нынешнего значения. Сначала показываем самые тонкие места. */
export function closeness(row: SensitivityRow): number {
  const size = Math.max(Math.abs(Number(row.value)), Number(row.step));
  return Math.min(...[row.down, row.up].map((side) =>
    side.changes === null ? Number.POSITIVE_INFINITY : Math.abs(Number(side.holds) - Number(row.value)) / size));
}
