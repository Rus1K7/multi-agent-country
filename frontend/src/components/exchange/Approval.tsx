import { useEffect, useRef, useState } from 'react';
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
import { scenarios } from './Scenarios';
import '../../review.css';

const REVIEW: Record<string, { action: string; subject: string; destination: string; result: string }> = {
  control: {
    action: 'Подтвердить проверку',
    subject: 'Сверка расчёта Минфина',
    destination: 'После подтверждения Правительство получит план Минфина на согласование.',
    result: 'Расчёт проверен',
  },
  government: {
    action: 'Согласовать план',
    subject: 'Финконтроль проверил план',
    destination: 'После согласования Парламент рассмотрит пределы выплат.',
    result: 'План согласован',
  },
  parliament: {
    action: 'Утвердить пределы',
    subject: 'Годовые лимиты бюджета',
    destination: 'После утверждения руководитель Минфина сможет подписать роспись бюджета.',
    result: 'Пределы утверждены',
  },
  signature: {
    action: 'Подписать роспись',
    subject: 'Роспись бюджета готова к подписи',
    destination: 'Подпись закрепит распределение расходов. Казначейство сможет открыть финансирование.',
    result: 'Роспись подписана',
  },
  financing: {
    action: 'Открыть финансирование',
    subject: 'Роспись бюджета подписана',
    destination: 'После открытия финансирования ведомства смогут вносить фактические показатели и платежи.',
    result: 'Финансирование открыто',
  },
};

function checkStatus(checks: ControlCheck[] | null | undefined, good: number, error: boolean) {
  if (!checks) return error ? 'Сверка недоступна' : 'Сверяем расчёт Минфина…';
  if (!checks.length) return 'Нет результатов сверки';
  if (good !== checks.length) return 'В расчёте есть расхождения';
  return 'Сверка пройдена';
}

