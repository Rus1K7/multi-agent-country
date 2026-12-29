import type { FundResult, JournalEntry, Need, ReserveResult, RunSummary, SubsidyResult, Violation, Volumes } from '../api/exchangeClient';
import { formatNumber } from './money';

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export const AGENCIES: Record<string, string> = {
  HEALTH: 'Минздрав',
  SCIENCE: 'Миннауки',
  FINANCE: 'Минфин',
  EDU: 'Минобр',
  LABOUR: 'Минтруд',
  TREASURY: 'Казначейство',
  COURTS: 'Судебный департамент',
  NORTH: 'Администрация Севера',
  SOUTH: 'Администрация Юга',
  FUND: 'Инвестиционный фонд',
  EMERGENCY: 'Служба ЧС',
  BANK: 'Центральный банк',
  CONTROL: 'Финконтроль',
  GOVERNMENT: 'Правительство',
  PARLIAMENT: 'Парламент',
  TRANSPORT: 'Минтранс', DUMA:'Государственная Дума', SENATE:'Совет Федерации',
  SYSTEM: 'Система',
};

export const STATUSES: Record<string, { label: string; tone: Tone; hint: string }> = {
  created: { label: 'Создан', tone: 'neutral', hint: 'Процесс ещё не начат.' },
  collecting: { label: 'Собираем сведения', tone: 'info', hint: 'Агенты обмениваются сообщениями.' },
  calculating: { label: 'Идёт расчёт', tone: 'info', hint: 'Минфин сравнивает наборы проектов.' },
  waiting: {
    label: 'Ждём ответа',
    tone: 'warning',
    hint: 'Не все сведения подтверждены. Предварительный вариант утвердить нельзя.',
  },
  review: { label: 'Готово к проверке', tone: 'success', hint: 'Все обязательные ответы получены.' },
  government_approved: { label: 'Согласован правительством', tone: 'info', hint: 'Пределы должен утвердить парламент.' },
  limits_approved: { label: 'Пределы утверждены', tone: 'info', hint: 'Роспись подписывает руководитель Минфина.' },
  signed: { label: 'Роспись подписана', tone: 'success', hint: 'Казначейство может открыть финансирование.' },
  execution: { label: 'Исполняется', tone: 'success', hint: 'Финансирование открыто по действующей росписи.' },
  returned: { label: 'Возвращён', tone: 'warning', hint: 'Нужна новая версия плана.' },
  superseded: {
    label: 'План изменён',
    tone: 'neutral',
    hint: 'Процесс относится к прежней версии плана и больше ничего не решает.',
  },
  failed: { label: 'Остановлен', tone: 'danger', hint: 'Процесс остановлен из-за ошибки.' },
};

/** Больше не изменится. «Готово к проверке» сюда не входит: ведомство может исправить ответ. */
export const FINISHED = ['returned', 'superseded', 'failed'];

/** Ступени утверждения в том порядке, в каком их проходит план. */
export const STEPS: Array<{ code: string; title: string; agency: string }> = [
  { code: 'control', title: 'Проверка финконтроля', agency: 'CONTROL' },
  { code: 'government', title: 'Согласование правительства', agency: 'GOVERNMENT' },
  { code: 'parliament', title: 'Утверждение пределов парламентом', agency: 'PARLIAMENT' },
  { code: 'signature', title: 'Подпись руководителя Минфина', agency: 'FINANCE' },
  { code: 'financing', title: 'Открытие финансирования', agency: 'TREASURY' },
];

