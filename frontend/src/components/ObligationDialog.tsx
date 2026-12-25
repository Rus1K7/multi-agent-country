import { useMemo, useState } from 'react';
import { useApp } from '../state/AppContext';
import type { Obligation } from '../types';
import { parseDecimal, round } from '../lib/money';
import { Button, Icon, Modal } from './ui';
import {
  DateField,
  NumberField,
  SelectField,
  TextAreaField,
  TextField,
} from './fields';

function cloneObligation(value: Obligation): Obligation {
  return structuredClone(value);
}

export function ObligationDialog({
  index,
  onClose,
}: {
  index: number | null;
  onClose: () => void;
}) {
  const { currentPlan, updatePlan } = useApp();
  const source =
    index !== null && currentPlan ? currentPlan.obligations[index] : undefined;
  const [draft, setDraft] = useState<Obligation | null>(() =>
    source ? cloneObligation(source) : null,
  );
  const [addError, setAddError] = useState<string | null>(null);

  const total = useMemo(() => {
    if (!draft) return 0;
    return round(
      (parseDecimal(draft.volume) || 0) * (parseDecimal(draft.tariff) || 0) +
        (parseDecimal(draft.fixed) || 0),
      2,
    );
  }, [draft]);

  if (index === null || !currentPlan || !source || !draft) return null;

  const year = currentPlan.year || '2027';

  function patch(patchValue: Partial<Obligation>): void {
    setDraft((previous) => (previous ? { ...previous, ...patchValue } : previous));
  }

  function addScheduleCell(): void {
    setDraft((previous) => {
      if (!previous) return previous;
      const used = new Set(previous.schedule.map((cell) => cell.date));
      let date = `${year}-12-31`;
      if (used.has(date)) {
        const month = String(((previous.schedule.length % 12) + 1)).padStart(2, '0');
        date = `${year}-${month}-28`;
      }
      return {
        ...previous,
        schedule: [...previous.schedule, { date, amount: '' }],
      };
    });
  }

  function updateCell(cellIndex: number, field: 'date' | 'amount', value: string): void {
    setDraft((previous) => {
      if (!previous) return previous;
      const schedule = previous.schedule.map((cell, indexValue) =>
        indexValue === cellIndex ? { ...cell, [field]: value } : cell,
      );
      return { ...previous, schedule };
    });
  }

  function removeCell(cellIndex: number): void {
    setDraft((previous) =>
      previous
        ? { ...previous, schedule: previous.schedule.filter((_, indexValue) => indexValue !== cellIndex) }
        : previous,
    );
  }

  function addAllowedDate(): void {
    if (!draft) return;
    const used = new Set(draft.allowedDates);
    const preferred = [`${year}-06-30`, `${year}-12-31`, `${year}-03-31`, `${year}-09-30`];
    const date = preferred.find((entry) => !used.has(entry));
    if (!date) {
      setAddError('Укажите новую дату вручную после добавления строки.');
      setDraft({
        ...draft,
        allowedDates: [...draft.allowedDates, `${year}-12-31`],
        requested: { ...draft.requested, [`${year}-12-31`]: draft.requested[`${year}-12-31`] ?? '0' },
      });
      return;
    }
    setAddError(null);
    setDraft({
      ...draft,
      allowedDates: [...draft.allowedDates, date],
      requested: { ...draft.requested, [date]: draft.requested[date] ?? '0' },
    });
  }

  function updateAllowedDate(date: string, nextDate: string): void {
    setDraft((previous) => {
      if (!previous) return previous;
      const allowedDates = previous.allowedDates.map((entry) => (entry === date ? nextDate : entry));
      const requested = { ...previous.requested };
      requested[nextDate] = requested[date] ?? '0';
      if (nextDate !== date) delete requested[date];
      return { ...previous, allowedDates, requested };
    });
  }

  function updateRequested(date: string, value: string): void {
    setDraft((previous) =>
      previous ? { ...previous, requested: { ...previous.requested, [date]: value } } : previous,
    );
  }

  function removeAllowedDate(date: string): void {
    setDraft((previous) => {
      if (!previous) return previous;
      const requested = { ...previous.requested };
      delete requested[date];
      return {
        ...previous,
        allowedDates: previous.allowedDates.filter((entry) => entry !== date),
        requested,
      };
    });
  }

  function save(): void {
    if (!draft) return;
    const next = cloneObligation(draft);
    // Сохраняем только те даты, которые разрешены для гибкой строки.
    for (const key of Object.keys(next.requested)) {
      if (!next.allowedDates.includes(key)) delete next.requested[key];
    }
    updatePlan((plan) => {
      if (plan.obligations[index!]) plan.obligations[index!] = next;
    });
    onClose();
  }

  return (
    <Modal
      title={draft.basis || draft.recipient || 'Обязательство'}
      kicker="Строка реестра обязательств"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button onClick={save}>Сохранить строку</Button>
        </>
      }
    >
      <div className="obligation-form">
        <div className="form-grid form-grid--2">
          <TextField label="Получатель" value={draft.recipient} onValueChange={(value) => patch({ recipient: value })} />
          <TextField label="Ведомство" value={draft.agency} onValueChange={(value) => patch({ agency: value })} />
          <TextField label="Территория" value={draft.territory} onValueChange={(value) => patch({ territory: value })} />
          <TextField label="Основание" value={draft.basis} onValueChange={(value) => patch({ basis: value })} />
        </div>
        <div className="form-grid form-grid--4">
          <NumberField label="Объём" value={draft.volume} onValueChange={(value) => patch({ volume: value })} />
          <NumberField label="Тариф" value={draft.tariff} onValueChange={(value) => patch({ tariff: value })} unit="млн" />
          <NumberField label="Фиксированная часть" value={draft.fixed} onValueChange={(value) => patch({ fixed: value })} unit="млн" />
          <div className="form-readonly form-readonly--boxed">
            <span className="form-readonly-label">Итого по строке</span>
            <strong>{total.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} млн</strong>
            <span className="field-hint">объём × тариф + фиксированная часть</span>
          </div>
        </div>
        <div className="form-grid form-grid--2">
          <SelectField
            label="Категория"
            value={draft.category}
            onValueChange={(value) => patch({ category: value === 'debt' ? 'debt' : 'current' })}
            options={[
              { value: 'current', label: 'Текущие выплаты' },
              { value: 'debt', label: 'Погашение долга' },
            ]}
          />
          <SelectField
            label="Порядок оплаты"
            value={draft.paymentKind}
            onValueChange={(value) =>
              patch({ paymentKind: value === 'flexible' ? 'flexible' : value === 'interest' ? 'interest' : 'fixed' })
            }
            options={[
              { value: 'fixed', label: 'Фиксированный платёж' },
              { value: 'flexible', label: 'Гибкая выплата' },
              { value: 'interest', label: 'Проценты по займу' },
            ]}
          />
        </div>
        {draft.paymentKind !== 'flexible' ? (
          <section className="dialog-section">
            <div className="dialog-section-head">
              <h3>Сроки и суммы платежей</h3>
              <Button variant="secondary" size="sm" onClick={addScheduleCell}>
                <Icon name="plus" size={14} />
                Добавить дату
              </Button>
            </div>
            {draft.schedule.length === 0 ? (
              <p className="muted-text">Дат платежа нет. Добавьте хотя бы одну.</p>
            ) : (
              <div className="schedule-list">
                {draft.schedule.map((cell, cellIndex) => (
                  <div className="schedule-row" key={`${cell.date}-${cellIndex}`}>
                    <DateField
                      label="Дата платежа"
                      value={cell.date}
                      onValueChange={(value) => updateCell(cellIndex, 'date', value)}
                    />
                    <NumberField
                      label="Сумма"
                      value={cell.amount}
                      onValueChange={(value) => updateCell(cellIndex, 'amount', value)}
                      unit="млн"
                    />
                    <button
                      type="button"
                      className="icon-btn icon-btn--danger"
                      aria-label="Удалить дату платежа"
                      onClick={() => removeCell(cellIndex)}
                    >
                      <Icon name="trash" size={17} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {draft.paymentKind === 'fixed' && draft.schedule.length > 0 ? (
              <p className="field-hint">
                Для фиксированной строки годовая сумма должна сходиться с суммой платежей по датам.
                В кассовом примере именно эти даты участвуют в проверке доступности денег.
              </p>
            ) : null}
          </section>
        ) : (
          <section className="dialog-section">
            <div className="dialog-section-head">
              <h3>Гибкий график</h3>
              <Button variant="secondary" size="sm" onClick={addAllowedDate}>
                <Icon name="plus" size={14} />
                Добавить разрешённую дату
              </Button>
            </div>
            <p className="muted-text">
              Гибкую выплату можно переносить только между разрешёнными датами. Сервер выберет
              график с наименьшим отклонением от заявки.
            </p>
            {draft.allowedDates.length === 0 ? (
              <p className="muted-text">Разрешённых дат нет.</p>
            ) : (
              <div className="schedule-list">
                {draft.allowedDates.map((date) => (
                  <div className="schedule-row" key={date}>
                    <DateField
                      label="Разрешённая дата"
                      value={date}
                      onValueChange={(value) => updateAllowedDate(date, value)}
                    />
                    <NumberField
                      label="Запрошенная сумма"
                      value={draft.requested[date] ?? '0'}
                      onValueChange={(value) => updateRequested(date, value)}
                      unit="млн"
                    />
                    <button
                      type="button"
                      className="icon-btn icon-btn--danger"
                      aria-label={`Удалить разрешённую дату ${date}`}
                      onClick={() => removeAllowedDate(date)}
                    >
                      <Icon name="trash" size={17} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {addError ? <p className="field-error">{addError}</p> : null}
          </section>
        )}
        <TextAreaField
          label="Примечание"
          value={draft.note ?? ''}
          onValueChange={(value) => patch({ note: value })}
          rows={2}
        />
      </div>
    </Modal>
  );
}
