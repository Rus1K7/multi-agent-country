import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { exchangeApi, type ProcessSummary } from '../../api/exchangeClient';
import { messageOf, useActionKey } from '../../lib/actions';
import { formatDateTime } from '../../lib/dates';
import { STATUSES } from '../../lib/exchange';
import { Badge, Button, Icon } from '../ui';
import { TextField } from '../fields';

type Plans = Awaited<ReturnType<typeof exchangeApi.listPlans>>['items'];

export function PlanLibrary({
  processes,
  finance,
  disabled,
  openDraft,
  onError,
}: {
  processes: ProcessSummary[];
  finance: boolean;
  disabled: boolean;
  openDraft: (id: number) => void;
  onError: (reason: unknown) => void;
}) {
  const [plans, setPlans] = useState<Plans | null>(null);
  const [name, setName] = useState('');
  const [sending, setSending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const key = useActionKey();
  // Запрашиваем названия только для кабинета Минфина. Остальным показываем их процессы.
  const signature = processes.map((p) => p.process_id).join();
  useEffect(() => {
    if (!finance) return;
    let active = true;
    exchangeApi
      .listPlans()
      .then((reply) => {
        if (active) setPlans(reply.items);
      })
      .catch((reason) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [finance, signature, onError]);

  async function create() {
    if (sending) return;
    setError('');
    setSending(true);
    try {
      const plan = await exchangeApi.createPlan(key.current(), name.trim() || undefined);
      key.reset();
      openDraft(plan.id);
    } catch (reason) {
      key.settle(reason);
      setError(messageOf(reason));
      onError(reason);
    } finally {
      setSending(false);
    }
  }
  const drafts = plans?.filter(
    (plan) => !processes.some((p) => p.plan_id === plan.id && p.revision === plan.revision),
  );
  return (
    <>
      {finance && (
        <div className="card ng-create">
          <div>
            <h2 className="card-title">Подготовка плана</h2>
            <p>
              Создайте черновик с четырьмя учебными заявками. Можно изменить бюджет и условия до отправки
              ведомствам.
            </p>
          </div>
          {!creating ? (
            <Button onClick={() => setCreating(true)} disabled={disabled}>
              <Icon name="plus" />
              Создать план
            </Button>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <TextField
                label="Название плана"
                value={name}
                onValueChange={(v) => {
                  setName(v);
                  key.reset();
                }}
                placeholder="Учебный план 2027"
                disabled={sending}
              />
              <Button type="submit" disabled={disabled || sending || name.trim().length > 200}>
                Создать черновик
              </Button>
              <Button variant="ghost" disabled={sending} onClick={() => setCreating(false)}>
                Отмена
              </Button>
              {name.trim().length > 200 && <span className="field-error">Введите до 200 символов.</span>}
              {error && (
                <span className="field-error" role="alert">
                  {error}
                </span>
              )}
            </form>
          )}
        </div>
      )}
      {!!drafts?.length && (
        <div className="card ng-collection">
          <h2 className="card-title">Без согласования</h2>
          {drafts.map((plan) => (
            <Link className="ng-plan-row" key={plan.id} to={'/exchange?section=plans&draft=' + plan.id}>
              <span>
                <b>
                  № {plan.id} · {plan.name}
                </b>
                <small>
                  Версия {plan.revision} · {plan.year} год
                </small>
              </span>
              <Badge>Черновик</Badge>
              <Icon name="chevron" />
            </Link>
          ))}
        </div>
      )}
      <div className="card ng-collection">
        <h2 className="card-title">Согласования</h2>
        {!processes.length && <p>Пока нет доступных согласований.</p>}
        {processes.map((item) => (
          <Link
            key={item.process_id}
            className="ng-plan-row"
            to={'/exchange?section=plans&stage=map&process=' + encodeURIComponent(item.process_id)}
          >
            <span>
              <b>
                {item.plan_id
                  ? '№ ' + item.plan_id + ' · ' + item.plan_name
                  : 'Согласование ' + item.process_id}
              </b>
              <small>
                {item.process_id} · Версия {item.revision} · {formatDateTime(item.updated_at)}
              </small>
            </span>
            <Badge tone={STATUSES[item.status]?.tone}>{STATUSES[item.status]?.label ?? item.status}</Badge>
            <Icon name="chevron" />
          </Link>
        ))}
      </div>
    </>
  );
}
