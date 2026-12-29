import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { exchangeApi, type ProcessView, type Task } from '../../api/exchangeClient';
import { parseList, useActionKey, useFormError } from '../../lib/actions';
import { agencyName, fieldValue } from '../../lib/exchange';
import { formatNumber, parseDecimal } from '../../lib/money';
import { NumberField, SelectField, TextField } from '../fields';
import { Badge, Button, Card, Icon } from '../ui';
import { MessageRoute } from './ExchangeLog';

const DEFAULT_UNTIL = '2027-12-31';

function describe(task: Task): { title: string; text: string } {
  switch (task.type) {
    case 'capacity.request':
      return {title:'Подтвердите рейсы Север — Юг',text:'Для мастерской нужно 10 рейсов. Укажите общее подтверждённое число рейсов с учётом уже известных.'};
    case 'guarantee.request':
      return {
        title: 'Подтвердите резерв на случай сбоя',
        text: 'Сколько пациентов останется под наблюдением при сбое системы? Укажите число из документа о резерве.',
      };
    case 'source.request':
      return {
        title: `Источник ${task.source_code} для проекта ${task.project_code}`,
        text: `Проект просит деньги на цель «${task.purpose}». Укажите, какие цели разрешены в перечне. Если оставить поле пустым, агент сообщит об отсутствии разрешённых целей.`,
      };
    case 'overlap.request':
      return {
        title: `Сверьте группу ${task.group_code} для проектов ${task.project_code} и ${task.other_project}`,
        text: `Период ${task.period}, ${formatNumber(task.seats)} мест. Передаются только код группы и число человек, списки остаются у вас.`,
      };
    case 'supply.request':
      return {
        title: `Подтвердите срок поставки для проекта ${task.project_code}`,
        text: `Споров о поставках больше обычного, поэтому срок нужно подтвердить. Поставка нужна к ${fieldValue(task.needed_by ?? '')}. Пока ответа нет, проект не штрафуют.`,
      };
    case 'cofinancing.request':
      return {
        title: `Подтвердите долю региона в субсидии ${task.project_code}`,
        text: `Полная стоимость ${formatNumber(task.full_cost)} млн. От региона нужно не меньше ${formatNumber(task.required_regional)} млн, это ${task.share_pct} %.`,
      };
  }
}

