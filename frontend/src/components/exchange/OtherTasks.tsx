import { useEffect, useRef, useState } from 'react';
import { exchangeApi, type ProcessSummary } from '../../api/exchangeClient';
import { agencyName, messageName } from '../../lib/exchange';
import { Button, Icon, Modal } from '../ui';

interface Reminder {
  stamp: string;
  plan: number;
  caption: string;
}

/** Вне Минфина сервер перечисляет согласования без номеров планов и заданий.
 * Используем один запрос для обоих полей. Архив читаем для списка и перехода с прежней версии. */
export function usePlanIndex(
  items: ProcessSummary[] | null,
  current: string | null,
  includeArchive: boolean,
) {
  const cache = useRef(new Map<string, Reminder>());
  const [tasks, setTasks] = useState<Map<string, Reminder>>(new Map());
  useEffect(() => {
    if (!items) return;
    let active = true;
    async function check(rows: ProcessSummary[]) {
      for (const row of rows) {
        const id = row.process_id;
        if (!active) return;
        const closed = ['failed', 'superseded', 'returned', 'execution'].includes(row.status);
        if (id === current || (closed && !includeArchive)) continue;
        const stamp = row.updated_at + '-' + row.status;
        let item = cache.current.get(id);
        if (!item || item.stamp !== stamp) {
          try {
            const data = await exchangeApi.getProcess(id);
            if (!active) return;
            const task = data.tasks[0];
            const caption = task
              ? [
                  agencyName(task.sender),
                  messageName(task.type),
                  task.project_code && 'проект ' + task.project_code,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : data.approval?.actions.length
                ? 'Нужно решение по плану'
                : '';
            item = { stamp, caption: closed ? '' : caption, plan: data.plan_id };
            cache.current.set(id, item);
            if (active) setTasks(new Map(cache.current));
          } catch {
            continue;
          }
        }
      }
    }
    void check(items);
    return () => {
      active = false;
    };
  }, [items, current, includeArchive]);
  return tasks;
}

export function OtherTasks({
  items,
  current,
  tasks,
  onOpen,
}: {
  items: ProcessSummary[];
  current: string;
  tasks: Map<string, Reminder>;
  onOpen: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const remaining = items.flatMap(({ process_id: id, revision, updated_at, status }) => {
    const task = tasks.get(id);
    return task?.caption && task.stamp === updated_at + '-' + status && id !== current
      ? [{ id, revision, ...task }]
      : [];
  });
  if (!remaining.length) return null;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Ждут ответа · {remaining.length}
      </Button>
      {open && (
        <Modal title="Другие планы, где нужен ваш ответ" onClose={() => setOpen(false)}>
          <div className="ng-reminders agency-reminders">
            {remaining.map(({ id, plan, revision, caption }) => (
              <button
                type="button"
                key={id}
                onClick={() => {
                  setOpen(false);
                  onOpen(id);
                }}
              >
                <b>
                  План № {plan} · версия {revision}
                </b>
                <span>{caption}</span>
                <Icon name="arrow" size={16} />
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