const MESSAGES: Record<string, string> = {
  'process.started': 'согласование начато',
  'risk.detected': 'обнаружен риск по проекту',
  'capacity.request':'запрос рейсов', 'capacity.response':'подтверждение рейсов',
  'guarantee.request': 'запрос гарантии',
  'guarantee.response': 'ответ о гарантии',
  'guarantee.unknown': 'подтверждения пока нет',
  'admission.decision': 'решение о допуске',
  'evidence.recorded': 'сотрудник внёс подтверждение',
  'project.submitted': 'заявка принята к отбору',
  'resource.check': 'проверка мощности',
  'overlap.suspected': 'возможно пересечение групп',
  'source.request': 'запрос по источнику',
  'source.decision': 'решение по источнику',
  'source.unknown': 'перечня целей пока нет',
  'overlap.request': 'запрос о пересечении группы',
  'overlap.response': 'ответ о пересечении группы',
  'overlap.unknown': 'группа ещё не сверена',
  'joint.decision': 'решение о совместном выборе',
  'readiness.decision': 'решение о готовности',
  'supply.check': 'проверка поставки',
  'dispute.statistics': 'сводка споров о поставках',
  'supply.request': 'вопрос о сроке поставки',
  'supply.response': 'срок поставки подтверждён',
  'supply.unknown': 'срока поставки пока нет',
  'supply.decision': 'решение о сроке поставки',
  'acceptance.check': 'проверка приёмки',
  'acceptance.report': 'итог приёмки',
  'subsidy.check': 'проверка субсидии',
  'cofinancing.request': 'запрос доли региона',
  'cofinancing.response': 'доля региона подтверждена',
  'cofinancing.unknown': 'доля региона пока не подтверждена',
  'subsidy.decision': 'решение по субсидии',
  'fund.check': 'проверка перевода из фонда',
  'fund.report': 'отчёт о капитале фонда',
  'emergency.check': 'проверка чрезвычайного резерва',
  'emergency.report': 'отчёт о потерях и требованиях',
  'cash.check': 'проверка денег к сроку',
  'cash.decision': 'решение о деньгах к сроку',
  'rate.check': 'проверка ставки ЦБ',
  'rate.report': 'решение о ключевой ставке',
};

const IGNORED: Record<string, string> = {
  duplicate: 'Повтор сообщения. Второй раз не обрабатывается.',
  stale: 'Сообщение по прежней версии плана. На решение не влияет.',
  expired: 'Срок действия сообщения истёк. На решение не влияет.',
  old_fact: 'Пришёл более старый факт. Действует последний.',
  unlinked: 'Ответ не относится ни к одному запросу.',
};

/** Решения, которых ждёт отбор. */
export const NEEDS: Record<string, string> = {
  admission: 'медицинский допуск',
  readiness: 'готовность',
  source: 'источник',
  joint_choice: 'совместный выбор',
  supply: 'срок поставки',
  cofinancing: 'доля региона',
  fund: 'сведения о капитале',
  reserve: 'сведения о потерях',
  reserve_approval: 'утверждённая сумма',
  cash: 'остаток денег',
  rate: 'решение ЦБ',
};

/** Деньги вне отбора приходят с кодом вместо проекта. */
const SUBJECTS: Record<string, string> = {
  FUND: 'инвестиционный фонд',
  RESERVE: 'чрезвычайный резерв',
  RATE: 'ключевая ставка',
};

const CASH = 'CASH-';

export function dayText(date: string): string {
  return date.split('-').reverse().join('.');
}

export function subjectName(code: string): string {
  if (code.startsWith(CASH)) return `деньги к ${dayText(code.slice(CASH.length))}`;
  return SUBJECTS[code] ?? code;
}

export function isProject(code: string): boolean {
  return subjectName(code) === code && !code.startsWith('SUB-');
}

export function needText(need: Need): string {
  const kind = NEEDS[need.kind] ?? need.kind;
  const name = subjectName(need.subject);
  return name === need.subject ? `${kind} ${name}` : `${kind} (${name})`;
}

export const REACTIONS: Record<string, { label: string; tone: Tone }> = {
  observe: { label: 'Наблюдать', tone: 'success' },
  act: { label: 'Нужна мера', tone: 'warning' },
  escalate: { label: 'Эскалация', tone: 'danger' },
  not_assessed: { label: 'Не оценён', tone: 'neutral' },
};

export const NEXT_STEPS: Record<string, string> = {
  review_on_date: 'Пересмотреть в срок.',
  apply_measure: 'Выполнить меру в срок.',
  escalate: 'Передать руководителю.',
  request_range: 'Вероятность неизвестна. Укажите возможный ущерб хотя бы для двух сценариев.',
  approve_reserve: 'Ущерб указан. Величину резерва должны утвердить отдельно.',
};

