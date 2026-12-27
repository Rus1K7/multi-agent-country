import { useEffect, useState, type FormEvent } from 'react';
import { exchangeApi, type CarryoverDraft, type Increment, type NextYear } from '../../api/exchangeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { agencyName } from '../../lib/exchange';
import { moneyFromText } from '../../lib/facts';
import { formatNumber } from '../../lib/money';
import { NumberField, SelectField, TextField } from '../fields';
import { Button, Card, CardHead } from '../ui';
import './next-year.css';

const EMPTY = { project: '', article: '', expected: '', included: '' };
type Budget = CarryoverDraft | NextYear;

function increments(rows: NextYear['income']['rows']): Increment[] {
  return rows.map(({ project, article, expected, included }) => ({ project, article, expected, included }));
}

export function NextYearCard({ planId, disabled, onError }: {
  planId: number;
  disabled: boolean;
  onError: (reason: unknown) => void;
}) {
  const [page, setPage] = useState<Budget | null>(null);
  const [latest, setLatest] = useState(0);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  const failure = useFormError(onError);
  const key = useActionKey();
  const locked = busy || disabled;

  useEffect(() => {
    let active = true;
    async function open() {
      try {
        const { draft } = await exchangeApi.getCarryover(planId);
        const initial = draft ?? await exchangeApi.nextYear(planId, []);
        if (active) {
          setPage(initial);
          setLatest(draft?.version ?? 0);
        }
      } catch (reason) {
        if (active) onError(reason);
      } finally {
        if (active) setBusy(false);
      }
    }
    void open();
    return () => { active = false; };
  }, [planId, onError]);

  async function load(action: () => Promise<Budget | null>, saving = false) {
    failure.clear();
    setNotice('');
    setBusy(true);
    try {
      const current = await action();
      if (current) {
        setPage(current);
        setLatest((known) => Math.max(known, 'version' in current ? current.version : current.based_on));
        if (saving && 'version' in current) setNotice(`Проект бюджета сохранён · версия ${current.version}`);
        setForm(EMPTY);
        key.reset();
      }
    } catch (reason) {
      if (saving) key.settle(reason);
      failure.report(reason);
    } finally {
      setBusy(false);
    }
  }

  const openVersion = (version?: number) => load(async () => (await exchangeApi.getCarryover(planId, version)).draft);
  const preview = (rows: Increment[]) => load(() => exchangeApi.nextYear(planId, rows));
  if (!page) return busy ? <p role="status">Сверяем договоры и платежи…</p> : (
    <Button onClick={() => void preview([])}>Повторить расчёт</Button>
  );
  const saved = 'version' in page;
  const { income } = saved ? page.inputs : page;
  const contracts = saved
    ? Object.entries(page.inputs.obligations).map(([code, details]) => ({ code, ...details }))
    : page.obligations;
  const projects = saved ? page.inputs.excluded_projects : page.not_requested_again;
  const claims = saved ? page.inputs.reserve.old_claims : page.claims;
  const expected = moneyFromText(form.expected);
  const included = form.included.trim() ? moneyFromText(form.included) : null;
  const editing = Object.values(form).some((value) => value.trim());
  const ready = form.project && form.article.trim() && expected && included !== undefined;
  const edit = (field: keyof typeof EMPTY) => (value: string) => setForm((previous) => ({ ...previous, [field]: value }));
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (locked || !ready || !expected) return;
    void preview([...increments(income.rows), {
      project: form.project, article: form.article.trim(), expected, included: included ?? null,
    }]);
  };
  return (
    <Card className="carryover">
      <CardHead
        title={`Проект бюджета на ${page.budget_year} год`}
        subtitle={saved
          ? `Черновик · версия ${page.version} · ${new Date(page.created_at).toLocaleString('ru-RU')}`
          : `Предпросмотр по росписи ${page.budget_year - 1} года · версия ${page.source_revision}`}
        actions={<>
          {saved && latest > 1 && (
            <select className="input" aria-label="Версия проекта бюджета" value={page.version} disabled={locked}
              onChange={(event) => void openVersion(Number(event.target.value))}>
              {Array.from({ length: latest }, (_, i) =>
                <option key={i} value={latest - i}>Версия {latest - i}</option>)}
            </select>
          )}
          {!saved && latest > 0 && (
            <Button size="sm" variant="ghost" disabled={locked} onClick={() => void openVersion()}>К сохранённой версии</Button>
          )}
          {saved && page.version < latest ? (
            <Button size="sm" onClick={() => void openVersion()}>К последней версии</Button>
          ) : (
            <Button size="sm" variant={saved ? 'primary' : 'secondary'} disabled={locked || editing}
              onClick={() => void preview(increments(income.rows))}>Пересчитать перенос</Button>
          )}
          {!saved && (
            <Button size="sm" disabled={locked || editing}
              onClick={() => void load(() => exchangeApi.saveCarryover(page, key.current()), true)}>
              {page.based_on ? 'Сохранить версию' : 'Создать черновик'}
            </Button>
          )}
        </>}
      />
      {notice && <p role="status" className="carryover-notice">{notice}</p>}
      {failure.error && (
        <div className="field-error" role="alert">
          {failure.error}
          {saved && income.rows.length > 0 && (
            <Button size="sm" variant="ghost" disabled={locked} onClick={() => void preview([])}>
              Пересчитать без прежнего прироста
            </Button>
          )}
        </div>
      )}
      <dl className="carryover-totals">
        <div><dt>Прогноз доходов</dt><dd>{formatNumber(income.total)} млн</dd></div>
        <div><dt>Свободный остаток</dt><dd>{page.balance.opening === null ? 'Ждём выписку' : `${formatNumber(page.balance.opening)} млн`}</dd></div>
        <div><dt>Неоплаченные договоры</dt><dd>{formatNumber(contracts.reduce((total, row) => total + Number(row.amount), 0))} млн</dd></div>
        <div><dt>Требования о помощи</dt><dd>{formatNumber(claims)} млн</dd></div>
      </dl>
      <p className="muted-text">
        {page.balance.missing.length
          ? `Казначейство пока не внесло в выписку ${page.balance.missing.join(', ').toLowerCase()}.`
          : `На счетах ${formatNumber(page.balance.closing)} млн, из них связано ${formatNumber(page.balance.tied)} млн.`}
      </p>
      <div className="carryover-body">
        <section>
          <h3>Договоры к оплате</h3>
          <p className="muted-text">{projects.length ? `Повторная заявка по ${projects.join(', ')} исключена.` : 'Все суммы в млн.'}</p>
          {contracts.length ? <ul>
            {contracts.map((row) => (
              <li key={row.code}>
                <span>{row.title}<small>{row.code} · {agencyName(row.owner)}</small></span>
                <strong>{formatNumber(row.amount)}</strong>
              </li>
            ))}
          </ul> : <p>Все договоры оплачены.</p>}
        </section>
        <section>
          <h3>Прирост доходов</h3>
          <p className="muted-text">База S0 за {page.budget_year - 1} год · {formatNumber(income.base)} млн</p>
          {income.rows.length > 0 && <ul>
            {income.rows.map((row, i) => <li key={JSON.stringify([row.project, row.article])}>
              <span>{row.project} · {row.article}
                <small>Ожидается {formatNumber(row.expected)}, {row.included === null
                  ? 'учтённая часть неизвестна' : `в базе ${formatNumber(row.included)}`}</small>
              </span>
              <strong>+{formatNumber(row.added)}</strong>
              {!saved && <Button size="sm" variant="ghost" disabled={locked || editing}
                onClick={() => void preview(increments(income.rows.filter((_, n) => n !== i)))}>Убрать</Button>}
            </li>)}
          </ul>}
          {!saved && projects.length > 0 && <form onSubmit={add}>
            <div className="form-grid form-grid--2">
              <SelectField label="Проект" value={form.project} disabled={locked} required onValueChange={edit('project')}
                options={[{ value: '', label: 'Выберите проект' }, ...projects.map((value) => ({ value, label: value }))]} />
              <TextField label="Статья дохода" value={form.article} onValueChange={edit('article')} disabled={locked} required placeholder="Например, T04" />
              <NumberField label="Ожидаемый прирост" unit="млн" value={form.expected} onValueChange={edit('expected')} disabled={locked} required />
              <NumberField label="Уже в базе" unit="млн" value={form.included} onValueChange={edit('included')} disabled={locked} hint="Пусто, если неизвестно" />
            </div>
            <div className="card-footer-actions">
              {editing && <Button variant="ghost" size="sm" disabled={locked} onClick={() => setForm(EMPTY)}>Отменить ввод</Button>}
              <Button type="submit" variant="secondary" size="sm" disabled={locked || !ready}>Добавить прирост</Button>
            </div>
          </form>}
          {saved && !income.rows.length && <p>Дополнительные доходы не заявлены.</p>}
        </section>
      </div>
    </Card>
  );
}
