import { useEffect, useState } from 'react';
import { knowledgeApi, type SubmittedDraft } from '../../api/knowledgeClient';
import { useSend } from '../../lib/actions';
import { formatDateTime } from '../../lib/dates';
import type { Tone } from '../../lib/exchange';
import { SelectField, TextField } from '../fields';
import { Badge, Button, Card, CardHead } from '../ui';
import { Consequences } from './DraftCard';

const STATUS: Record<SubmittedDraft['status'], { label: string; tone: Tone }> = {
  waiting: { label: 'Ждёт решения', tone: 'warning' },
  published: { label: 'Опубликован', tone: 'success' },
  returned: { label: 'Возвращён', tone: 'danger' },
  outdated: { label: 'Устарел', tone: 'neutral' },
};

/** Изменения графа, переданные на утверждение. Решает Правительство, Минфин видит ответ. */
export function ReviewCard({
  approver,
  initialId,
  reload,
  onPublished,
  onError,
}: {
  approver: boolean;
  initialId: string;
  reload: number;
  onPublished: (version: number) => void;
  onError: (reason: unknown) => void;
}) {
  const [items, setItems] = useState<SubmittedDraft[]>([]);
  const [selected, select] = useState(initialId);
  const [changed, setChanged] = useState(0);

  useEffect(() => {
    let active = true;
    let timer = 0;
    const load = async (): Promise<void> => {
      try {
        const next = await knowledgeApi.drafts();
        if (active) setItems(next.items);
      } catch (reason) {
        if (active) onError(reason);
      }
      if (active) timer = window.setTimeout(() => void load(), 5000);
    };
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [reload, changed, onError]);

  const current =
    items.find((row) => String(row.id) === selected) ??
    items.find((row) => row.status === 'waiting') ??
    items[0];
  return (
    <Card>
      <CardHead
        title="Изменения на утверждении"
        subtitle="Готовит изменение Минфин, утверждает Правительство. Возврат требует причины."
      />
      {current ? (
        <SelectField
          label="Черновик"
          value={String(current.id)}
          onValueChange={select}
          options={items.map((row) => ({
            value: String(row.id),
            label: STATUS[row.status].label + ' · ' + row.basis,
          }))}
        />
      ) : (
        <p className="muted-text">Черновиков нет.</p>
      )}
      {items
        .filter((row) => row.id === current?.id)
        .map((row) => (
          <section key={row.id} className="exchange-fact">
            <div className="exchange-run-head">
              <strong>{row.basis}</strong>
              <Badge tone={STATUS[row.status].tone}>{STATUS[row.status].label}</Badge>
            </div>
            <ul className="exchange-decisions">
              {row.changes.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
            <p className="muted-text">
              {row.author}, {formatDateTime(row.submitted_at)}. К версии {row.based_on}.
              {row.published_as
                ? ` Опубликована версия ${row.published_as}: ${row.decided_by}, ${formatDateTime(row.decided_at!)}.`
                : ''}
              {row.returned_reason ? ` Причина возврата: ${row.returned_reason}.` : ''}
              {row.status === 'outdated'
                ? ' Пока черновик ждал, вышла другая версия. Подготовьте его заново.'
                : ''}
            </p>
            {row.status === 'waiting' ? (
              <Consequences report={{ errors: [], added: row.added, removed: row.removed }} />
            ) : null}
            {approver && row.status === 'waiting' ? (
              <Decision
                draft={row}
                onPublished={onPublished}
                onReturned={() => {
                  select(String(row.id));
                  setChanged((value) => value + 1);
                }}
                onError={onError}
              />
            ) : null}
          </section>
        ))}
    </Card>
  );
}

function Decision({
  draft,
  onPublished,
  onReturned,
  onError,
}: {
  draft: SubmittedDraft;
  onPublished: (version: number) => void;
  onReturned: () => void;
  onError: (reason: unknown) => void;
}) {
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const { sending, send, error } = useSend({ onSaved: () => undefined, onError });

  const publish = () => send(async (key) => onPublished((await knowledgeApi.publish(draft.id, key)).version));
  async function giveBack(): Promise<void> {
    if (await send((key) => knowledgeApi.giveBack(draft.id, reason.trim(), key))) onReturned();
  }

  return (
    <>
      {returning ? (
        <TextField
          label="Причина возврата"
          value={reason}
          onValueChange={setReason}
          disabled={sending}
          required
        />
      ) : null}
      <div className="card-footer-actions">
        {returning ? (
          <>
            <Button onClick={() => void giveBack()} disabled={sending || reason.trim().length < 3}>
              Вернуть черновик
            </Button>
            <Button variant="ghost" onClick={() => setReturning(false)} disabled={sending}>
              Отмена
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => void publish()} disabled={sending}>
              {sending ? 'Публикуем…' : `Опубликовать версию ${draft.based_on + 1}`}
            </Button>
            <Button variant="secondary" onClick={() => setReturning(true)} disabled={sending}>
              Вернуть с причиной
            </Button>
          </>
        )}
      </div>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
