import { useEffect, useState } from 'react';
import { exchangeApi, type Allocation, type CarryoverDraft, type Execution, type ProcessView, type RunDetails } from '../../api/exchangeClient';
import { messageOf } from '../../lib/actions';
import { signed } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { Button, Modal } from '../ui';
import { SelectField } from '../fields';
import { scenarios } from './Scenarios';
import '../../competition.css';

type Summary = {
  run: RunDetails;
  execution?: Execution;
  next?: CarryoverDraft | null;
};
type Props = {
  view: ProcessView;
  runId: number;
  finance: boolean;
  onClose: () => void;
  goNext: () => void;
};

export function PlanSummary({ view, runId, finance, onClose, goNext }: Props) {
  const [data, setData] = useState<Summary>();
  const [error, setError] = useState('');
  const [scenario, setScenario] = useState('');
  const [area, setArea] = useState('all');
  const [future, setFuture] = useState(false);
  const [goal, setGoal] = useState('');
  const { process_id, plan_id, status } = view;
  useEffect(() => {
    let current = true;
    const signedOff = status === 'execution' || status === 'signed';
    Promise.all([
      exchangeApi.getRun(runId),
      signedOff ? exchangeApi.getExecution(process_id) : undefined,
      signedOff && finance ? exchangeApi.getCarryover(plan_id) : undefined,
    ]).then(([run, execution, transfer]) => {
      if (!current) return;
      const next = transfer?.draft?.source_run_id === runId ? transfer.draft : undefined;
      setData({ run, execution: execution?.run_id === runId ? execution : undefined, next });
      setScenario(run.worst_scenario || Object.keys(run.snapshot.scenarios ?? {})[0] || '');
      setGoal(run.snapshot.goals.health ? 'health' : Object.keys(run.snapshot.goals)[0] || '');
    }).catch(e => { if (current) setError(messageOf(e)); });
    return () => { current = false; };
  }, [runId, process_id, plan_id, status, finance]);
  const year = String(data?.execution?.periods?.find(p => /^\d{4}$/.test(p)) ?? '2027');
  return <Modal title={'Сводка плана № ' + plan_id} size="lg" onClose={onClose}>
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">Загружаем расчёт…</p> :
      <div className="summary-body">
        <div className="summary-heading">
          <strong>{data.run.snapshot.provenance?.profile === 'report_v2' ? 'Отчёт по здоровью' : 'Расширенный план'} · Версия {view.revision}</strong>
          {data.next ?
            <SelectField label="Год" value={future ? 'next' : 'now'} onValueChange={v => setFuture(v === 'next')}
              options={[{ value: 'now', label: year }, { value: 'next', label: data.next.budget_year + ' · Черновик' }]} />
            : <span>{year} год</span>}
        </div>
        {future && data.next ?
          <>
            <h3>Перенос в бюджет {data.next.budget_year} года · Версия {data.next.version}</h3>
            <dl className="summary-metrics">
              <div><dt>Доходы, млн</dt><dd>{formatNumber(data.next.inputs.income.total)}</dd></div>
              <div><dt>Свободный остаток, млн</dt><dd>{formatNumber(data.next.inputs.opening_balance)}</dd></div>
              <div><dt>Договоры</dt><dd>{Object.keys(data.next.inputs.obligations).length}</dd></div>
            </dl>
            <Button onClick={goNext}>Открыть проект бюджета</Button>
          </> : <>
            <div className="summary-fields">
              <SelectField label="Сценарий" value={scenario} onValueChange={setScenario}
                options={Object.keys(data.run.snapshot.scenarios ?? {}).map(code => ({value:code, label: code + ' · ' + (scenarios[code]?.[0] ?? code)}))} />
              <SelectField label="Территория" value={area} onValueChange={setArea}
                options={[{value:'all', label:'Вся республика'}, {value:'NG',label:'Общегосударственные расходы'},
                  {value:'NORTH', label:'Север'}, {value:'SOUTH',label:'Юг'}]} />
            </div>
            <BudgetSlice allocation={data.run.details.allocation} area={area} scenario={scenario} run={data.run} />
            {area === 'all' && <GoalSlice data={data} year={year} goal={goal} onPick={setGoal} />}
          </>}
      </div>}
  </Modal>;
}

type Ledger = Allocation & { rows: Array<{ code: string; title: string; territory: string; amounts: Record<string, string> }> };

function BudgetSlice({ allocation, area, scenario, run }: {
  allocation?: Ledger | null; area: string; scenario: string; run: RunDetails;
}) {
  if (area !== 'all') {
    const rows = allocation?.rows?.filter(r => r.territory === area);
    if (!rows?.length) return <p>В этом расчёте нет отдельных расходов по выбранной территории.</p>;
    return <div className="table-scroll"><table className="data-table">
      <thead><tr><th>Статья росписи</th><th>Сумма, млн</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.code}><th scope="row">{row.title}</th><td>{formatNumber(row.amounts[scenario])}</td></tr>)}</tbody>
    </table></div>;
  }
  return <dl className="summary-metrics">
    <div><dt>Лимит на проекты, млн</dt><dd>{formatNumber(run.snapshot.scenarios?.[scenario]?.limit)}</dd></div>
    <div><dt>Резерв под проекты, млн</dt><dd>{formatNumber(run.reserve)}</dd></div>
    <div><dt>Эффект, млн</dt><dd>{formatNumber(run.details.effects?.[scenario])}</dd></div>
  </dl>;
}

function GoalSlice({ data, year, goal, onPick }: {
  data: Summary; year: string; goal: string; onPick: (goal: string) => void;
}) {
  const { run, execution } = data;
  const target = run.snapshot.goals[goal];
  const info = execution?.indicators?.find(i => i.goal === goal);
  const observed = info?.facts.find(f => f.effective && f.period === year);
  const expected = run.details.service?.[goal]?.forecast;
  const scale = goal === 'health' ? 100 : 1;
  const forecast = expected == null ? null : Number(expected) * scale;
  const support = run.chosen.filter(code => Number(run.snapshot.projects?.[code]?.expected?.[goal] ?? 0) > 0);
  if (!target) return null;
  return <>
    <SelectField label="Цель" value={goal} onValueChange={onPick}
      options={Object.entries(run.snapshot.goals).map(([code, value]) => ({
        value: code, label: code === 'health' ? 'Наблюдение после выписки, пациентов' : value.unit,
      }))}/>
    <dl className="summary-metrics">
      <div><dt>База</dt><dd>{formatNumber(Number(target.base) * scale)}</dd></div>
      <div><dt>Минимум</dt><dd>{formatNumber(Number(target.minimum) * scale)}</dd></div>
      <div><dt>Цель</dt><dd>{formatNumber(Number(target.target) * scale)}</dd></div>
      <div><dt>Прогноз</dt><dd>{formatNumber(forecast)}</dd></div>
      <div><dt>Факт за год</dt><dd>{observed ? formatNumber(observed.value) : 'Нет данных'}</dd></div>
      <div><dt>Факт минус прогноз</dt><dd>{observed && forecast != null ? signed(String(observed.value - forecast)) : '—'}</dd></div>
    </dl>
    <p>{support.length ? 'Проекты для этой цели · ' + support.join(' + ') : 'У выбранных заявок нет прироста по этой цели.'}</p>
  </>;
}