const REFUSALS: Record<string, string> = {
  forbidden_field: 'в сообщении есть поле, которое нельзя передавать',
  no_grant: 'обмен не разрешён',
  invalid_message: 'сообщение не соответствует контракту',
};

export function agencyName(code: string | undefined): string {
  return code ? (AGENCIES[code] ?? code) : '—';
}

export interface EntryText {
  title: string;
  text?: string;
  tone: Tone;
}

/** Запись журнала словами. Причины и числа приходят с сервера. */
export function messageName(type: string | undefined): string {
  return MESSAGES[type ?? ''] ?? type ?? 'сообщение';
}

export function describeEntry(entry: JournalEntry): EntryText {
  const route = `${agencyName(entry.sender)} → ${agencyName(entry.recipient)}`;
  const message = messageName(entry.type);
  switch (entry.kind) {
    case 'delivered':
      return { title: `${route}: ${message}`, tone: 'info' };
    case 'rule':
      return {
        title: `${agencyName(entry.agency)}, правило ${entry.rule}`,
        text: entry.explanation,
        tone: 'neutral',
      };
    case 'run':
      return {
        title: `Расчёт № ${entry.run_id}: ${entry.chosen?.length ? entry.chosen.join(' + ') : 'нет набора'}`,
        text: entry.effect
          ? `Худший эффект ${signed(entry.effect)} млн.${entry.preliminary ? ' Предварительно, не для утверждения.' : ''}`
          : undefined,
        tone: entry.preliminary ? 'warning' : 'success',
      };
    case 'rejected':
      return {
        title: `Сообщение отклонено до доставки: ${message}`,
        text: `Причина: ${REFUSALS[entry.code ?? ''] ?? 'нарушены правила обмена'}.`,
        tone: 'danger',
      };
    case 'retry':
      return { title: `${route}: запрос повторён`, text: 'Ответа в срок не было.', tone: 'warning' };
    case 'escalated':
      if (entry.reason === 'rule_review')
        return { title: 'Нужна проверка Финконтроля', text: 'Решение приостановлено.', tone: 'warning' };
      return entry.reason === 'rule_conflict'
        ? { title: 'Правила противоречат друг другу', text: 'Решение передано контролёру.', tone: 'danger' }
        : {
            title: `Вопрос передан сотруднику: ${agencyName(entry.to)}`,
            text: 'Автоматического согласия нет.',
            tone: 'warning',
          };
    case 'redelivered':
      return { title: `Обработка возобновлена, попытка ${entry.attempt}`, tone: 'warning' };
    case 'rule_skipped':
      return {
        title: entry.rule === 'reply_to' ? 'Ответ отклонён' : `Правило ${entry.rule} не применено`,
        text: 'Ответ не совпал с запросом.',
        tone: 'warning',
      };
    case 'fact':
      return { title: `${agencyName(entry.agency)}: внесён факт по показателю ${entry.code}`, tone: 'info' };
    case 'aid': {
      const what = { claimed: 'внесено', authorized: 'разрешено', paid: 'оплачено' }[entry.step ?? ''] ?? 'изменено';
      const name = entry.number ? `требование о помощи № ${entry.number}` : 'прежнее требование о помощи';
      return { title: `${agencyName(entry.agency)}: ${name} ${what}`, tone: 'info' };
    }
    case 'explained':
      return { title: `${agencyName(entry.agency)}: названа причина отклонения`, text: entry.reason, tone: 'neutral' };
    case 'decision': {
      const step = STEPS.find((item) => item.code === entry.step)?.title ?? entry.step ?? 'Решение';
      return entry.verdict === 'returned'
        ? { title: `${step}: план возвращён`, text: entry.reason, tone: 'warning' }
        : { title: `${step}: принято`, tone: 'success' };
    }
    case 'superseded':
      return { title: 'План изменён, процесс остановлен', tone: 'neutral' };
    case 'failed':
      return { title: 'Процесс остановлен из-за ошибки', tone: 'danger' };
    default:
      return { title: `${route}: ${message}`, text: IGNORED[entry.kind], tone: 'neutral' };
  }
}

