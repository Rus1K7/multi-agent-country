import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { catalogApi, type CatalogIndicator } from '../api/catalogClient';
import { NumberField, SelectField, TextAreaField, TextField } from '../components/fields';
import { Badge, Button, Card, CardHead, InfoNote, PageHeader } from '../components/ui';
import { messageOf, useSend } from '../lib/actions';
import { FIELDS, METHODS, PERIODS, gapText, partsFromText, partsToText, valueText, verdict } from '../lib/catalog';
import type { Tone } from '../lib/exchange';
import { moneyFromText } from '../lib/facts';
import { formatNumber } from '../lib/money';
import { ApiError } from '../types';
import { useSeat } from './SeatShell';
import '../knowledge.css';
import '../agency-inbox.css';

const STATUS: Record<CatalogIndicator['status'], { label: string; tone: Tone }> = {
  draft: { label: 'Нужны данные', tone: 'warning' },
  training: { label: 'Учебный ряд', tone: 'info' },
  confirmed: { label: 'Подтверждён', tone: 'success' },
  excluded: { label: 'Исключён', tone: 'neutral' },
};
const DIRECTIONS = { more: 'Чем больше, тем лучше', less: 'Чем меньше, тем лучше', watch: 'Только наблюдение' };
const INTERVAL = { month: 'месяц', quarter: 'квартал', year: 'год' };

