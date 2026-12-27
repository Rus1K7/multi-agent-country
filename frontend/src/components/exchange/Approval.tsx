import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  exchangeApi,
  type Allocation,
  type Approval,
  type ControlCheck,
  type SignedAllocation,
} from '../../api/exchangeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { formatDateTime } from '../../lib/dates';
import { STEPS, agencyName, choiceText, dayText, signed } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { SelectField, TextField } from '../fields';
import { Badge, Button, Card, CardHead } from '../ui';

const DONE: Record<string, string> = {
  control: 'Подтвердить проверку',
  government: 'Согласовать план',
  parliament: 'Утвердить пределы',
  signature: 'Подписать роспись',
  financing: 'Открыть финансирование',
};

/** Кто уже решил, чья очередь и что можно сделать из этого рабочего места. */
export function ApprovalCard({
  approval,
  isControl,
  disabled,
  onDecided,
  onError,
}: {
  approval: Approval;
  isControl: boolean;
  disabled: boolean;
  onDecided: () => void;
  onError: (reason: unknown) => void;
}) {
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [sending, setSending] = useState(false);
  const [checks, setChecks] = useState<ControlCheck[] | null>(null);
  const key = useActionKey();
  const failure = useFormError(onError);
  const mine = approval.actions.length > 0;
  const runId = approval.run_id;

  useEffect(() => {
    setChecks(null);
    if (!isControl || !mine) return;
    let active = true;
    exchangeApi
      .getChecks(runId)
      .then((reply) => {
        if (active) setChecks(reply.checks);
      })
      .catch((error: unknown) => {
        if (active) onError(error);
      });
    return () => {
      active = false;
    };
  }, [isControl, mine, runId, onError]);

  async function send(verdict: 'approved' | 'returned'): Promise<void> {
    setSending(true);
    failure.clear();
    try {
      await exchangeApi.decide(runId, verdict, verdict === 'returned' ? reason.trim() : '', key.current());
      key.reset();
      setReason('');
      setReturning(false);
      onDecided();
    } catch (error) {
      key.settle(error);
      failure.report(error);
    } finally {
      setSending(false);
    }
  }

  const current = approval.decisions.filter((row) => row.current);
  const stopped = current.some((row) => row.verdict === 'returned');
  const shownChecks = checks ?? current.find((row) => row.step === 'control')?.checks ?? null;
  const failed = checks?.some((row) => !row.ok) ?? false;
  return (
    <Card>
      <CardHead
        title="Утверждение плана"
        subtitle="Ступени идут по порядку. Возврат требует причины и новой версии плана."
        actions={approval.protocol ? <Link to={`/protocol?run=${runId}`} className="text-link">Протокол</Link> : undefined}
      />
      <ol className="exchange-steps">
        {STEPS.map((step) => {
          const row = current.find((item) => item.step === step.code);
          const waiting = approval.next?.step === step.code;
          return (
            <li key={step.code}>
              <Badge tone={row ? (row.verdict === 'approved' ? 'success' : 'warning') : waiting ? 'info' : 'neutral'}>
                {row ? (row.verdict === 'approved' ? 'Принято' : 'Возврат') : waiting ? 'Ждём решения' : stopped ? 'Не дошло' : 'Впереди'}
              </Badge>
              <div>
                <strong>{step.title}</strong>
                <div className="muted-text">
                  {row ? `${row.author}, ${formatDateTime(row.at)}` : agencyName(step.agency)}
                  {row?.reason ? `. ${row.reason}` : ''}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {shownChecks ? (
        <details open={failed}>
          <summary>
            Сверка финконтроля: сошлось {shownChecks.filter((row) => row.ok).length} из {shownChecks.length}
          </summary>
          <ul className="exchange-decisions">
            {shownChecks.map((row) => (
              <li key={row.code}>
                {row.ok ? 'Сошлось' : 'Не сошлось'}: {row.title}{row.note ? `. ${row.note}` : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {mine && approval.next ? (
        returning ? (
          <form
            className="exchange-riskform"
            onSubmit={(event) => {
              event.preventDefault();
              void send('returned');
            }}
          >
            <TextField label="Причина возврата" value={reason} onValueChange={setReason} disabled={sending} required
              hint="Её увидит Минфин. Причина останется в истории." />
            <div className="card-footer-actions">
              <Button type="submit" disabled={disabled || sending || reason.trim().length < 3}>
                {sending ? 'Отправляем…' : 'Вернуть план'}
              </Button>
              <Button variant="ghost" onClick={() => setReturning(false)} disabled={sending}>Отмена</Button>
            </div>
          </form>
        ) : (
          <div className="card-footer-actions">
            <Button onClick={() => void send('approved')} disabled={disabled || sending || failed || (isControl && !checks)}>
              {sending ? 'Отправляем…' : DONE[approval.next.step]}
            </Button>
            {approval.actions.includes('returned') ? (
              <Button variant="secondary" onClick={() => setReturning(true)} disabled={disabled || sending}>
                Вернуть с причиной
              </Button>
            ) : null}
          </div>
        )
      ) : null}
      {failure.error ? <p className="field-error" role="alert">{failure.error}</p> : null}
    </Card>
  );
}

const CUTS: Array<{ value: keyof Allocation['cuts']; label: string }> = [
  { value: 'article', label: 'По статьям' },
  { value: 'owner', label: 'По ведомствам' },
  { value: 'program', label: 'По программам' },
  { value: 'territory', label: 'По территориям' },
  { value: 'period', label: 'По срокам' },
];

function partTitle(cut: keyof Allocation['cuts'], code: string, title: string): string {
  if (cut === 'owner') return agencyName(code);
  if (cut === 'period') return code === 'NONE' ? 'Без даты: резерв и остаток' : `Срок ${dayText(code)}`;
  return title;
}

/** Роспись плана и её прежние версии. */
export function AllocationCard({
  allocation,
  planId,
  status,
  onError,
}: {
  allocation: Allocation;
  planId: number;
  status: string;
  onError: (reason: unknown) => void;
}) {
  const [cut, setCut] = useState<keyof Allocation['cuts']>('article');
  const [history, setHistory] = useState<SignedAllocation[]>([]);

  useEffect(() => {
    let active = true;
    exchangeApi
      .listAllocations(planId)
      .then((reply) => {
        if (active) setHistory(reply.items);
      })
      .catch((error: unknown) => {
        if (active) onError(error);
      });
    return () => {
      active = false;
    };
  }, [planId, status, onError]);

  const isSigned = status === 'signed' || status === 'execution';
  return (
    <Card>
      <CardHead
        title={isSigned ? 'Действующая роспись' : 'Проект росписи'}
        subtitle="Каждый разрез делит одну и ту же сумму, поэтому итоги разрезов между собой не складывают."
      />
      <SelectField className="exchange-goals" label="Разрез" value={cut} onValueChange={(value) => setCut(value as keyof Allocation['cuts'])} options={CUTS} />
      <div className="table-scroll exchange-table">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Млн и доля предела выплат</th>
              {allocation.scenarios.map((code) => <th scope="col" key={code}>{code}</th>)}
            </tr>
          </thead>
          <tbody>
            {allocation.cuts[cut].map((part) => (
              <tr key={part.code}>
                <th scope="row">{partTitle(cut, part.code, part.title)}</th>
                {allocation.scenarios.map((code) => (
                  <td key={code}>
                    {formatNumber(part.amounts[code])}
                    <div className="muted-text">{formatNumber(part.share_pct[code])} %</div>
                  </td>
                ))}
              </tr>
            ))}
            <tr className="is-viewed">
              <th scope="row">Предел выплат</th>
              {allocation.scenarios.map((code) => <td key={code}>{formatNumber(allocation.cap[code])}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      {history.length ? (
        <ul className="kg-links">
          {history.map((item) => (
            <li key={item.id}>
              {item.active ? 'Действует' : `Заменена ${formatDateTime(item.replaced_at!)}`}: версия {item.revision},{' '}
              {choiceText(item.content.selected, item.content.volumes)}, эффект {signed(item.content.effect)} млн. Подпись:{' '}
              {item.signed_by}, {formatDateTime(item.signed_at)}.
              {item.reasons.length ? ` Причина корректировки: ${item.reasons.join('; ')}.` : ''}
              {item.opened_at ? ` Финансирование открыто ${formatDateTime(item.opened_at)}.` : ''}{' '}
              <Link to={`/protocol?run=${item.run_id}`}>Протокол</Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
