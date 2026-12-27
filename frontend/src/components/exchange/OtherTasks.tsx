import { useEffect, useRef, useState } from 'react';
import { exchangeApi, type ProcessSummary } from '../../api/exchangeClient';
import { agencyName, messageName } from '../../lib/exchange';
import { Icon } from '../ui';

interface Reminder {
  stamp: string;
  caption: string;
}

/** Сводный список API не содержит задач. Дочитываем только изменившиеся активные согласования, по одному. */
export function OtherTasks({
  items,
  current,
  onOpen,
}: {
  items: ProcessSummary[];
  current: string;
  onOpen: (id: string) => void;
}) {
  const cache = useRef(new Map<string, Reminder>());
  const [tasks, setTasks] = useState<Map<string, Reminder>>(new Map());
  useEffect(() => {
    let active = true;
    async function check() {
      const result = new Map<string, Reminder>();
      for (const row of items) {
        const id = row.process_id;
        if (!active) return;
        if (id === current || ['failed', 'superseded', 'returned', 'execution'].includes(row.status))
          continue;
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
            item = { stamp, caption };
            cache.current.set(id, item);
          } catch {
            continue;
          }
        }
        if (item.caption) result.set(id, item);
      }
      if (active) setTasks(result);
    }
    void check();
    return () => {
      active = false;
    };
  }, [items, current]);
  const remaining = items.flatMap(({ process_id: id, plan_name: name }) => {
    const task = tasks.get(id);
    return task && id !== current ? [{ id, name, caption: task.caption }] : [];
  });
  if (!remaining.length) return null;
  return (
    <aside className="ng-reminders agency-reminders">
      <b>Ещё требуют ответа · {remaining.length}</b>
      {remaining.map(({ id, name, caption }) => (
        <button type="button" key={id} onClick={() => onOpen(id)}>
          <b>{name ? name + ' · ' + id : id}</b>
          <span>{caption}</span>
          <Icon name="arrow" size={16} />
        </button>
      ))}
    </aside>
  );
}