function ReviewFigures({ run, allocation }: { run?: RunSummary; allocation?: Allocation | null }) {
  return (
    <>
      {run && (
        <dl className="review-figures">
          <div>
            <dt>Проекты</dt>
            <dd>{choiceText(run.chosen, run.volumes) || 'Без проектов'}</dd>
          </div>
          {run.reserve != null && (
            <div>
              <dt>На проекты</dt>
              <dd>{formatNumber(run.reserve)} млн</dd>
            </div>
          )}
          {run.effect != null && (
            <div>
              <dt>Худший эффект{run.worst_scenario && ' · ' + run.worst_scenario}</dt>
              <dd>{signed(run.effect)} млн</dd>
            </div>
          )}
        </dl>
      )}
      {!!allocation?.scenarios.length && (
        <div className="review-caps">
          <p>Предел выплат из бюджета за год, млн</p>
          <dl>
            {allocation.scenarios.map((code) => (
              <div key={code}>
                <dt>
                  {code}
                  {scenarios[code] && ' · ' + scenarios[code][0]}
                </dt>
                <dd>{formatNumber(allocation.cap[code])}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </>
  );
}

/** Кто уже решил, чья очередь и что можно сделать из этого рабочего места. */
export function ApprovalCard({
  approval,
  isControl,
  run,
  allocation,
  disabled,
  onDecided,
  onError,
}: {
  approval: Approval;
  isControl: boolean;
  run?: RunSummary;
  allocation?: Allocation | null;
  disabled: boolean;
  onDecided: () => void;
  onError: (reason: unknown) => void;
}) {
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const returnForm = useRef<HTMLFormElement>(null);
  const [sending, setSending] = useState(false);
  const [checks, setChecks] = useState<ControlCheck[] | null>(null);
  const [checkError, setCheckError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const key = useActionKey();
  const failure = useFormError(onError);
  const mine = approval.actions.length > 0;
  const runId = approval.run_id;

  useEffect(() => {
    if (returning) returnForm.current?.querySelector('input')?.focus();
  }, [returning]);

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
  const shown = mine && isControl ? checks : current.find((d) => d.step === 'control')?.checks;
  const failures = shown?.filter((c) => !c.ok) ?? [];
  const good = (shown?.length ?? 0) - failures.length;
  const checking = mine && isControl;
  const canApprove =
    approval.actions.includes('approved') && (!checking || (!!checks?.length && !failures.length));
  const next = approval.next?.step;
  const decision = next && mine ? REVIEW[next] : undefined;
  const hasIssues = failures.length > 0;
  const needsRetry = checking && (checkError || checks?.length === 0);

  return (
    <Card className="review-board">
      <CardHead
        title="Утверждение плана"
        actions={
          approval.protocol ? (
            <Link to={'/protocol?run=' + runId} className="text-link">
              <Icon name="document" size={16} /> Протокол
            </Link>
          ) : undefined
        }
      />
      {approval.chambers && <p>Палаты · {approval.chambers.map(c=>agencyName(c.chamber)+(c.verdict==='approved'?' — принято':' — возврат')).join(' · ') || 'Решений пока нет'} {next==='parliament' && <> · Ожидается {agencyName(approval.next?.agency)}. <Link className="text-link" to="/state?tab=decision">Рассмотрение</Link></>}</p>}
      {decision ? (
        <div className="review-layout">
          <section aria-label="Ваше решение" className={'verdict' + (hasIssues ? ' bad' : '')}>
            <div className="review-subject">
              <h3 aria-live="polite">
                {checking ? checkStatus(checks, good, checkError) : decision.subject}
              </h3>
              {checking && !!shown?.length && (
                <span className="review-count">
                  <Icon name={hasIssues ? 'warning' : 'check'} size={16} />
                  {good} из {shown.length}
                </span>
              )}
            </div>
            {needsRetry && (
              <div role="alert" className="review-retry">
                <p>Пока нет результатов, подтвердить расчёт нельзя.</p>
                <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                  Повторить сверку
                </Button>
              </div>
            )}
            <ReviewFigures run={run} allocation={checking ? null : allocation} />
            {hasIssues && (
              <div role="alert" className="review-mismatch">
                <strong>Не пройдена проверка «{failures[0].title}»</strong>
                {failures[0].note && <span>{failures[0].note}</span>}
                <span>Подтверждение заблокировано. Верните план в Минфин и укажите, что исправить.</span>
              </div>
            )}
            {!returning ? (
              <>
                {canApprove && (
                  <p className="review-destination">
                    <Icon name="arrow" size={16} />
                    {decision.destination}
                  </p>
                )}
                <div className="verdict-buttons">
                  {approval.actions.includes('approved') && (
                    <Button
                      disabled={disabled || sending || !canApprove}
                      onClick={() => void send('approved')}
                    >
                      {sending ? 'Отправляем…' : decision.action}
                    </Button>
                  )}
                  {approval.actions.includes('returned') && (
                    <Button
                      variant={hasIssues ? 'primary' : 'secondary'}
                      disabled={sending || disabled}
                      onClick={() => setReturning(true)}
                    >
                      Вернуть с причиной
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <form
                ref={returnForm}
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
                  placeholder="Что нужно исправить?"
                  hint="Минфин увидит, что нужно исправить в новой версии плана. Причина останется в истории."
                />
                <div className="verdict-buttons">
                  <Button
                    type="submit"
                    variant="danger"
                    disabled={disabled || sending || reason.trim().length < 3}
                  >
                    {sending ? 'Отправляем…' : 'Вернуть план'}
                  </Button>
                  <Button variant="ghost" onClick={() => setReturning(false)} disabled={sending}>
                    Отмена
                  </Button>
                </div>
              </form>
            )}
            {failure.error && (
              <p className="field-error" role="alert">
                {failure.error}
              </p>
            )}
          </section>
          <ApprovalRoute approval={approval} />
        </div>
      ) : (
        <ApprovalRoute approval={approval} />
      )}
      {!!shown?.length && (
        <section className="review-checks" aria-label="Сверка финконтроля">
          <h3>
            Сверка финконтроля
            {!checking && (
              <span>
                {good} из {shown.length}
              </span>
            )}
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
    </Card>
  );
}

/** В карточке решения и на карте плана виден один и тот же маршрут. */
export function ApprovalRoute({ approval }: { approval?: Approval }) {
  const current = approval?.decisions.filter((d) => d.current) ?? [];
  const stopped = current.find((d) => d.verdict === 'returned');
  return (
    <>
      {stopped && (
        <div className="review-mismatch">
          <strong>План возвращён в Минфин</strong>
          {stopped.reason}
        </div>
      )}
      <ol className="review-route" aria-label="Порядок утверждения">
        {STEPS.map((step) => {
          const row = current.find((d) => d.step === step.code);
          const now = approval?.next?.step === step.code;
          const entry = REVIEW[step.code];
          let state = entry.action;
          if (row) state = row.verdict === 'approved' ? entry.result : 'Возврат в Минфин';
          else if (stopped) state = 'Остановлено';
          else if (now) state = approval?.actions.length ? 'Ваше решение' : 'Ждём решения';
          return (
            <li
              key={step.code}
              aria-current={now ? 'step' : undefined}
              className={row ? row.verdict : now ? 'current' : ''}
            >
              <span aria-hidden="true" className="review-dot">
                {row ? <Icon name={row.verdict === 'approved' ? 'check' : 'close'} size={16} /> : null}
              </span>
              <div>
                <strong>
                  {step.code === 'signature' ? 'Руководитель Минфина' : agencyName(step.agency)}
                </strong>
                <span>{state}</span>
                {row && (
                  <small>
                    <time dateTime={row.at}>{formatDateTime(row.at)}</time>
                    <span>{row.author}</span>
                  </small>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </>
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
        subtitle="Каждая группировка показывает весь бюджет. Итоги разных группировок складывать нельзя."
      />
      <SelectField
        className="exchange-goals"
        label="Разрез"
        value={cut}
        onValueChange={(value) => setCut(value as keyof Allocation['cuts'])}
        options={CUTS}
      />
      <div className="table-scroll exchange-table">
        <table className="data-table plan-figures">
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
