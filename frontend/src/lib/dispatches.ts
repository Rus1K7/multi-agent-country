import type { JournalEntry, Task } from '../api/exchangeClient';

export type Delivery = JournalEntry & { sender: string; recipient: string; type: string };
export type Step = { event: Delivery; rules: JournalEntry[]; peer: string };

/** Сохраняем порядок сервера. Связываем только по открытому идентификатору события. */
export function deliveries(rows: JournalEntry[], agency: string): Step[] {
  const rules = new Map<string, JournalEntry[]>();
  const result: Step[] = [];
  for (const row of rows) {
    if (row.kind === 'rule' && row.agency === agency && row.event_id) {
      const group = rules.get(row.event_id) ?? [];
      group.push(row);
      rules.set(row.event_id, group);
    }
    if (row.kind !== 'delivered' || !row.sender || !row.recipient || !row.type) continue;
    if (row.sender !== agency && row.recipient !== agency) continue;
    const peer = row.sender === agency ? row.recipient : row.sender;
    result.push({ event: row as Delivery, peer, rules: [] });
  }
  for (const step of result) {
    if (step.event.event_id) step.rules = rules.get(step.event.event_id) ?? [];
  }
  return result;
}

export function concerns(step: Step, project: string) {
  const payload = step.event.payload;
  return !project || payload?.project_code === project || payload?.other_project === project;
}

/** У исправленного ответа свой идентификатор. Ищем последнюю доставку по предмету запроса. */
export function replyFor(steps: Step[], agency: string, task: Task) {
  const type =
    task.type === 'source.request' ? 'source.decision' : task.type.replace('.request', '.response');
  const keys = [
    'project_code',
    'territory',
    'other_project',
    'source_code',
    'group_code',
    'resource_code',
    'unit',
  ] as const;
  for (let i = steps.length - 1; i >= 0; i--) {
    const { event } = steps[i];
    if (event.sender !== agency || event.recipient !== task.sender || event.type !== type) continue;
    if (keys.every((key) => task[key] == null || event.payload?.[key] === task[key])) return steps[i];
  }
}

export function participants(steps: Step[]) {
  const counts = new Map<string, number>();
  for (const { peer } of steps) counts.set(peer, (counts.get(peer) ?? 0) + 1);
  return [...counts.entries()];
}
