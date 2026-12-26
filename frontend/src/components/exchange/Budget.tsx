import { useState, type FormEvent } from 'react';
import type { BudgetPolicy, BudgetRow, PlanChange, ReserveDecision, RunDetails } from '../../api/exchangeClient';
import { describeFund, describeReserve } from '../../lib/exchange';
import { moneyFromText } from '../../lib/facts';
import { formatNumber } from '../../lib/money';
import { NumberField, SelectField, TextField } from '../fields';
import { Button, Card, CardHead } from '../ui';
import { usePlanEditor } from './usePlanEditor';

const ROWS: Array<{ key: keyof BudgetRow; label: string; sign: string; optional?: boolean; total?: boolean }> = [
  { key: 'income', label: 'Доходы', sign: '' },
  { key: 'fund', label: 'Перевод из фонда', sign: '+' },
  { key: 'opening', label: 'Свободный остаток', sign: '+' },
  { key: 'borrowing', label: 'Новые займы', sign: '+' },
  { key: 'contribution', label: 'Взнос в фонд и удержание', sign: '−' },
  { key: 'cap', label: 'Предел выплат', sign: '=', total: true },
  { key: 'obligations', label: 'Обязательные выплаты', sign: '−' },
  { key: 'reserve', label: 'Чрезвычайный резерв', sign: '−' },
  { key: 'extra', label: 'Помощь сверх резерва', sign: '−', optional: true },
  { key: 'subsidies', label: 'Субсидии регионам', sign: '−', optional: true },
  { key: 'manual', label: 'Ручная поправка лимита', sign: '+', optional: true },
  { key: 'limit', label: 'Лимит на проекты', sign: '=', total: true },
];

