import { STATUSES, type Tone } from './exchange';
import type { ProcessView, ProcessSummary } from '../api/exchangeClient';

export const stages = [
  ['edit', 'Подготовка', 'Заявки и условия'],
  ['map', 'Обмен агентов', 'Карта и сообщения'],
  ['result', 'Расчёт', 'Выбор проектов'],
  ['approve', 'Утверждение', 'Решения и подпись'],
  ['execute', 'Исполнение', 'Платежи и отчёты'],
] as const;
export type Stage = (typeof stages)[number][0];

/** Вторая вкладка получает только адрес кабинета и номер согласования. У неё своя авторизация. */
export function seatPath(login: string, processId?: string | null) {
  const q = new URLSearchParams({ seat: login });
  if (processId) q.set('focus', processId);
  return '/exchange?' + q;
}

export function activeStage(view: ProcessView): Stage {
  if (view.status === 'superseded' || view.status === 'returned') return 'edit';
  if (view.tasks.length) return 'map';
  if (view.status === 'execution') return 'execute';
  if (view.approval?.next || ['government_approved', 'limits_approved', 'signed'].includes(view.status))
    return 'approve';
  if (view.status === 'review' && view.runs?.length) return 'result';
  return 'map';
}

/** Старые закладки ведут к тому же содержимому внутри выбранного плана. */
export function planLocation(q: URLSearchParams, view: ProcessView | null) {
  const section = q.get('section');
  const requested = q.get('stage');
  const tab = q.get('panel');
  let stage: Stage = stages.find(([key]) => key === requested)?.[0] ?? (view ? activeStage(view) : 'map');
  let panel = tab;
  if (section === 'atlas') {
    stage = 'map';
    panel = 'scheme';
  }
  if (section === 'agencies' || (section === 'plans' && requested === 'map')) {
    if (tab === 'risks' || tab === 'facts') {
      stage = 'edit';
      panel = tab;
    } else {
      stage = 'map';
      panel = tab === 'directory' ? 'directory' : 'log';
    }
  }
  return { stage, panel };
}

export function planPath(processId: string | null, stage?: Stage, panel?: string) {
  const q = new URLSearchParams();
  if (processId) q.set('process', processId);
  if (stage) q.set('stage', stage);
  if (panel) q.set('panel', panel);
  return '/exchange' + (q.size ? '?' + q.toString() : '');
}
/** Разделяем номер версии плана и согласования. Доступны только процессы вошедшего ведомства. */
export function versionState(view: ProcessView | null, rows: ProcessSummary[], observed?: number) {
  if (!view) return { revision: 0, latest: undefined, revised: false };
  const known = rows.filter((row) => row.plan_id === view.plan_id);
  const revision = Math.max(
    view.revision,
    view.plan_revision ?? 0,
    observed ?? 0,
    ...known.map((row) => row.revision),
  );
  const revised = revision > view.revision;
  const latest = revised ? known.find((row) => row.revision === revision) : undefined;
  return { revision, revised, latest };
}

export function planStatus(view: ProcessView, archived = false): { label: string; tone: Tone } {
  const run = view.runs?.at(-1);
  if (archived && !['execution', 'signed'].includes(view.status))
    return { label: 'История', tone: 'neutral' };
  if (view.tasks.length && view.status === 'review' && !run)
    return { label: 'Открытый запрос', tone: 'info' };
  if (view.tasks.length) return { label: 'Нужен ваш ответ', tone: 'warning' };
  if (view.status === 'review') {
    if (run?.gap) return { label: 'Отбор остановлен', tone: 'danger' };
    if (run?.result === 'no_feasible_plan') return { label: 'Нет подходящих наборов', tone: 'danger' };
    if (run?.result === 'search_incomplete') return { label: 'Поиск не завершён', tone: 'warning' };
    if (view.approval?.next?.step === 'government')
      return { label: 'На согласовании у Правительства', tone: 'info' };
    if (!view.approval?.next)
      return view.answered?.length
        ? { label: 'Ответ отправлен', tone: 'success' }
        : { label: 'На рассмотрении', tone: 'info' };
  }
  return STATUSES[view.status] ?? { label: 'Проверяем план', tone: 'info' };
}