/** Каталог показателей ведомства: паспорта, план и факт за месяц, квартал и год. */
export default function IndicatorsPage() {
  const { user, leave } = useSeat();
  const [period, setPeriod] = useState('2027-Q1');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<CatalogIndicator[] | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const last = useRef<string | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (opened) {
      last.current = opened;
      back.current?.focus();
    } else if (last.current) {
      document.getElementById('indicator-' + last.current)?.focus();
    }
  }, [opened]);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const report = useCallback((reason: unknown): void => {
    if (reason instanceof ApiError && reason.status === 401) leave();
    else setError(messageOf(reason));
  }, [leave]);

  useEffect(() => {
    let active = true;
    catalogApi.indicators(period)
      .then((next) => {
        if (!active) return;
        setItems(next.items);
        setError(null);
      })
      .catch((reason: unknown) => { if (active) report(reason); });
    return () => { active = false; };
  }, [period, reload, report]);

  const mine = items?.some((item) => item.mine) ?? false;
  const current = items?.find((item) => item.code === opened);
  const needle = query.trim().toLocaleLowerCase('ru');
  const matches = items?.filter((item) =>
    (item.code + ' ' + item.title).toLocaleLowerCase('ru').includes(needle),
  ) ?? [];
  const saved = () => setReload((value) => value + 1);
  return (
    <div className="indicator-page">
      <PageHeader
        title={current?.mine ? current.title : 'Показатели'}
        description={current?.mine ? `Показатель ${current.code} · ${current.unit}` : !items ? undefined : mine
          ? 'Выберите показатель, чтобы внести план или факт. Итоги за квартал и год рассчитываются автоматически.'
          : 'Согласованные паспорта ведомств. Ряды по месяцам остаются у владельцев.'}
      />
      {error ? <InfoNote tone="danger" title="Не удалось выполнить действие">{error}</InfoNote> : null}
      {!items && !error && <p role="status">Загружаем показатели…</p>}
      {items && !current?.mine ? (
        <Card>
          {items.length > 0 && (
            <div className="indicator-tools">
              <label className="field">
                <span className="field-label">Поиск по показателям</span>
                <input type="search" className="input" placeholder="Название или код"
                  value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
              {mine && <SelectField className="exchange-goals" label="Показать за" value={period} onValueChange={setPeriod}
                options={PERIODS.map(({ value, label }) => ({ value, label }))} />}
            </div>
          )}
          {items.length > 0 && !matches.length && (
            <p role="status">Таких показателей нет. <button className="text-link" type="button" onClick={() => setQuery('')}>Показать все</button></p>
          )}
          {matches.length > 0 && <div className="table-scroll exchange-table">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Показатель</th>
                  <th scope="col">База и цель</th>
                  {mine ? <><th scope="col">План</th><th scope="col">Факт</th><th scope="col">Итог</th></> : null}
                  <th scope="col">Паспорт</th>
                </tr>
              </thead>
              <tbody>
                {matches.map((item) => {
                  const result = verdict(item);
                  const hidden = item.plan === null;
                  return (
                    <tr key={item.code}>
                      <th scope="row">
                        {item.mine ? (
                          <button id={'indicator-' + item.code} type="button" className="kg-link" onClick={() => setOpened(item.code)}>
                            {item.title}
                          </button>
                        ) : item.title}
                        <div className="muted-text">{item.code} · {item.unit} · {item.in_plan?'Месяц и год':INTERVAL[item.size]}</div>
                      </th>
                      <td data-label="База и цель">
                        {formatNumber(item.base)}
                        <div className="muted-text">цель {formatNumber(item.target)}</div>
                      </td>
                      {mine ? (
                        <>
                          <td data-label="План">{valueText(item.plan)}<div className="muted-text">{gapText(item.plan)}</div></td>
                          <td data-label="Факт">{valueText(item.fact)}<div className="muted-text">{gapText(item.fact)}</div></td>
                          <td data-label="Итог">
                            {result ? <Badge tone={result.tone}>{result.label}</Badge> : null}
                            <div className="muted-text">
                              {item.execution_pct ? `${formatNumber(item.execution_pct)} % плана` : hidden ? 'считают реже' : ''}
                            </div>
                          </td>
                        </>
                      ) : null}
                      <td data-label="Паспорт">
                        <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
                        {item.reason ? <div className="muted-text">{item.reason}</div> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>}
          {items.length ? null : <p className="muted-text">У ведомства «{user.agency_name}» своего каталога нет.</p>}
        </Card>
      ) : null}
      {current?.mine ? (
        <>
          <button ref={back} type="button" className="btn btn--secondary btn--sm" onClick={() => setOpened(null)}>
            ← Все показатели
          </button>
          <ValueCard key={`value-${current.code}`} item={current} viewed={period} onSaved={saved} onError={report} />
          {current.in_plan ? null : (
            <PassportCard key={`passport-${current.code}-${current.version}`} item={current} onSaved={saved} onError={report} />
          )}
        </>
      ) : null}
    </div>
  );
}

interface Shared {
  item: CatalogIndicator;
  onSaved: () => void;
  onError: (reason: unknown) => void;
}

function ValueCard({ item, viewed, onSaved, onError }: Shared & { viewed: string }) {
  const options = PERIODS.filter((row) => row.size === item.size || (item.in_plan && row.size === 'month'));
  const [period, setPeriod] = useState(options.some((row) => row.value === viewed) ? viewed : options[0].value);
  const [kind, setKind] = useState<'plan' | 'fact'>('fact');
  const [form, setForm] = useState<Record<string, string>>({});
  const [evidence, setEvidence] = useState('');
  const { sending, send, error } = useSend({ onSaved, onError });
  const parts = partsFromText(item.method, form);
  const entries = item.entries ?? [];
  const known = entries.find((row) => row.period === period && row.kind === kind);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const done = await send((key) => catalogApi.saveValue(item.code, {
      kind, period, parts, evidence_code: evidence.trim(), corrects: known?.id ?? null,
    }, key));
    if (done) {
      setForm({});
      setEvidence('');
    }
  }

  if (item.status === 'excluded') return null;
  return (
    <Card>
      <CardHead title="План и факт" subtitle={`${DIRECTIONS[item.direction]}. Расчёт за квартал и год — ${METHODS[item.method]}.`} />
      <form className="exchange-riskform" onSubmit={(event) => void submit(event)}>
        <div className="form-grid form-grid--4">
          <SelectField label="Период" value={period} onValueChange={setPeriod} disabled={sending}
            options={options.map(({ value, label }) => ({ value, label }))} />
          <SelectField label="Что вносим" value={kind} onValueChange={(value) => setKind(value as 'plan' | 'fact')} disabled={sending}
            options={[{ value: 'fact', label: 'Факт' }, { value: 'plan', label: 'План' }]} />
          {FIELDS[item.method].map(({ name, label, hint }) => (
            <TextField key={name} label={label} hint={hint} value={form[name] ?? ''} disabled={sending} required
              onValueChange={(value) => setForm((previous) => ({ ...previous, [name]: value }))} />
          ))}
          <TextField label="Документ" value={evidence} onValueChange={setEvidence} disabled={sending} required hint="Например, Отчёт 3" />
        </div>
        {known ? <p className="muted-text">За этот период запись уже есть. Новая исправит её, прежняя останется в истории.</p> : null}
        <div className="card-footer-actions">
          <Button type="submit" disabled={sending || !parts || !evidence.trim()}>
            {sending ? 'Сохраняем…' : known ? 'Исправить' : 'Внести'}
          </Button>
        </div>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </form>
      {entries.length ? (
        <ul className="kg-links">
          {entries.map((row) => (
            <li key={row.id}>
              {PERIODS.find((option) => option.value === row.period)?.label}, {row.kind === 'plan' ? 'план' : 'факт'}:{' '}
              {Object.values(partsToText(item.method, row.parts)).join(' / ')}. {row.evidence}.
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

const NUMBERS = [
  { name: 'base', label: 'Исходный уровень' },
  { name: 'minimum', label: 'Минимум' },
  { name: 'target', label: 'Цель' },
  { name: 'ceiling', label: 'Предел' },
] as const;

function PassportCard({ item, onSaved, onError }: Shared) {
  const [status, setStatus] = useState<string>(item.status === 'draft' ? 'training' : item.status);
  const [form, setForm] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(NUMBERS.map(({ name }) => [name, (item[name] ?? '').replace('.', ',')])),
    source: item.status === 'draft' ? '' : item.source,
    reason: item.reason ?? '',
  }));
  const { sending, send, error } = useSend({ onSaved, onError });
  const excluded = status === 'excluded';
  const needsSource = status === 'confirmed' && form.source.trim().toLocaleLowerCase('ru').startsWith('учебный пример');
  const wrong = NUMBERS.some(({ name }) => form[name].trim() && moneyFromText(form[name]) === undefined);
  const edit = (name: string) => (value: string) => setForm((previous) => ({ ...previous, [name]: value }));

  function submit(event: FormEvent): void {
    event.preventDefault();
    void send((key) => catalogApi.savePassport(item.code, {
      version: item.version, status,
      ...(excluded ? { reason: form.reason.trim() } : {
        source: form.source.trim(),
        ...Object.fromEntries(NUMBERS.map(({ name }) => [name, moneyFromText(form[name]) ?? null])),
      }),
    }, key));
  }

  return (
    <Card>
      <CardHead title="Паспорт показателя" subtitle={`Значения за ${item.in_plan?'месяц и год':INTERVAL[item.size]} · ${DIRECTIONS[item.direction]}`} />
      <form className="exchange-riskform" onSubmit={submit}>
        <div className="form-grid form-grid--3">
          <SelectField label="Состояние" value={status} onValueChange={setStatus} disabled={sending} options={[
            { value: 'training', label: 'Учебный ряд' },
            { value: 'confirmed', label: 'Подтверждён' },
            { value: 'excluded', label: 'Исключить' },
          ]} />
          {excluded ? (
            <TextField label="Почему исключаем" value={form.reason} onValueChange={edit('reason')} disabled={sending} required />
          ) : (
            <>
              {NUMBERS.map(({ name, label }) => (
                <NumberField key={name} label={name === 'minimum' && item.direction === 'less' ? 'Допустимый максимум' : label} unit={item.unit} value={form[name]} onValueChange={edit(name)} disabled={sending}
                  required={name === 'base'} />
              ))}
            </>
          )}
        </div>
        {!excluded && (
          <TextAreaField label="Источник" value={form.source} onValueChange={edit('source')} disabled={sending} required
            rows={3} error={needsSource ? 'Для подтверждения нужен источник ведомства' : undefined} />
        )}
        <div className="card-footer-actions">
          <Button type="submit" variant="secondary"
            disabled={sending || wrong || needsSource || (excluded ? !form.reason.trim() : !form.source.trim() || !form.base.trim())}>
            {sending ? 'Сохраняем…' : 'Сохранить паспорт'}
          </Button>
        </div>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </form>
    </Card>
  );
}
