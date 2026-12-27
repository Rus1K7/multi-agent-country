import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  exchangeApi,
  type Allocation,
  type RunSummary,
  type Approval,
  type ControlCheck,
  type SignedAllocation,
} from '../../api/exchangeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { formatDateTime } from '../../lib/dates';
import { STEPS, agencyName, choiceText, dayText, signed } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { SelectField, TextField } from '../fields';
import { Icon, Button, Card, CardHead } from '../ui';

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
  run,
  disabled,
  onDecided,
  onError,
}: {
  approval: Approval;
  isControl: boolean;
  run?: RunSummary;
  disabled: boolean;
  onDecided: () => void;
  onError: (reason: unknown) => void;
}) {
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [sending, setSending] = useState(false);
  const [checks, setChecks] = useState<ControlCheck[] | null>(null);
  const [checkError, setCheckError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const key = useActionKey();
  const failure = useFormError(onError);
  const mine = approval.actions.length > 0;
  const runId = approval.run_id;

  useEffect(() => {
    setChecks(null);
    setCheckError(false);
    if (!isControl || !mine) return;
    let active = true;
    exchangeApi
      .getChecks(runId)
      .then((reply) => {
        if (active) setChecks(reply.checks);
      })
      .catch((error: unknown) => {
        if (active) {
          setCheckError(true);
          onError(error);
        }
      });
    return () => {
      active = false;
    };
  }, [isControl, mine, runId, onError, attempt]);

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

  const current = approval.decisions.filter((d) => d.current);
  const stopped = current.find((d) => d.verdict === 'returned');
  const shown = mine && isControl ? checks : current.find((d) => d.step === 'control')?.checks;
  const failures = shown?.filter((c) => !c.ok) ?? [];
  const good = (shown?.length ?? 0) - failures.length;
  const checking = mine && isControl;
  const canApprove =
    approval.actions.includes('approved') && (!checking || (!!checks?.length && !failures.length));
  const next = approval.next?.step;
  const destinations: Record<string, string> = {
    control: 'После подтверждения план получит Правительство.',
    government: 'Парламент получит бюджетные пределы на утверждение.',
    parliament: 'Руководитель Минфина сможет подписать роспись.',
    signature: 'Казначейство сможет открыть финансирование.',
    financing: 'Ведомства смогут вносить фактические показатели и платежи.',
  };
  return (
    <Card className="review-board">
      <CardHead
        title="Утверждение плана"
        actions={
          approval.protocol ? (
            <Link to={'/protocol?run=' + runId} className="text-link">
              Протокол
            </Link>
          ) : undefined
        }
      />
      {mine && next && (
        <section aria-label="Ваше решение" className={'verdict ' + (failures.length ? 'bad' : '')}>
          <div>
            <h3>
              {checking
                ? !shown
                  ? checkError
                    ? 'Не удалось завершить сверку'
                    : 'Идёт сверка расчёта'
                  : !shown.length
                    ? 'Нет результатов сверки'
                    : failures.length
                      ? 'Верните план на доработку'
                      : 'Проверки пройдены. Можно подтвердить расчёт'
                : DONE[next]}
            </h3>
            {checking && !!shown?.length && (
              <p>
                <b>
                  Сошлось {good} из {shown.length}.
                </b>{' '}
                {failures.length
                  ? 'Подтверждение заблокировано. Укажите Минфину, что нужно исправить.'
                  : 'Вы подтверждаете корректность расчёта Минфина.'}
              </p>
            )}
            {run && (
              <p className="review-figures">
                <b>{choiceText(run.chosen, run.volumes) || 'Без проектов'}</b>
                {run.reserve != null && <> · На проекты {formatNumber(run.reserve)} млн</>}
                {run.effect != null && (
                  <>
                    {' '}
                    · Худший эффект {signed(run.effect)} млн ({run.worst_scenario})
                  </>
                )}
              </p>
            )}
            {canApprove && <p>{destinations[next]}</p>}
            {approval.actions.includes('returned') && (
              <p>Если нашли ошибку, верните план с причиной. Минфину придётся подготовить новую версию.</p>
            )}
          </div>
          {!returning ? (
            <div className="verdict-buttons">
              {approval.actions.includes('approved') && (
                <Button disabled={disabled || sending || !canApprove} onClick={() => void send('approved')}>
                  {sending ? 'Отправляем…' : DONE[next]}
                </Button>
              )}
              {approval.actions.includes('returned') && (
                <Button variant="secondary" disabled={sending || disabled} onClick={() => setReturning(true)}>
                  Вернуть с причиной
                </Button>
              )}
            </div>
          ) : (
            <form
              className="return-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!disabled && !sending && reason.trim().length >= 3) void send('returned');
              }}
            >
              <TextField
                label="Причина возврата"
                value={reason}
                onValueChange={setReason}
                disabled={sending}
                required
                hint="Её увидит Минфин. Причина останется в истории."
              />
              <div className="card-footer-actions">
                <Button type="submit" disabled={disabled || sending || reason.trim().length < 3}>
                  {sending ? 'Отправляем…' : 'Вернуть план'}
                </Button>
                <Button variant="ghost" onClick={() => setReturning(false)} disabled={sending}>
                  Отмена
                </Button>
              </div>
            </form>
          )}
        </section>
      )}
      {failure.error && (
        <p className="field-error" role="alert">
          {failure.error}
        </p>
      )}
      {checking && checkError && (
        <p role="alert" className="field-error">
          Сверка недоступна.{' '}
          <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            Повторить сверку
          </Button>
        </p>
      )}
      {stopped && <p className="ng-action">План возвращён. {stopped.reason}</p>}
      {!!shown?.length && (
        <section className="review-checks" aria-label="Сверка финконтроля">
          <h3>
            Сверка финконтроля{' '}
            <span>
              {good} из {shown.length}
            </span>
          </h3>
          <ul>
            {[...failures, ...shown.filter((c) => c.ok)].map((c) => (
              <li key={c.code} className={c.ok ? '' : 'bad'}>
                <Icon name={c.ok ? 'check' : 'warning'} size={16} />
                <div>
                  <span className="visually-hidden">{c.ok ? 'Сошлось' : 'Ошибка'} </span>
                  {c.title}
                  {c.note && <small>{c.note}</small>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ApprovalRoute approval={approval} />
    </Card>
  );
}

/** Очередь подписей отображается отдельно от переписки ведомств. */
export function ApprovalRoute({ approval }: { approval?: Approval }) {
  const current = approval?.decisions.filter((d) => d.current) ?? [];
  const stopped = current.some((d) => d.verdict === 'returned');
  return (
    <ol className="review-route" aria-label="Порядок утверждения">
      {STEPS.map((step, i) => {
        const row = current.find((d) => d.step === step.code);
        const now = approval?.next?.step === step.code;
        return (
          <li key={step.code} className={row ? row.verdict : now ? 'current' : ''}>
            <strong>
              {i + 1}. {step.code === 'signature' ? 'Руководитель Минфина' : agencyName(step.agency)}
            </strong>
            <small>
              {row
                ? row.verdict === 'approved'
                  ? 'Принято'
                  : 'Возврат'
                : now
                  ? 'Ждём решения'
                  : stopped
                    ? 'Остановлено'
                    : ['Проверка', 'Согласование', 'Утверждение пределов', 'Подпись', 'Финансирование'][i]}
            </small>
            {row && (
              <small>
                {row.author} · {formatDateTime(row.at)} {row.reason}
              </small>
            )}
          </li>
        );
      })}
    </ol>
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
      <SelectField
        className="exchange-goals"
        label="Разрез"
        value={cut}
        onValueChange={(value) => setCut(value as keyof Allocation['cuts'])}
        options={CUTS}
      />
      <div className="table-scroll exchange-table">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Млн и доля предела выплат</th>
              {allocation.scenarios.map((code) => (
                <th scope="col" key={code}>
                  {code}
                </th>
              ))}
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
              {allocation.scenarios.map((code) => (
                <td key={code}>{formatNumber(allocation.cap[code])}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {history.length ? (
        <ul className="kg-links">
          {history.map((item) => (
            <li key={item.id}>
              {item.active ? 'Действует' : `Заменена ${formatDateTime(item.replaced_at!)}`}: версия{' '}
              {item.revision}, {choiceText(item.content.selected, item.content.volumes)}, эффект{' '}
              {signed(item.content.effect)} млн. Подпись: {item.signed_by}, {formatDateTime(item.signed_at)}.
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
