import type { JournalEntry, Violation } from '../api/exchangeClient';
import { formatNumber } from './money';

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export const AGENCIES: Record<string, string> = {
  HEALTH: 'Минздрав',
  SCIENCE: 'Миннауки',
  FINANCE: 'Минфин',
  EDU: 'Минобр',
  LABOUR: 'Минтруд',
  TREASURY: 'Казначейство',
  SYSTEM: 'Система',
  CONTROL: 'Контролёр',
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
  superseded: {
    label: 'План изменён',
    tone: 'neutral',
    hint: 'Процесс относится к прежней версии плана и больше ничего не решает.',
  },
  failed: { label: 'Остановлен', tone: 'danger', hint: 'Процесс остановлен из-за ошибки.' },
};

export const FINISHED = ['review', 'superseded', 'failed'];

const MESSAGES: Record<string, string> = {
  'process.started': 'согласование начато',
  'risk.detected': 'обнаружен риск по проекту',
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
};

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
export function describeEntry(entry: JournalEntry): EntryText {
  const route = `${agencyName(entry.sender)} → ${agencyName(entry.recipient)}`;
  const message = MESSAGES[entry.type ?? ''] ?? entry.type ?? 'сообщение';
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
        title: `Правило ${entry.rule} не применено`,
        text: 'Ответ не совпал с запросом.',
        tone: 'warning',
      };
    case 'superseded':
      return { title: 'План изменён, процесс остановлен', tone: 'neutral' };
    case 'failed':
      return { title: 'Процесс остановлен из-за ошибки', tone: 'danger' };
    default:
      return { title: `${route}: ${message}`, text: IGNORED[entry.kind], tone: 'neutral' };
  }
}

export function signed(value: string): string {
  return `${Number(value) > 0 ? '+' : ''}${formatNumber(value)}`;
}

const UNITS: Record<string, string> = { mln: 'млн', hours: 'ч' };

/** Почему набор не прошёл: ограничение, требуемое, доступное и нехватка. */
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
    case 'incompatible':
      return `${violation.projects?.join(' и ')} нельзя выбрать вместе`;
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
};

const VALUES: Record<string, string> = {
  patient: 'пациент',
  confirmed: 'подтверждено',
  awaiting_evidence: 'ждём документ',
  allowed: 'допущен',
  denied: 'не допущен',
  unknown: 'неизвестно',
  sent: 'отправлен',
  deficit: 'Дефицит охвата',
  shortage: 'Не хватает до минимума',
  health_admission: 'Медицинский допуск',
  answer: 'Ответ на запрос',
  admission: 'Допуск',
  confirmed_guarantee: 'Подтверждённая гарантия',
  decided_by: 'Решено по правилу',
  readiness: 'Готовность',
  source: 'Источник',
  source_permission: 'Разрешение источника',
  joint_choice: 'Совместный выбор',
};

export function fieldLabel(name: string): string {
  return FIELDS[name] ?? VALUES[name] ?? name;
}

export function fieldValue(value: string | number | boolean | string[] | null): string {
  if (value === null) return 'нет сведений';
  if (Array.isArray(value)) return value.join(', ') || 'перечень пуст';
  if (typeof value === 'boolean') return value ? 'да' : 'нет';
  if (typeof value === 'number') return formatNumber(value);
  return VALUES[String(value)] ?? String(value);
}

/** Доля с одним знаком. Без знаменателя доли нет. */
export function share(part: string, total: string): string {
  if (!(Number(total) > 0)) return 'не применяется';
  return `${((Number(part) / Number(total)) * 100).toFixed(1).replace('.', ',')} %`;
}