/** Запрос другого ведомства, на который агент не смог ответить сам, или исправление ответа. */
export function TaskCard({
  task,
  correction = false,
  view,
  disabled,
  onSent,
  onError,
}: {
  task: Task;
  correction?: boolean;
  view: ProcessView;
  disabled: boolean;
  onSent: () => void;
  onError: (reason: unknown) => void;
}) {
  const [amount, setAmount] = useState('');
  const [purposes, setPurposes] = useState('');
  const [overlap, setOverlap] = useState('');
  const [delivery, setDelivery] = useState('');
  const [evidence, setEvidence] = useState('');
  const [validUntil, setValidUntil] = useState(task.deadline ?? DEFAULT_UNTIL);
  const [sending, setSending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const location = useLocation();
  useEffect(() => {
    if (correction || location.state?.requestId !== task.request_id) return;
    // После перехода из журнала оболочка прокручивает страницу вверх.
    const frame = requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [correction, location, task.request_id]);
  const key = useActionKey();
  const failure = useFormError(onError);
  const { title, text } = describe(task);
  const count = parseDecimal(amount);
  const isGuarantee = task.type === 'guarantee.request';
  const isMoney = task.type === 'cofinancing.request';
  const isTrips = task.type === "capacity.request";
  const needsCount = isTrips || isMoney || isGuarantee || task.type === 'overlap.request';
  const countValid =
    count >= 0 && (isMoney ? /^\d+([.,]\d{1,6})?$/.test(amount.trim()) : Number.isInteger(count));
  const ready =
    Boolean(evidence.trim() && validUntil) &&
    (!needsCount || countValid) &&
    (task.type !== 'overlap.request' || overlap !== '') &&
    (task.type !== 'supply.request' || delivery !== '');
  const canShowExample =
    isGuarantee && !correction && task.project_code === 'B' && task.minimum === 9000 && !amount && !evidence;
  const minimum = isGuarantee ? task.minimum : isMoney ? parseDecimal(task.required_regional) : undefined;
  const belowMinimum = minimum != null && countValid && count < minimum;

  function feedback() {
    if (belowMinimum) {
      return isGuarantee
        ? 'Охват ниже минимума. Отправьте фактическое число, даже если его недостаточно для допуска.'
        : 'Сумма меньше требуемой доли. Укажите сумму, которую регион действительно может выделить.';
    }
    if (isGuarantee && countValid && minimum != null) {
      return evidence.trim() && validUntil
        ? 'Охвата достаточно. Минздрав проверит подтверждение и сообщит решение Минфину.'
        : 'Охвата достаточно. Укажите код документа и проверьте срок действия.';
    }
    if (task.type === 'source.request' && !purposes.trim()) {
      return 'С пустым перечнем вы сообщите, что для этого источника нет разрешённых целей.';
    }
    return isGuarantee
      ? 'Минздрав проверит охват и сообщит Минфину, можно ли допустить проект.'
      : `Ответ получит ${agencyName(task.sender)}. Сведения будут учтены при проверке плана.`;
  }

  function edit(setter: (value: string) => void): (value: string) => void {
    return (next) => {
      key.reset(); // Другие данные — другое действие.
      setter(next);
    };
  }

  function answer(): Record<string, unknown> {
    if (isTrips) return { confirmed_total: count, unit: 'trip' };
    if (task.type === 'guarantee.request') return { guaranteed: count, unit: task.unit };
    if (task.type === 'supply.request') return { delivery_date: delivery };
    if (isMoney) return { regional: amount.trim().replace(',', '.') };
    if (task.type === 'overlap.request') return { overlap: overlap === 'yes', people: count };
    return { allowed_purposes: parseList(purposes) };
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (disabled || sending || !ready) return;
    setSending(true);
    failure.clear();
    try {
      await exchangeApi.respond(
        view.process_id,
        view.revision,
        task.request_id,
        {
          ...answer(),
          evidence_code: evidence.trim(),
          territory: task.territory,
          valid_until: `${validUntil}T23:59:59Z`,
        },
        key.current(),
      );
      key.reset();
      // Поля очищаются: если вопрос останется открытым, второй ответ не уйдёт случайно.
      setAmount('');
      setPurposes('');
      setOverlap('');
      setDelivery('');
      setEvidence('');
      onSent();
    } catch (reason) {
      failure.report(reason);
    } finally {
      setSending(false);
    }
  }

  return (
    <Card className="exchange-task agency-request">
      <div className="request-route">
        <strong>{correction ? 'Исправление' : 'Входящий запрос'}</strong>
        <MessageRoute
          sender={correction ? view.agency : task.sender}
          recipient={correction ? task.sender : view.agency}
        />
        {isGuarantee && <span>Проект {task.project_code}</span>}
        {task.escalated && <Badge tone="warning">Ответ просрочен, его можно отправить</Badge>}
      </div>
      <div className="request-heading">
        <div>
          <h2 ref={heading} tabIndex={-1} className="card-title">
            {title}
          </h2>
          <p>{text}</p>
        </div>
        {isGuarantee && minimum != null && (
          <div className="request-limit">
            Минимум для допуска <strong>{formatNumber(minimum)} чел.</strong>
          </div>
        )}
      </div>
      <form onSubmit={(event) => void submit(event)}>
        <div className={'form-grid ' + (task.type === 'overlap.request' ? 'form-grid--4' : 'form-grid--3')}>
          {task.type === 'source.request' ? (
            <TextField
              label="Разрешённые цели через запятую"
              value={purposes}
              onValueChange={edit(setPurposes)}
              disabled={sending}
            />
          ) : null}
          {task.type === 'overlap.request' ? (
            <SelectField
              label="Группа общая?"
              value={overlap}
              onValueChange={edit(setOverlap)}
              options={[
                { value: '', label: 'Выберите ответ' },
                { value: 'yes', label: 'Да, одни и те же люди' },
                { value: 'no', label: 'Нет, группы разные' },
              ]}
              disabled={sending}
            />
          ) : null}
          {needsCount ? (
            <NumberField
              label={
                isMoney
                  ? 'Регион подтверждает'
                  : isTrips ? 'Всего подтверждено рейсов'
                  : task.type === 'overlap.request'
                    ? 'Человек в группе'
                    : 'Гарантированный охват'
              }
              value={amount}
              placeholder={isGuarantee ? 'Число пациентов' : undefined}
              onValueChange={edit(setAmount)}
              unit={isMoney ? 'млн' : isTrips ? 'рейсов' : 'чел.'}
              inputMode={isMoney ? 'decimal' : 'numeric'}
              error={
                amount && !countValid ? (isMoney ? 'Укажите сумму.' : 'Укажите целое число.') : undefined
              }
              disabled={sending}
              required
            />
          ) : null}
          {task.type === 'supply.request' ? (
            <div className="field">
              <label htmlFor={`delivery-${task.request_id}`} className="field-label">
                Дата поставки
              </label>
              <div className="input-wrap">
                <input
                  id={`delivery-${task.request_id}`}
                  type="date"
                  required
                  className="input"
                  value={delivery}
                  onChange={(event) => edit(setDelivery)(event.target.value)}
                  disabled={sending}
                />
              </div>
            </div>
          ) : null}
          <TextField
            label="Код документа"
            value={evidence}
            onValueChange={edit(setEvidence)}
            placeholder="Например, RES-7"
            disabled={sending}
            required
          />
          <div className="field">
            <label htmlFor={`until-${task.request_id}`} className="field-label">
              Действует до <span aria-hidden="true" className="required">*</span>
            </label>
            <div className="input-wrap">
              <input
                id={`until-${task.request_id}`}
                type="date"
                required
                className="input"
                value={validUntil}
                onChange={(event) => edit(setValidUntil)(event.target.value)}
                disabled={sending}
              />
            </div>
          </div>
        </div>
        {failure.error ? (
          <p className="field-error" role="alert">
            {failure.error}
          </p>
        ) : null}
        <div className="request-actions">
          <div className="request-context">
            {canShowExample && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  edit(setAmount)('9000');
                  edit(setEvidence)('RES-7');
                }}
              >
                Заполнить пример
              </Button>
            )}
            <p className={belowMinimum ? 'is-below' : ''} role="status">
              {belowMinimum && <Icon name="warning" size={16} />}
              {feedback()}
            </p>
          </div>
          <Button type="submit" disabled={disabled || sending || !ready}>
            {sending ? 'Отправляем…' : correction ? 'Отправить исправление' : 'Отправить ответ'}
            <Icon name="arrow" size={16} />
          </Button>
        </div>
      </form>
    </Card>
  );
}