/** Рекомендация одна: последний расчёт действующей версии плана. */
export function runLabel(
  run: Pick<RunSummary, 'preliminary' | 'result'>,
  current: boolean,
): { label: string; tone: Tone } {
  if (!current) return { label: 'Заменён', tone: 'neutral' };
  if (run.preliminary) return { label: 'Предварительно, не для утверждения', tone: 'warning' };
  if (run.result === 'search_incomplete') return { label: 'Оптимум не доказан', tone: 'warning' };
  return run.result === 'ok'
    ? { label: 'Рекомендация', tone: 'success' }
    : { label: 'Нет решения', tone: 'danger' };
}

/** «A 75 % + B»: у делимых проектов указана выбранная часть. */
export function choiceText(projects: string[], volumes?: Volumes | null): string {
  return projects
    .map((code) => {
      const share = volumes?.[code]?.share_pct;
      return share && share !== '100' ? `${code} ${formatNumber(share)} %` : code;
    })
    .join(' + ');
}

/** Поиск объёма остановлен раньше, чем доказан оптимум. */
export function boundText(run: Pick<RunSummary, 'certainty' | 'bound'>): string | null {
  if (run.certainty !== 'bounded' || !run.bound) return null;
  return `Поиск остановлен до конца: план допустим, но лучший не доказан. Эффект больше ${signed(run.bound)} млн невозможен.`;
}

export function signed(value: string): string {
  return `${Number(value) > 0 ? '+' : ''}${formatNumber(value)}`;
}

const MONEY_ANSWERS: Record<string, string> = { allowed: 'хватает', denied: 'не хватает' };

/** Вывод агента. Про деньги говорят «хватает», а не «допущен». */
export function conclusionText(field: string, value: Parameters<typeof fieldValue>[0]): string {
  return (field === 'cash' && MONEY_ANSWERS[String(value)]) || fieldValue(value);
}

const UNITS: Record<string, string> = { mln: 'млн', hours: 'ч' };

/** Почему набор не прошёл: ограничение, требуемое, доступное и нехватка. */
const DECISIONS: Record<string, string> = {
  allowed: 'разрешена',
  denied: 'не разрешена',
  unknown: 'ждёт ответа региона',
};

export function describeSubsidy(subsidy: SubsidyResult): string {
  const parts = [`Субсидия ${subsidy.code}, ${agencyName(subsidy.region)}: ${DECISIONS[subsidy.decision]}`];
  if (subsidy.regional !== null) parts.push(`регион ${formatNumber(subsidy.regional)} млн`);
  if (subsidy.shortage) parts.push(`не хватает ${formatNumber(subsidy.shortage)} млн`);
  if (subsidy.decision !== 'denied') {
    parts.push(`из лимита вычтено ${formatNumber(subsidy.federal)} млн`);
  }
  return `${parts.join(', ')}.`;
}

export const SOURCES: Record<string, string> = {
  CONTRACTS: 'целевые деньги на договоры',
  GENERAL: 'общая касса',
};

export const DEBT_LIMITS: Record<string, string> = {
  borrowing: 'новые займы',
  balance: 'долг на конец года',
  service: 'выплаты по долгу',
};

const GAPS: Record<string, string> = {
  alpha_budget: 'Обязательства, резерв и субсидии больше предела выплат',
  alpha_cash: 'Денег не хватает к сроку',
  alpha_debt: 'Превышен предел долга',
  alpha_resource: 'Рабочих часов не хватает ещё до проектов',
};

/** Почему отбор не начался. */
export function describeGap(gap: NonNullable<RunSummary['gap']>): string {
  const unit = gap.rule === 'alpha_resource' ? 'ч' : 'млн';
  const day = gap.date ? ` ${dayText(gap.date)}` : '';
  const lines = gap.codes?.length ? ` На эти деньги рассчитывают строки ${gap.codes.join(', ')}.` : '';
  const source = gap.source ? `, ${SOURCES[gap.source] ?? DEBT_LIMITS[gap.source] ?? gap.source}` : '';
  return `${GAPS[gap.rule] ?? 'План не сходится'}${day}${source}: ${gap.rule === 'alpha_debt' ? 'лишние' : 'дефицит'} ${formatNumber(gap.amount)} ${unit}.${lines}`;
}

