import type { ProcessView } from '../api/exchangeClient';

export const stages = [
  ['edit', 'Подготовка', 'Заявки и условия'],
  ['map', 'Обмен', 'Запросы и ответы'],
  ['result', 'Расчёт', 'Выбор проектов'],
  ['approve', 'Утверждение', 'Решения и подпись'],
  ['execute', 'Исполнение', 'Платежи и отчёты'],
] as const;
export type Stage = (typeof stages)[number][0];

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
