import { useState, useRef } from 'react';
import {
  type PortfolioVariant as Variant,
  type RunDetails,
  type ProcessView,
  type RunSummary,
} from '../../api/exchangeClient';
import {
  boundText,
  choiceText,
  describeGap,
  describeSubsidy,
  describeViolation,
  needText,
  runLabel,
  signed,
} from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { useSearchParams } from 'react-router-dom';
import { Badge, Button, Card, Icon } from '../ui';
import { BudgetTable } from './Budget';
import { CashTable, PaymentTable } from './Cash';
import { DebtTable } from './Debt';
import { bestAlternative, isPicked } from './explainRun';
import { Scenarios, Evidence } from './Scenarios';

import '../../insights.css';

export function Runs({
  runs,
  view,
  detailed,
  data,
  archived,
}: {
  runs: RunSummary[];
  view: ProcessView;
  detailed: boolean;
  data: { details: RunDetails | null; failed: boolean; retry: () => void };
  archived: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const selected = runs.find((r) => r.run_id === Number(params.get('run'))) ?? runs.at(-1)!;
  const panel = params.get('panel');
  const tab =
    !detailed || panel === 'evidence' ? 'evidence' : panel === 'variants' ? 'variants' : 'scenarios';
  function selectRun(run: RunSummary) {
    const q = new URLSearchParams(params);
    q.set('run', String(run.run_id));
    q.set('stage', 'result');
    setParams(q);
  }
  const { label, tone } = runLabel(selected, selected === runs.at(-1) && !archived);
  const { details, failed, retry } = data;
  const id = selected.run_id;
  const previous = runs[runs.indexOf(selected) - 1];
  const unchanged =
    previous &&
    choiceText(previous.chosen, previous.volumes) === choiceText(selected.chosen, selected.volumes);
  const priorRequest = previous?.waiting_for.find((t) => t.kind === 'admission');
  const response =
    priorRequest &&
    selected.evidence.find((e) => e.kind === 'admission' && e.subject === priorRequest.subject);
  const afterReply = response && ['allowed', 'denied'].includes(response.decision);
  return (
    <Card className="story-runs">
      {(!selected.gap || runs.length > 1) && (
        <div className="run-top">
          <h2>{runs.length > 1 ? 'Как менялся выбор' : 'Выбор проектов'}</h2>
          <div className="run-ledger">
            {[...runs].reverse().map((run) => {
              const choice =
                choiceText(run.chosen, run.volumes) ||
                (run.gap ? 'Отбор остановлен' : 'Нет допустимого набора');
              const line = (
                <>
                  {runs.length > 1 && 'Расчёт № ' + run.number}
                  <strong className="exchange-choice">{choice}</strong>
                </>
              );
              return runs.length > 1 ? (
                <button
                  className="run-line"
                  type="button"
                  key={run.run_id}
                  aria-pressed={run === selected}
                  onClick={() => selectRun(run)}
                >
                  {line}
                </button>
              ) : (
                <div className="run-line" key={run.run_id}>
                  {line}
                </div>
              );
            })}
          </div>
          <div className="run-numbers">
            <Badge tone={tone}>{label}</Badge>
            {!selected.gap && selected.effect != null && (
              <>
                <span>
                  Худший эффект <b>{signed(selected.effect)} млн</b> · {selected.worst_scenario}
                </span>
                <span>
                  Затраты <b>{formatNumber(selected.reserve)} млн</b>
                </span>
                <span>
                  Работа{' '}
                  <b>
                    {formatNumber(selected.hours)}
                    {details?.details.available_hours != null &&
                      ' из ' + formatNumber(details.details.available_hours)}{' '}
                    ч
                  </b>
                </span>
              </>
            )}
          </div>
        </div>
      )}
      <div className="run-context">
        {runs.length > 1 && !selected.waiting_for.length && !selected.gap && (
          <p>
            {afterReply ? (
              <>
                Минздрав {response.decision === 'allowed' ? 'допустил' : 'отклонил'} проект {response.subject}
                .{' '}
                {unchanged
                  ? 'После пересчёта выбор Минфина остался прежним.'
                  : 'Минфин изменил выбор после пересчёта.'}
              </>
            ) : (
              <>
                Версия плана {view.revision}. Выберите расчёт, чтобы сравнить решения до и после ответов
                ведомств.
              </>
            )}
          </p>
        )}
        {selected.gap && tab !== 'scenarios' && (selected !== runs.at(-1) || archived) && (
          <p>{describeGap(selected.gap)}</p>
        )}
        {boundText(selected) && <p>{boundText(selected)}</p>}
        {!selected.gap && !!selected.waiting_for.length && (
          <p>
            {selected === runs.at(-1) && !archived ? 'Ждём подтверждения' : 'Тогда ждали подтверждения'} —{' '}
            {selected.waiting_for.map(needText).join(', ')}.{' '}
            {selected === runs.at(-1) &&
              !archived &&
              'После ответа агент Минфина пересчитает эту же версию плана.'}
          </p>
        )}
        {selected.subsidies?.map((s) => (
          <p key={s.code}>{describeSubsidy(s)}</p>
        ))}
      </div>

      {tab === 'evidence' ? (
        <Evidence key={id} run={selected} view={view} />
      ) : details ? (
        tab === 'variants' ? (
          <Variants key={id} run={details} />
        ) : (
          <Scenarios
            key={id}
            run={details}
            planId={view.agency === 'FINANCE' && !archived ? view.plan_id : undefined}
            revision={view.revision}
          />
        )
      ) : failed ? (
        <Button variant="secondary" onClick={retry}>
          Загрузить расчёт снова
        </Button>
      ) : (
        <p role="status">Загружаем условия расчёта…</p>
      )}
    </Card>
  );
}

function percent(value: string | null | undefined): string {
  return value ? `${formatNumber(value)} %` : '—';
}

/** Что даст выбранный набор: ожидание отдельно от гарантии. */
function Goals({ run }: { run: RunDetails }) {
  const service = run.details.service;
  const [active, setActive] = useState(Object.keys(service ?? {})[0]);
  if (!service) return null;
  return (
    <div className="table-scroll exchange-goals insight-goals">
      <select
        aria-label="Показатель набора"
        value={active}
        onChange={(event) => setActive(event.target.value)}
      >
        {Object.keys(service).map((code) => (
          <option key={code} value={code}>
            {run.snapshot.goals[code].unit}
          </option>
        ))}
      </select>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Показатель набора {run.chosen.join(' + ')}</th>
            <th scope="col">Сейчас</th>
            <th scope="col">Минимум</th>
            <th scope="col">Гарантия</th>
            <th scope="col">Ожидание</th>
            <th scope="col">Цель</th>
            <th scope="col">Доля цели</th>
            <th scope="col">Закрыто разрыва</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(service).map(([code, value]) => {
            const goal = run.snapshot.goals[code];
            return (
              <tr key={code} className={active === code ? 'is-active' : ''}>
                <th scope="row">{goal.unit}</th>
                <td data-label="Сейчас">{formatNumber(goal.base)}</td>
                <td data-label="Минимум">{formatNumber(goal.minimum)}</td>
                <td data-label="Гарантия">{formatNumber(value.guaranteed)}</td>
                <td data-label="Ожидание">{formatNumber(value.forecast)}</td>
                <td data-label="Цель">{formatNumber(goal.target)}</td>
                <td data-label="Доля цели">{percent(run.details.progress?.[code]?.target_pct)}</td>
                <td data-label="Закрыто разрыва">{percent(run.details.progress?.[code]?.closed_pct)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function labelOf(variant: Variant) {
  return choiceText(variant.projects, variant.volumes) || 'Без проектов';
}

function VariantReason({ row, run }: { row: Variant; run: RunDetails }) {
  const picked = isPicked(row, run);
  const comparable = run.effect != null;
  const gap = Number(run.effect) - Number(row.worst_effect);
  let reason = 'Набор прошёл ограничения.';
  if (picked && run.certainty === 'optimal') {
    const alternative = bestAlternative(run);
    reason = 'Среди допустимых наборов у этого лучший результат в худшем сценарии.';
    if (alternative && Number(row.worst_effect) > Number(alternative.worst_effect)) {
      reason =
        'В худшем случае эффект составит ' +
        signed(row.worst_effect) +
        ' млн. Ближайший допустимый вариант ' +
        labelOf(alternative) +
        ' даёт ' +
        signed(alternative.worst_effect) +
        ' млн.';
    }
  } else if (picked) reason = 'Набор прошёл ограничения и выбран в этом расчёте.';
  else if (comparable && gap > 0)
    reason =
      'Набор подходит, но в худшем сценарии его эффект на ' +
      formatNumber(gap) +
      ' млн меньше, чем у выбранного.';
  else if (comparable && gap === 0) reason = 'Эффект в худшем сценарии совпадает с выбранным набором.';
  return (
    <aside className="insight-reason" aria-live="polite">
      <span>{row.feasible ? (picked ? 'Почему выбран' : 'Почему не выбран') : 'Что помешало'}</span>
      <h4>{labelOf(row)}</h4>
      {row.feasible ? (
        <p>{reason}</p>
      ) : row.violations.length ? (
        <ul>
          {row.violations.map((violation, index) => (
            <li key={index}>{describeViolation(violation)}</li>
          ))}
        </ul>
      ) : (
        <p>Набор отклонён. Причина в расчёте не указана.</p>
      )}
      {row.worst_scenario && <small>Худший сценарий · {row.worst_scenario}</small>}
    </aside>
  );
}

const PAGE_SIZE = 5;
function CompareSets({ run, all }: { run: RunDetails; all: Variant[] }) {
  const reason = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('all');
  const [project, setProject] = useState('');
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<Variant>();
  function reset() {
    setPage(0);
    setSelection(undefined);
  }
  const projects = [...new Set(all.flatMap((v) => v.projects))].sort();
  const rows = all
    .filter(
      (v) =>
        (!project || v.projects.includes(project)) &&
        (status === 'all' || v.feasible === (status === 'accepted')),
    )
    .sort(
      (a, b) =>
        Number(isPicked(b, run)) - Number(isPicked(a, run)) ||
        Number(b.feasible) - Number(a.feasible) ||
        a.violations.length - b.violations.length ||
        Number(b.worst_effect) - Number(a.worst_effect),
    );
  const start = page * PAGE_SIZE;
  const shown = rows.slice(start, start + PAGE_SIZE);
  const active = selection ?? shown[0];
  return (
    <>
      <div className="insight-filters">
        <select
          aria-label="Статус набора"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            reset();
          }}
        >
          <option value="all">Все наборы</option>
          <option value="accepted">Только допустимые</option>
          <option value="declined">Только отклонённые</option>
        </select>
        {projects.length > 0 && (
          <select
            aria-label="Проект в наборе"
            value={project}
            onChange={(event) => {
              setProject(event.target.value);
              reset();
            }}
          >
            <option value="">Любой проект</option>
            {projects.map((code) => (
              <option key={code} value={code}>
                С проектом {code}
              </option>
            ))}
          </select>
        )}
        <span>
          На проекты {formatNumber(run.details.common_limit)} млн и{' '}
          {formatNumber(run.details.available_hours)} ч
        </span>
      </div>
      {!active ? (
        <p role="status">Таких наборов нет. Измените фильтр.</p>
      ) : (
        <div className="insights-comparison">
          <div>
            <table className="insight-sets" aria-label="Сравнение наборов">
              <thead>
                <tr>
                  <th scope="col">Набор</th>
                  <th scope="col">Цена, млн</th>
                  <th scope="col">Часы</th>
                  <th scope="col">Худший эффект, млн</th>
                  <th scope="col">Решение</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row, index) => {
                  const picked = isPicked(row, run);
                  const label = labelOf(row);
                  return (
                    <tr key={start + index} className={row === active ? 'is-viewed' : ''}>
                      <th scope="row">
                        <button
                          type="button"
                          aria-label={'Разобрать набор ' + label}
                          aria-pressed={row === active}
                          onClick={() => {
                            setSelection(row);
                            requestAnimationFrame(() => reason.current?.scrollIntoView({ block: 'nearest' }));
                          }}
                        >
                          {label}
                        </button>
                      </th>
                      <td data-label="Цена, млн">{formatNumber(row.cost)}</td>
                      <td data-label="Часы">{formatNumber(row.required_hours)}</td>
                      <td data-label="Эффект, млн">{signed(row.worst_effect)}</td>
                      <td>
                        <span className={picked ? 'insights-pick' : row.feasible ? '' : 'insights-denied'}>
                          {picked ? 'Выбран' : row.feasible ? 'Допустим' : 'Отклонён'}
                        </span>
                        <Icon name="chevron" size={16} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length > PAGE_SIZE && (
              <div className="insight-pager">
                <button
                  type="button"
                  aria-label="Предыдущие наборы"
                  disabled={!page}
                  onClick={() => {
                    setSelection(undefined);
                    setPage(page - 1);
                  }}
                >
                  Назад
                </button>
                <span>
                  {start + 1}–{start + shown.length} из {rows.length}
                </span>
                <button
                  type="button"
                  aria-label="Следующие наборы"
                  disabled={start + shown.length >= rows.length}
                  onClick={() => {
                    setSelection(undefined);
                    setPage(page + 1);
                  }}
                >
                  Дальше
                </button>
              </div>
            )}
          </div>
          <div ref={reason}>
            <VariantReason row={active} run={run} />
          </div>
        </div>
      )}
    </>
  );
}

function Variants({ run }: { run: RunDetails }) {
  const { snapshot, details } = run;
  const all = details.variants ?? [];
  const count = all.filter((v) => v.feasible).length;
  const [selected, setSelected] = useState<string>();
  const sections = [
    {
      name: 'Наборы проектов',
      show: all.length > 0,
      summary: '',
      content: <CompareSets run={run} all={all} />,
    },
    {
      name: 'Бюджет',
      show: !!snapshot.budget,
      summary: 'Сколько остаётся на проекты после обязательных расходов в каждом сценарии.',
      content: <BudgetTable run={run} />,
    },
    {
      name: 'Долг',
      show: !!snapshot.debt && Object.keys(snapshot.debt.coupons).length > 0,
      summary: 'Как меняются ставка и проценты по займу в каждом сценарии.',
      content: <DebtTable run={run} />,
    },
    {
      name: 'Касса',
      show: snapshot.calendar?.some((row) => row.source === 'GENERAL'),
      summary: 'Сколько денег останется в общей кассе к каждой дате.',
      content: <CashTable run={run} />,
    },
    {
      name: 'Платежи',
      show: !!details.payments?.lines.length,
      summary: 'Как обязательства распределены по срокам. При переносе указан и исходный запрос.',
      content: <PaymentTable run={run} />,
    },
    {
      name: 'Показатели',
      show: !!details.service && Object.keys(details.service).length > 0,
      summary: 'Гарантия показывает минимум, который обеспечит выбранный набор. Ожидание показывает прогноз.',
      content: <Goals run={run} />,
    },
  ].filter((item) => item.show);
  const active = sections.find((s) => s.name === selected) ?? sections[0];
  return (
    <section className="exchange-variants insights" aria-label={'Наборы расчёта № ' + run.number}>
      <div className="insights-head">
        <div>
          <h3>
            Расчёт № {run.number} ·{' '}
            {all.length ? 'допустимых наборов ' + count + ' из ' + all.length : 'проверка бюджета'}
          </h3>
          {active?.summary && <p>{active.summary}</p>}
        </div>
      </div>
      {active && (
        <div className="insights-body">
          <select
            className="insights-mobile"
            aria-label="Часть расчёта"
            value={active.name}
            onChange={(e) => setSelected(e.target.value)}
          >
            {sections.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name}
              </option>
            ))}
          </select>
          <nav className="insights-nav" aria-label="Часть расчёта">
            {sections.map((item) => (
              <button
                type="button"
                aria-pressed={item === active}
                key={item.name}
                onClick={() => setSelected(item.name)}
              >
                {item.name}
                <Icon name="chevron" size={16} />
              </button>
            ))}
          </nav>
          <div className="insights-pane" key={active.name}>
            {active.content}
          </div>
        </div>
      )}
    </section>
  );
}