export function describeFund(fund: FundResult): string {
  if (fund.decision === 'unknown') {
    return 'Фонд: сведения неполные, будущий перевод не учтён.';
  }
  if (fund.decision === 'denied') {
    return `Фонд: капиталу не хватает ${formatNumber(fund.capital_gap)} млн, новые переводы остановлены.`;
  }
  const stopped = Object.keys(fund.future).filter((code) => Number(fund.future[code]) === 0);
  const best = Math.max(...Object.values(fund.total).map(Number));
  return `Фонд: до ${formatNumber(best)} млн за год${stopped.length ? `, в ${stopped.join(', ')} новых переводов нет` : ''}.`;
}

export function describeReserve(reserve: ReserveResult): string {
  const parts = `${formatNumber(reserve.old_claims)} млн старых требований и ${formatNumber(reserve.new_losses)} млн`;
  switch (reserve.basis) {
    case 'history':
      return (
        `Резерв ЧС: ${formatNumber(reserve.amount)} млн. Это ${parts} новых потерь: ` +
        `покрытие ${formatNumber(reserve.coverage_pct)} % лет, в истории ${reserve.years}.`
      );
    case 'approved':
      return `Резерв ЧС: ${formatNumber(reserve.amount)} млн. Это ${parts} по решению «${reserve.document}».`;
    case 'needs_approval':
      return 'Резерв ЧС: истории потерь нет, взята плановая сумма. Нужно решение о сумме.';
    default:
      return 'Резерв ЧС: взята плановая сумма.';
  }
}

export function describeViolation(violation: Violation): string {
  const unit = UNITS[violation.unit] ?? '';
  const numbers =
    `нужно ${formatNumber(violation.required)} ${unit}, есть ${formatNumber(violation.available)} ${unit}, ` +
    `не хватает ${formatNumber(violation.gap)} ${unit}`;
  switch (violation.code) {
    case 'admission_unknown':
      return `${violation.project}: ждём подтверждения ведомства`;
    case 'admission_denied':
      return `${violation.project}: ведомство не допустило проект`;
    case 'source':
      return `${violation.project}: источник не разрешает эту цель`;
    case 'source_unknown':
      return `${violation.project}: нет сведений об источнике`;
    case 'committed':
      return `${violation.project} уже оплачивается, убрать его из плана нельзя`;
    case 'estimate_unknown':
      return `${violation.project}: нет сметы или подтверждённого эффекта`;
    case 'no_volume':
      return 'Нет объёма, при котором хватает и денег, и часов, и гарантий';
    case 'search_incomplete':
      return 'Поиск остановлен, допустимый объём не найден';
    case 'incompatible':
      return `${violation.projects?.join(' и ')} нельзя выбрать вместе`;
    case 'dependency':
      return `Для проекта ${violation.project} сначала нужен проект ${violation.predecessor}`;
    case 'dependency_date':
      return `Проект ${violation.project} начинается раньше завершения ${violation.predecessor} (${violation.available_from?.split('-').reverse().join('.')})`;
    case 'pair_unknown':
      return `${violation.projects?.join(' и ')}: пересечение групп не проверено`;
    case 'service_min':
      return (
        `${violation.unit}: гарантировано ${formatNumber(violation.available)} ` +
        `при минимуме ${formatNumber(violation.required)}`
      );
    case 'project_limit':
      return `Годовой лимит: ${numbers}`.trim();
    case 'cash_limit':
      return `Касса на ${violation.date?.split('-').reverse().join('.')}: ${numbers}`.trim();
    case 'capacity':
      return `Рабочие часы: ${numbers}`.trim();
    default:
      return violation.code;
  }
}

