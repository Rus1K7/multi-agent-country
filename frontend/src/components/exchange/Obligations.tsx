import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CashRow, Obligation, ScheduleKind } from '../../api/exchangeClient';
import { AGENCIES, SOURCES, agencyName, dayText } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import {
  DATES,
  EMPTY_FORM,
  SCHEDULES,
  annualOf,
  formOf,
  rowOf,
  paymentPreview,
  type ObligationForm,
} from '../../lib/obligations';
import { NumberField, SelectField, TextField } from '../fields';
import { Button, Card, CardHead } from '../ui';
import './obligations-editor.css';
import { usePlanEditor } from './usePlanEditor';

const OWNERS = ['HEALTH', 'SCIENCE', 'EDU', 'LABOUR', 'TREASURY', 'FINANCE'].map((code) => ({
  value: code,
  label: AGENCIES[code],
}));

/** Реестр обязательств: договоры, сроки и заявки. Правка создаёт новую версию плана. */
export function ObligationsCard({
  planId,
  focusCode,
  shortfall,
  onFocusChange,
  disabled,
  onSaved,
  onError,
}: {
  planId?: number;
  focusCode?: string;
  shortfall?: CashRow;
  onFocusChange: (code?: string) => void;
  disabled: boolean;
  onSaved: () => void;
  onError: (reason: unknown) => void;
}) {
  const [form, setForm] = useState<ObligationForm | null>(null);
  const [adding, setAdding] = useState(false);
  const { plan, saving, save, error, touched, blocked } = usePlanEditor(planId, onSaved, onError);

  const register = plan?.inputs?.budget?.obligations;
  const focused =
    focusCode && register && Object.hasOwn(register, focusCode) ? register[focusCode] : undefined;
  const opened = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focusCode) {
      if (opened.current) setForm(null);
      opened.current = undefined;
      return;
    }
    const key = planId + '-' + focusCode;
    if (!register || opened.current === key) return;
    opened.current = key;
    setAdding(false);
    setForm(focused ? formOf(focusCode, focused) : null);
  }, [register, focusCode, focused, planId]);
  if (!plan) return <p role="status">Загружаем обязательства…</p>;
  if (!register)
    return error ? (
      <p className="field-error" role="alert">
        {error}
      </p>
    ) : (
      <p>В этом плане нет реестра обязательств</p>
    );
  const locked = disabled || saving || blocked;
  const row = form ? rowOf(form) : undefined;

  function open(next: ObligationForm | null, isNew: boolean): void {
    touched();
    setAdding(isNew);
    setForm(next);
    if (!isNew) onFocusChange(next?.code);
  }

  function edit(patch: Partial<ObligationForm>): void {
    touched();
    setForm((previous) => (previous ? { ...previous, ...patch } : previous));
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!form || !row) return;
    const object = `obligation:${form.code.trim().toUpperCase()}`;
    const territory = !adding && register?.[form.code]?.territory;
    const value = territory ? { ...row, territory } : row;
    if (await save([{ object, field: adding ? 'new' : 'terms', value }])) {
      setForm(null);
      setAdding(false);
    }
  }

  function dateFields(name: 'values' | 'min' | 'max', label: string, unit: string) {
    return DATES.map((day, index) => (
      <NumberField
        key={`${name}-${day}`}
        label={`${label} ${dayText(day)}`}
        unit={unit}
        value={form![name][index]}
        onValueChange={(value) => edit({ [name]: form![name].map((old, i) => (i === index ? value : old)) })}
        disabled={locked}
      />
    ));
  }

  const issue =
    shortfall &&
    form &&
    !adding &&
    form.code === focusCode &&
    (!shortfall.codes?.length || shortfall.codes.includes(form.code))
      ? shortfall
      : undefined;
  const projection = issue && row && focused ? paymentPreview(focused, row, issue) : undefined;
  const suggested = projection?.suggestedQuantity;
  const annual = projection?.annual ?? (row ? formatNumber(annualOf(row)) : undefined);
  return (
    <Card className="ob-register">
      {!form ? (
        <>
          <CardHead
            title="Реестр обязательств"
            subtitle="Проценты, погашение займа и прочие выплаты учтены общей суммой"
            actions={
              <Button variant="secondary" size="sm" disabled={locked} onClick={() => open(EMPTY_FORM, true)}>
                Добавить обязательство
              </Button>
            }
          />
          {focusCode && !focused && (
            <div role="alert" className="ob-notice">
              В текущей версии договора {focusCode} нет. Выберите строку из реестра.
              <Button size="sm" variant="ghost" onClick={() => onFocusChange()}>
                Закрыть
              </Button>
            </div>
          )}
          <div className="table-scroll">
            <table className="data-table preparation-list">
              <thead>
                <tr>
                  <th scope="col">Обязательство</th>
                  <th scope="col">За год, млн</th>
                  <th scope="col">Сроки</th>
                  <th scope="col">
                    <span className="visually-hidden">Действия</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(register).map(([code, item]) => (
                  <tr key={code}>
                    <th scope="row">
                      {item.title}
                      <div className="muted-text">
                        {code}, {agencyName(item.agency)}, {SOURCES[item.source] ?? item.source}
                      </div>
                    </th>
                    <td data-label="За год, млн">{formatNumber(annualOf(item))}</td>
                    <td data-label="Сроки">{scheduleText(item)}</td>
                    <td>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={locked}
                        onClick={() => open(formOf(code, item), false)}
                      >
                        Изменить
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={locked}
                        onClick={() =>
                          void save([{ object: `obligation:${code}`, field: 'terms', value: null }])
                        }
                      >
                        Убрать
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <form className="ob-editor" onSubmit={(event) => void submit(event)}>
          <CardHead
            title="Реестр обязательств"
            actions={
              <div className="ob-actions">
                <Button
                  type="submit"
                  disabled={locked || !row || !form.code.trim() || !form.title.trim() || !form.basis.trim()}
                >
                  {saving ? 'Сохраняем…' : 'Сохранить новую версию плана'}
                </Button>
                <Button variant="secondary" disabled={saving} onClick={() => open(null, false)}>
                  Отмена
                </Button>
              </div>
            }
          />
          <h3>{adding ? 'Новое обязательство' : form.code + ' · ' + register[form.code]?.title}</h3>
          {issue && suggested && (
            <div className="ob-limit">
              <span>
                К {dayText(issue.date)} при этом тарифе доступно до <b>{formatNumber(suggested)} ед.</b>
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={locked}
                onClick={() => edit({ quantity: suggested })}
              >
                Подставить {formatNumber(suggested)}
              </Button>
            </div>
          )}
          <div className="form-grid form-grid--3">
            <NumberField
              label="Количество"
              value={form.quantity}
              onValueChange={(quantity) => edit({ quantity })}
              disabled={locked}
            />
            <NumberField
              label="Тариф"
              unit="млн"
              value={form.tariff}
              onValueChange={(tariff) => edit({ tariff })}
              disabled={locked}
            />
            <NumberField
              label="Фиксированная часть"
              unit="млн"
              value={form.fixed}
              onValueChange={(fixed) => edit({ fixed })}
              disabled={locked}
            />
          </div>
          <div
            className={'ob-totals' + (projection ? (projection.deficit ? ' ob-gap' : ' ob-covered') : '')}
            aria-live="polite"
          >
            <div>
              <span>За год</span>
              <b>{annual ? annual + ' млн' : 'Проверьте числа'}</b>
              {row && (
                <small>
                  {form.quantity.trim() || '0'} × {form.tariff.trim() || '0'}
                  {Number(row.fixed) > 0 ? ' + ' + form.fixed : ''}
                </small>
              )}
            </div>
            {issue && projection ? (
              <>
                <div>
                  <span>По договору к {dayText(issue.date)}</span>
                  <b>{projection.amount} млн</b>
                  {projection.share !== null && <small>{projection.share} % годовой суммы</small>}
                </div>
                <div>
                  <span>Всего нужно к сроку</span>
                  <b>{projection.need} млн</b>
                  <small>В расчёте было {formatNumber(issue.need)} млн</small>
                </div>
                <div>
                  <span>Доступно к сроку</span>
                  <b>{projection.limit} млн</b>
                </div>
                <div className="ob-verdict">
                  <b>
                    {projection.deficit
                      ? 'Не хватает ' + projection.deficit + ' млн'
                      : 'Денег к сроку хватает'}
                  </b>
                  <small>Другие даты проверим после отправки</small>
                </div>
              </>
            ) : issue ? (
              <p>
                В расчёте к {dayText(issue.date)} не хватало {formatNumber(-Number(issue.left))} млн. Новую
                сумму по этому графику проверит повторное согласование.
              </p>
            ) : null}
          </div>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <h4>Условия договора и платежи</h4>
          <div className="form-grid form-grid--3">
            <TextField
              label="Код"
              value={form.code}
              onValueChange={(code) => edit({ code })}
              disabled={locked || !adding}
              hint={adding ? 'Например, RP-3' : undefined}
              required
            />
            <TextField
              label="Название"
              value={form.title}
              onValueChange={(title) => edit({ title })}
              disabled={locked}
              required
            />
            <TextField
              label="Основание"
              value={form.basis}
              onValueChange={(basis) => edit({ basis })}
              disabled={locked}
              hint="Договор или закон"
              required
            />
            <SelectField
              label="Владелец"
              value={form.agency}
              onValueChange={(agency) => edit({ agency })}
              disabled={locked}
              options={OWNERS}
            />
            <SelectField
              label="Источник"
              value={form.source}
              onValueChange={(source) => edit({ source })}
              disabled={locked}
              options={Object.entries(SOURCES).map(([value, label]) => ({ value, label }))}
            />
            <SelectField
              label="График"
              value={form.kind}
              onValueChange={(kind) => edit({ kind: kind as ScheduleKind })}
              disabled={locked}
              options={Object.entries(SCHEDULES).map(([value, label]) => ({ value, label }))}
            />
            {form.kind === 'shares'
              ? dateFields('values', 'Доля', '%')
              : dateFields('values', form.kind === 'amounts' ? 'Платёж' : 'Заявка на', 'млн')}
            {form.kind === 'options'
              ? form.options.flatMap((option, number) =>
                  DATES.map((day, index) => (
                    <NumberField
                      key={`option-${number}-${day}`}
                      label={`График ${number + 2}, ${dayText(day)}`}
                      unit="млн"
                      value={option[index]}
                      disabled={locked}
                      onValueChange={(value) =>
                        edit({
                          options: form.options.map((old, i) =>
                            i === number ? old.map((x, j) => (j === index ? value : x)) : old,
                          ),
                        })
                      }
                    />
                  )),
                )
              : null}
            {form.kind === 'flexible' ? dateFields('min', 'Не меньше', 'млн') : null}
            {form.kind === 'flexible' ? dateFields('max', 'Не больше', 'млн') : null}
          </div>
          {form.kind === 'options' ? (
            <div>
              {form.options.length < 4 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={locked}
                  onClick={() => edit({ options: [...form.options, ['', '', '']] })}
                >
                  Ещё один график
                </Button>
              ) : null}
              {form.options.length > 1 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={locked}
                  onClick={() => edit({ options: form.options.slice(0, -1) })}
                >
                  Убрать последний
                </Button>
              ) : null}
            </div>
          ) : null}

          <small>Если поле срока пустое, платёж на эту дату не предусмотрен.</small>
        </form>
      )}
      {!form && error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}

function scheduleText(row: Obligation): string {
  const unit = row.schedule.kind === 'shares' ? ' %' : '';
  const dates = (values: Record<string, string>) =>
    DATES.filter((day) => values[day] !== undefined)
      .map((day) => `${dayText(day)} — ${formatNumber(values[day])}${unit}`)
      .join('; ');
  const asked = dates(row.schedule.values);
  if (row.schedule.kind === 'flexible') return `Можно подвинуть, просят: ${asked}`;
  return [asked, ...(row.schedule.options ?? []).map(dates)].join(', или ');
}
