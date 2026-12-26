import { useState, type FormEvent } from 'react';
import type { Obligation, ScheduleKind } from '../../api/exchangeClient';
import { AGENCIES, SOURCES, agencyName, dayText } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { DATES, EMPTY_FORM, SCHEDULES, annualOf, formOf, rowOf, type ObligationForm } from '../../lib/obligations';
import { NumberField, SelectField, TextField } from '../fields';
import { Button, Card, CardHead } from '../ui';
import { usePlanEditor } from './usePlanEditor';

const OWNERS = ['HEALTH', 'SCIENCE', 'EDU', 'LABOUR', 'TREASURY', 'FINANCE'].map((code) => ({ value: code, label: AGENCIES[code] }));

/** Реестр обязательств: договоры, сроки и заявки. Правка создаёт новую версию плана. */
export function ObligationsCard({
  planId,
  disabled,
  onSaved,
  onError,
}: {
  planId?: number;
  disabled: boolean;
  onSaved: () => void;
  onError: (reason: unknown) => void;
}) {
  const [form, setForm] = useState<ObligationForm | null>(null);
  const [adding, setAdding] = useState(false);
  const { plan, saving, save, error, touched } = usePlanEditor(planId, onSaved, onError);

  const register = plan?.inputs?.budget?.obligations;
  if (!register) return null;
  const locked = disabled || saving;
  const row = form ? rowOf(form) : undefined;

  function open(next: ObligationForm | null, isNew: boolean): void {
    touched();
    setAdding(isNew);
    setForm(next);
  }

  function edit(patch: Partial<ObligationForm>): void {
    touched();
    setForm((previous) => (previous ? { ...previous, ...patch } : previous));
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!form || !row) return;
    const object = `obligation:${form.code.trim().toUpperCase()}`;
    if (await save([{ object, field: adding ? 'new' : 'terms', value: row }])) setForm(null);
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

  return (
    <Card>
      <CardHead
        title="Реестр обязательств"
        subtitle="Договоры и сроки платежей. Остальные текущие выплаты, проценты и погашение займа учтены сводной суммой."
        actions={
          form ? undefined : (
            <Button variant="secondary" size="sm" disabled={locked} onClick={() => open(EMPTY_FORM, true)}>
              Добавить обязательство
            </Button>
          )
        }
      />
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Обязательство</th>
              <th scope="col">За год, млн</th>
              <th scope="col">Сроки</th>
              <th scope="col"><span className="visually-hidden">Действия</span></th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(register).map(([code, item]) => (
              <tr key={code}>
                <th scope="row">
                  {item.title}
                  <div className="muted-text">{code}, {agencyName(item.agency)}, {SOURCES[item.source] ?? item.source}</div>
                </th>
                <td>{formatNumber(annualOf(item))}</td>
                <td>{scheduleText(item)}</td>
                <td>
                  <Button variant="ghost" size="sm" disabled={locked} onClick={() => open(formOf(code, item), false)}>Изменить</Button>
                  <Button variant="ghost" size="sm" disabled={locked}
                    onClick={() => void save([{ object: `obligation:${code}`, field: 'terms', value: null }])}>
                    Убрать
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {form ? (
        <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
          <div className="form-grid form-grid--3">
            <TextField label="Код" value={form.code} onValueChange={(code) => edit({ code })} disabled={locked || !adding} hint="Например, RP-3" required />
            <TextField label="Название" value={form.title} onValueChange={(title) => edit({ title })} disabled={locked} required />
            <TextField label="Основание" value={form.basis} onValueChange={(basis) => edit({ basis })} disabled={locked} hint="Договор или закон" required />
            <SelectField label="Владелец" value={form.agency} onValueChange={(agency) => edit({ agency })} disabled={locked} options={OWNERS} />
            <SelectField label="Источник" value={form.source} onValueChange={(source) => edit({ source })} disabled={locked}
              options={Object.entries(SOURCES).map(([value, label]) => ({ value, label }))} />
            <SelectField label="График" value={form.kind} onValueChange={(kind) => edit({ kind: kind as ScheduleKind })} disabled={locked}
              options={Object.entries(SCHEDULES).map(([value, label]) => ({ value, label }))} />
            <NumberField label="Количество" value={form.quantity} onValueChange={(quantity) => edit({ quantity })} disabled={locked} />
            <NumberField label="Тариф" unit="млн" value={form.tariff} onValueChange={(tariff) => edit({ tariff })} disabled={locked} />
            <NumberField label="Фиксированная часть" unit="млн" value={form.fixed} onValueChange={(fixed) => edit({ fixed })} disabled={locked} />
            {form.kind === 'shares' ? dateFields('values', 'Доля', '%') : dateFields('values', form.kind === 'amounts' ? 'Платёж' : 'Заявка на', 'млн')}
            {form.kind === 'options' ? form.options.flatMap((option, number) => DATES.map((day, index) => (
              <NumberField key={`option-${number}-${day}`} label={`График ${number + 2}, ${dayText(day)}`} unit="млн"
                value={option[index]} disabled={locked}
                onValueChange={(value) => edit({
                  options: form.options.map((old, i) => (i === number ? old.map((x, j) => (j === index ? value : x)) : old)),
                })} />
            ))) : null}
            {form.kind === 'flexible' ? dateFields('min', 'Не меньше', 'млн') : null}
            {form.kind === 'flexible' ? dateFields('max', 'Не больше', 'млн') : null}
          </div>
          {form.kind === 'options' ? (
            <div>
              {form.options.length < 4 ? (
                <Button variant="ghost" size="sm" disabled={locked} onClick={() => edit({ options: [...form.options, ['', '', '']] })}>
                  Ещё один график
                </Button>
              ) : null}
              {form.options.length > 1 ? (
                <Button variant="ghost" size="sm" disabled={locked} onClick={() => edit({ options: form.options.slice(0, -1) })}>
                  Убрать последний
                </Button>
              ) : null}
            </div>
          ) : null}
          <p className="muted-text">
            За год: {row ? `${formatNumber(annualOf(row))} млн` : 'проверьте числа'}. В пустой срок платить нельзя.
          </p>
          <div className="card-footer-actions">
            <Button type="submit" disabled={locked || !row || !form.code.trim() || !form.title.trim() || !form.basis.trim()}>
              {saving ? 'Сохраняем…' : 'Сохранить новую версию плана'}
            </Button>
            <Button variant="ghost" onClick={() => open(null, false)} disabled={saving}>Отмена</Button>
          </div>
        </form>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </Card>
  );
}

function scheduleText(row: Obligation): string {
  const unit = row.schedule.kind === 'shares' ? ' %' : '';
  const dates = (values: Record<string, string>) => DATES.filter((day) => values[day] !== undefined)
    .map((day) => `${dayText(day)} — ${formatNumber(values[day])}${unit}`).join('; ');
  const asked = dates(row.schedule.values);
  if (row.schedule.kind === 'flexible') return `Можно подвинуть, просят: ${asked}`;
  return [asked, ...(row.schedule.options ?? []).map(dates)].join(', или ');
}