const FIELDS: Record<string, string> = {
  profile: 'Профиль',
  project_code: 'Проект',
  risk_code: 'Риск',
  unit: 'Единица',
  territory: 'Территория',
  minimum: 'Минимум',
  deadline: 'Срок',
  guaranteed: 'Гарантировано',
  confirmation: 'Статус подтверждения',
  evidence_code: 'Документ',
  reason_code: 'Причина',
  forecast: 'Прогноз',
  decision: 'Решение',
  rule_code: 'Правило',
  source_code: 'Источник',
  purpose: 'Цель',
  other_project: 'Второй проект',
  group_code: 'Код группы',
  period: 'Период',
  seats: 'Мест',
  overlap: 'Группа общая',
  people: 'Человек в группе',
  resource_code: 'Ресурс',
  required: 'Нужно',
  confirmed: 'Подтверждено',
  allowed_purposes: 'Разрешённые цели',
  base: 'Сейчас',
  depends_on_reserve: 'Зависит от резерва',
  resource_name: 'Что нужно',
  own_group: 'Своя группа',
  supplier: 'Поставщик',
  disputes: 'Споров о поставках',
  cases: 'Всего дел',
  needed_by: 'Нужно к дате',
  delivery_date: 'Дата поставки',
  dispute_threshold_pct: 'Порог споров, %',
  indicator_code: 'Показатель',
  accepted: 'Внедрение принято',
  accepted_count: 'Засчитано после приёмки',
  added: 'Прибавится после приёмки',
  full_cost: 'Полная стоимость, млн',
  share_pct: 'Доля региона, %',
  required_regional: 'Нужно от региона, млн',
  regional: 'Часть региона, млн',
  federal: 'Федеральная часть, млн',
  net_assets: 'Чистые активы на начало года, млн',
  real_return_pct: 'Ожидаемая реальная доходность, %',
  liquidity: 'Свободная ликвидность, млн',
  paid: 'Уже перечислено за год, млн',
  protected: 'Защищённая база, млн',
  real_capital: 'Капитал в постоянных ценах, млн',
  capital_gap: 'Дефицит капитала, млн',
  stressed_scenarios: 'Сценарии с дефицитом капитала',
  old_claims: 'Старые непогашенные требования, млн',
  losses: 'Чистые потери по годам, млн',
  hours_used: 'Часов занято помощью',
  hours_reserved: 'Часов в резерве',
  transfer: 'Новый перевод',
  fund: 'Перевод из фонда',
  history: 'Основа резерва',
  date: 'Срок',
  available: 'Доступно с начала года, млн',
  shortage: 'Не хватает',
  cash: 'Деньги к сроку',
  rate: 'Ключевая ставка',
  rate_pct: 'Действующая ставка, %',
  next_rate_pct: 'Новая ставка, %',
  announced: 'Решение объявлено',
  effective: 'Вступает в силу',
  reserve: 'Чрезвычайный резерв',
};

const VALUES: Record<string, string> = {
  patient: 'пациент',
  confirmed: 'подтверждено',
  awaiting_evidence: 'ждём документ',
  allowed: 'допущен',
  denied: 'не допущен',
  unknown: 'неизвестно',
  RESERVE: 'Чрезвычайный резерв',
  RATE: 'Ключевая ставка',
  known: 'подтверждена',
  history: 'по истории потерь',
  no_history: 'истории нет, нужна утверждённая сумма',
  sent: 'отправлен',
  deficit: 'Дефицит охвата',
  health_admission: 'Медицинский допуск',
  answer: 'Ответ на запрос',
  admission: 'Допуск',
  confirmed_guarantee: 'Подтверждённая гарантия',
  decided_by: 'Решено по правилу',
  readiness: 'Готовность',
  source: 'Источник',
  source_permission: 'Разрешение источника',
  joint_choice: 'Совместный выбор',
  supply: 'Срок поставки',
  subsidy: 'Субсидия',
  cofinancing: 'Доля региона',
};

export function fieldLabel(name: string): string {
  return FIELDS[name] ?? VALUES[name] ?? name;
}

export function fieldValue(value: string | number | boolean | string[] | null): string {
  if (value === null) return 'нет сведений';
  if (Array.isArray(value)) return value.join(', ') || 'перечень пуст';
  if (typeof value === 'boolean') return value ? 'да' : 'нет';
  if (typeof value === 'number') return formatNumber(value);
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return value.split('-').reverse().join('.');
  if (/^\d+\.\d+$/.test(value)) return formatNumber(value);
  if (value in AGENCIES) return AGENCIES[value];
  return VALUES[String(value)] ?? String(value);
}

/** Доля с одним знаком. Без знаменателя доли нет. */
export function share(part: string, total: string): string {
  if (!(Number(total) > 0)) return 'не применяется';
  return `${((Number(part) / Number(total)) * 100).toFixed(1).replace('.', ',')} %`;
}