/** Из чего сложился лимит проектов в каждом сценарии. */
export function BudgetTable({ run }: { run: RunDetails }) {
  const { budget, fund, reserve, calendar } = run.snapshot;
  if (!budget) return null;
  const codes = Object.keys(budget);
  const rows = ROWS.filter((row) => !row.optional || codes.some((code) => Number(budget[code][row.key]) !== 0));
  return (
    <>
      <div className="table-scroll exchange-goals">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Откуда лимит, млн</th>
              {codes.map((code) => <th scope="col" key={code}>{code}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={row.total ? 'is-viewed' : ''}>
                <th scope="row">{row.sign ? `${row.sign} ` : ''}{row.label}</th>
                {codes.map((code) => <td key={code}>{formatNumber(budget[code][row.key])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="kg-links exchange-goals">
        {fund ? <li>{describeFund(fund)}</li> : null}
        {reserve ? <li>{describeReserve(reserve)}</li> : null}
        {calendar?.length ? (
          <li>
            Свободно для проектов по срокам:{' '}
            {calendar.map((row) => {
              const day = row.date.split('-').reverse().join('.');
              return Number(row.left) < 0
                ? `к ${day} не хватает ${formatNumber(row.left.slice(1))} млн`
                : `к ${day} ${formatNumber(row.left)} млн`;
            }).join(', ')}.
          </li>
        ) : null}
      </ul>
    </>
  );
}

const DATES = [
  { value: '2027-12-31', label: '31.12.2027' },
  { value: '2027-06-30', label: '30.06.2027' },
  { value: '2027-03-31', label: '31.03.2027' },
];
const NO_DECISION = { kind: 'extra', amount: '', basis: '', from: DATES[0].value };

interface Terms {
  share: string;
  ceiling: string;
  approved: string;
  coverage: string;
}

function termsOf(policy: BudgetPolicy): Terms {
  const show = (value: string) => value.replace('.', ',');
  return {
    share: show(policy.fund.share_pct),
    ceiling: show(policy.fund.ceiling),
    approved: show(policy.fund.approved),
    coverage: show(policy.reserve.coverage_pct),
  };
}

/** Разрешения парламента и правительства по фонду и резерву. Записывает их Минфин. */
export function BudgetPolicyCard({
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
  const [terms, setTerms] = useState<Terms | null>(null);
  const [decision, setDecision] = useState<typeof NO_DECISION | null>(null);
  const { plan, saving, save, error, touched } = usePlanEditor(planId, onSaved, onError);

  const policy = plan?.inputs?.budget?.policy;
  if (!policy) return null;
  const locked = disabled || saving;
  const editing = terms !== null || decision !== null;

  function editTerms(field: keyof Terms): (value: string) => void {
    return (value) => {
      touched();
      setTerms((previous) => (previous ? { ...previous, [field]: value } : previous));
    };
  }

  function editDecision(field: keyof typeof NO_DECISION): (value: string) => void {
    return (value) => {
      touched();
      setDecision((previous) => (previous ? { ...previous, [field]: value } : previous));
    };
  }

  const before = termsOf(policy);
  const changes: PlanChange[] = terms
    ? ([
        ['share', 'fund:FUND', 'share_pct'],
        ['ceiling', 'fund:FUND', 'ceiling'],
        ['approved', 'fund:FUND', 'approved'],
        ['coverage', 'reserve:RESERVE', 'coverage_pct'],
      ] as const)
        .filter(([key]) => terms[key] !== before[key])
        .map(([key, object, field]) => ({ object, field, value: moneyFromText(terms[key]) ?? null }))
    : [];
  const wrong = changes.some((change) => change.value === null);
  const amount = decision ? moneyFromText(decision.amount) : undefined;

  async function submitTerms(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (await save(changes)) setTerms(null);
  }

  async function submitDecision(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!decision || !amount) return;
    const value: ReserveDecision = { amount, basis: decision.basis.trim() };
    if (decision.kind === 'extra') value.from = decision.from;
    if (await save([{ object: 'reserve:RESERVE', field: decision.kind, value }])) setDecision(null);
  }

  return (
    <Card>
      <CardHead
        title="Фонд и чрезвычайный резерв"
        subtitle="Разрешения парламента и правительства. Капитал фонда сообщает управляющий, историю потерь — Служба ЧС."
        actions={
          editing ? undefined : (
            <>
              <Button variant="secondary" size="sm" disabled={locked} onClick={() => setTerms(before)}>
                Изменить условия
              </Button>
              <Button variant="secondary" size="sm" disabled={locked} onClick={() => setDecision(NO_DECISION)}>
                Добавить решение о резерве
              </Button>
            </>
          )
        }
      />
      {terms ? (
        <form className="exchange-riskform" onSubmit={(event) => void submitTerms(event)}>
          <div className="form-grid form-grid--3">
            <NumberField label="Доля дохода фонда" unit="%" hint="Не больше 50" value={terms.share} onValueChange={editTerms('share')} disabled={locked} />
            <NumberField label="Потолок перевода" unit="млн" value={terms.ceiling} onValueChange={editTerms('ceiling')} disabled={locked} />
            <NumberField label="Разрешено на год" unit="млн" value={terms.approved} onValueChange={editTerms('approved')} disabled={locked} />
            <NumberField label="Покрытие прошлых лет резервом" unit="%" value={terms.coverage} onValueChange={editTerms('coverage')} disabled={locked} />
          </div>
          <div className="card-footer-actions">
            <Button type="submit" disabled={locked || wrong || changes.length === 0}>
              {saving ? 'Сохраняем…' : 'Сохранить новую версию плана'}
            </Button>
            <Button variant="ghost" onClick={() => setTerms(null)} disabled={saving}>Отмена</Button>
          </div>
        </form>
      ) : (
        <p>
          Фонд передаёт не больше {formatNumber(policy.fund.share_pct)} % ожидаемого дохода, потолок{' '}
          {formatNumber(policy.fund.ceiling)} млн, разрешено {formatNumber(policy.fund.approved)} млн. Резерв должен
          покрывать {formatNumber(policy.reserve.coverage_pct)} % прошлых лет.
        </p>
      )}
      {decision ? (
        <form className="exchange-riskform" onSubmit={(event) => void submitDecision(event)}>
          <div className="form-grid form-grid--3">
            <SelectField label="Вид решения" value={decision.kind} onValueChange={editDecision('kind')} disabled={locked}
              options={[
                { value: 'extra', label: 'Помощь сверх резерва' },
                { value: 'approved', label: 'Резерв без истории потерь' },
              ]} />
            <NumberField label="Сумма" unit="млн" value={decision.amount} onValueChange={editDecision('amount')} disabled={locked} required
              error={decision.amount && !amount ? 'Укажите сумму.' : undefined} />
            <TextField label="Документ" value={decision.basis} onValueChange={editDecision('basis')} disabled={locked} required
              hint="Например, Постановление 7" />
            {decision.kind === 'extra' ? (
              <SelectField label="Держать деньги с" value={decision.from} onValueChange={editDecision('from')} disabled={locked} options={DATES} />
            ) : null}
          </div>
          <div className="card-footer-actions">
            <Button type="submit" disabled={locked || !amount || !decision.basis.trim()}>
              {saving ? 'Сохраняем…' : 'Сохранить новую версию плана'}
            </Button>
            <Button variant="ghost" onClick={() => setDecision(null)} disabled={saving}>Отмена</Button>
          </div>
        </form>
      ) : null}
      {(['approved', 'extra'] as const).some((kind) => policy.reserve[kind]) ? (
        <ul className="kg-links">
          {(['approved', 'extra'] as const).map((kind) => {
            const saved = policy.reserve[kind];
            if (!saved) return null;
            return (
              <li key={kind}>
                {kind === 'extra' ? 'Помощь сверх резерва' : 'Резерв без истории потерь'}: {formatNumber(saved.amount)} млн
                {saved.from ? ` с ${saved.from.split('-').reverse().join('.')}` : ''}, {saved.basis}{' '}
                <Button variant="ghost" size="sm" disabled={locked}
                  onClick={() => void save([{ object: 'reserve:RESERVE', field: kind, value: null }])}>
                  Убрать
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </Card>
  );
}
