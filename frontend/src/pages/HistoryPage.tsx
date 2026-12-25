import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../state/AppContext';
import {
  Badge,
  Button,
  Card,
  CardHead,
  EmptyState,
  Icon,
  InfoNote,
  PageHeader,
  StatusBadge,
} from '../components/ui';
import { FactsTable } from '../components/FactsTable';
import { FactDialog } from '../components/FactDialog';
import { formatDateTime, pluralRu } from '../lib/dates';
import { formatMoney, formatSignedMoney } from '../lib/money';
import { diffPlans } from '../lib/diff';
import { statusLabel } from '../lib/engine';
import type { FactInput, Run } from '../types';

export default function HistoryPage() {
  const {
    currentPlan,
    runs,
    latestRun,
    api,
    calculate,
    copyRun,
    isBusy,
    isRunning,
  } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const runParam = searchParams.get('run');
  const factParam = searchParams.get('fact');
  const indicatorParam = searchParams.get('indicator');
  const scenarioParam = searchParams.get('scenario');
  const territoryParam = searchParams.get('territory');
  const dateParam = searchParams.get('date');
  const valueParam = searchParams.get('value');
  const sourceParam = searchParams.get('source');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [compareRequested, setCompareRequested] = useState(false);
  const [compareRuns, setCompareRuns] = useState<Run[] | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [detailRun, setDetailRun] = useState<Run | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [factOpen, setFactOpen] = useState(false);
  const [factInitial, setFactInitial] = useState<Partial<FactInput> | undefined>(undefined);

  const queryKey = [
    runParam,
    factParam,
    indicatorParam,
    scenarioParam,
    territoryParam,
    dateParam,
    valueParam,
    sourceParam,
  ].join('|');

  useEffect(() => {
    if (!runParam) {
      setDetailRun(null);
      setDetailError(null);
      setFactOpen(false);
      setFactInitial(undefined);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    const load =
      latestRun?.id === runParam ? Promise.resolve(latestRun) : api.getRun(runParam);
    load
      .then((run) => {
        if (!active) return;
        setDetailRun(run);
        if (factParam === '1') {
          const initial: Partial<FactInput> = {};
          if (indicatorParam === 'service' || indicatorParam === 'effect') {
            initial.indicator = indicatorParam;
          }
          if (scenarioParam) initial.scenario = scenarioParam;
          if (territoryParam) initial.territory = territoryParam;
          if (dateParam) initial.date = dateParam;
          if (valueParam) initial.value = valueParam;
          if (sourceParam) initial.source = sourceParam;
          setFactInitial(initial);
          setFactOpen(true);
        } else {
          setFactOpen(false);
          setFactInitial(undefined);
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setDetailError(caught instanceof Error ? caught.message : 'Расчёт не найден.');
          setDetailRun(null);
        }
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
    // Ключ запроса меняется при переходе по ссылке; latestRun нужен для
    // открытия последнего расчёта без лишнего запроса.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, latestRun]);

  useEffect(() => {
    if (!compareRequested || selectedIds.length !== 2) {
      setCompareRuns(null);
      setCompareError(null);
      return;
    }
    let active = true;
    setCompareLoading(true);
    setCompareError(null);
    Promise.all(selectedIds.map((id) => api.getRun(id)))
      .then((loaded) => {
        if (!active) return;
        const ordered = [...loaded].sort((left, right) => {
          const dateCompare = left.createdAt.localeCompare(right.createdAt);
          if (dateCompare !== 0) return dateCompare;
          return Number(left.id) - Number(right.id);
        });
        setCompareRuns(ordered);
      })
      .catch((caught: unknown) => {
        if (active) {
          setCompareError(caught instanceof Error ? caught.message : 'Не удалось открыть расчёты.');
          setCompareRuns(null);
        }
      })
      .finally(() => {
        if (active) setCompareLoading(false);
      });
    return () => {
      active = false;
    };
  }, [compareRequested, selectedIds, api]);

  const comparedInputs = useMemo(
    () =>
      compareRuns && compareRuns.length === 2
        ? diffPlans(compareRuns[0].snapshot, compareRuns[1].snapshot)
        : [],
    [compareRuns],
  );

  const comparedOutputs = useMemo(() => {
    if (!compareRuns || compareRuns.length !== 2) return [];
    const [left, right] = compareRuns;
    const rows: Array<{ label: string; before: string; after: string; changed: boolean }> = [];
    const push = (label: string, before: string | null | undefined, after: string | null | undefined) => {
      rows.push({
        label,
        before: before === null || before === undefined || before === '' ? '—' : before,
        after: after === null || after === undefined || after === '' ? '—' : after,
        changed: (before ?? '') !== (after ?? ''),
      });
    };
    push('Общий лимит', formatMoney(left.result.commonLimit), formatMoney(right.result.commonLimit));
    const codes = Array.from(
      new Set([...left.scenarioCodes, ...right.scenarioCodes]),
    );
    for (const code of codes) {
      if (left.result.limits[code] === undefined && right.result.limits[code] === undefined) continue;
      push(
        `Лимит ${code}`,
        left.result.limits[code] ? formatMoney(left.result.limits[code]) : '—',
        right.result.limits[code] ? formatMoney(right.result.limits[code]) : '—',
      );
    }
    push('Выбранные проекты', left.result.selected.join(' + ') || '—', right.result.selected.join(' + ') || '—');
    push(
      'Худший чистый эффект',
      left.result.worstEffect !== null ? formatSignedMoney(left.result.worstEffect) : '—',
      right.result.worstEffect !== null ? formatSignedMoney(right.result.worstEffect) : '—',
    );
    push('Худший сценарий', left.result.worstScenario ?? '—', right.result.worstScenario ?? '—');
    push('Статус', statusLabel(left.status), statusLabel(right.status));
    return rows;
  }, [compareRuns]);

  function toggleSelect(runId: string, checked: boolean): void {
    setCompareRequested(false);
    setCompareRuns(null);
    setCompareError(null);
    setSelectedIds((previous) => {
      if (checked) {
        if (previous.length >= 2) return previous;
        return [...previous, runId];
      }
      return previous.filter((id) => id !== runId);
    });
  }

  function closeFact(): void {
    setFactOpen(false);
    const next = new URLSearchParams(searchParams);
    next.delete('fact');
    next.delete('indicator');
    next.delete('scenario');
    next.delete('territory');
    next.delete('date');
    next.delete('value');
    next.delete('source');
    setSearchParams(next, { replace: true });
  }

  function clearDetail(): void {
    const next = new URLSearchParams(searchParams);
    next.delete('run');
    next.delete('fact');
    next.delete('indicator');
    next.delete('scenario');
    next.delete('territory');
    next.delete('date');
    next.delete('value');
    next.delete('source');
    setSearchParams(next, { replace: true });
  }

  if (!currentPlan) {
    return (
      <>
        <PageHeader
          title="История"
          description="Сохранённые запуски, сравнение версий и фактические показатели."
        />
        <EmptyState
          icon="history"
          title="Нет плана"
          description="Откройте учебный пример или создайте черновик на обзоре — после первого расчёта история появится здесь."
          actions={
            <Link to="/overview" className="btn btn--primary btn--md">
              Перейти к обзору
            </Link>
          }
        />
      </>
    );
  }

  if (runs.length === 0) {
    return (
      <>
        <PageHeader
          title="История"
          description="Сохранённые запуски, сравнение версий и фактические показатели."
          actions={
            <Button size="sm" onClick={() => void calculate()} disabled={isBusy}>
              {isRunning ? 'Расчёт…' : 'Рассчитать'}
            </Button>
          }
        />
        <EmptyState
          icon="history"
          title="Запусков ещё нет"
          description="Выполните первый расчёт. Каждый запуск получает новый номер и сохраняет снимок входных данных и результата."
          actions={
            <Button onClick={() => void calculate()} disabled={isBusy}>
              {isRunning ? 'Расчёт…' : 'Рассчитать'}
            </Button>
          }
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="История"
        description={`${runs.length} ${pluralRu(runs.length, 'запуск', 'запуска', 'запусков')} текущего плана. Снимки входов и результатов сохраняются; для правок создаётся копия.`}
        actions={
          <Button size="sm" onClick={() => void calculate()} disabled={isBusy}>
            {isRunning ? 'Расчёт…' : 'Новый запуск'}
          </Button>
        }
      />

      {detailLoading ? <p className="muted-text">Загружаем расчёт № {runParam}…</p> : null}
      {detailError ? <InfoNote tone="danger">{detailError}</InfoNote> : null}

      {detailRun && !factOpen ? (
        <Card>
          <CardHead
            title={`Расчёт № ${detailRun.id}`}
            kicker="Открыт для просмотра"
            actions={
              <>
                <StatusBadge status={detailRun.status} />
                <Link to={`/result?run=${detailRun.id}`} className="btn btn--secondary btn--md">
                  Открыть результат
                </Link>
                <Button variant="ghost" size="sm" onClick={clearDetail}>
                  Скрыть
                </Button>
              </>
            }
            subtitle={`${formatDateTime(detailRun.createdAt)} · версия ${detailRun.revision} · ${detailRun.scenarioCodes.join(', ')}`}
          />
          {detailRun.facts.length > 0 ? (
            <FactsTable facts={detailRun.facts} />
          ) : (
            <InfoNote tone="info" title="Фактов пока нет">
              Нажмите «Внести факт», чтобы сохранить фактическое значение рядом с исходным прогнозом.
            </InfoNote>
          )}
          {currentPlan.kind !== 'cash' ? (
            <div className="card-footer-actions">
              <Link to={`/history?run=${detailRun.id}&fact=1`} className="btn btn--primary btn--md">
                <Icon name="flag" size={16} />
                Внести факт
              </Link>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <CardHead
          title="Запуски"
          kicker="Снимки и сравнение"
          actions={
            <>
              <Badge tone={selectedIds.length === 2 ? 'info' : 'neutral'}>
                Выбрано для сравнения: {selectedIds.length} из 2
              </Badge>
              <Button
                size="sm"
                onClick={() => setCompareRequested(true)}
                disabled={selectedIds.length !== 2 || isBusy}
              >
                Сравнить
              </Button>
            </>
          }
        />
        <div className="history-list">
          {runs.map((run) => {
            const checked = selectedIds.includes(run.id);
            const canSelect = checked || selectedIds.length < 2;
            const isDetail = detailRun?.id === run.id;
            return (
              <article key={run.id} className={`history-run ${isDetail ? 'is-detail' : ''}`}>
                <div className="history-run-select">
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) => toggleSelect(run.id, event.target.checked)}
                      disabled={!canSelect || isBusy}
                      aria-label={`Выбрать расчёт № ${run.id} для сравнения`}
                    />
                  </label>
                </div>
                <div className="history-run-main">
                  <div className="history-run-title">
                    <strong>Расчёт № {run.id}</strong>
                    <StatusBadge status={run.status} />
                    {run.label ? <Badge tone="info">{run.label}</Badge> : null}
                    {run.factsCount ? <Badge tone="success">фактов: {run.factsCount}</Badge> : null}
                  </div>
                  <div className="history-run-meta">
                    <span>{formatDateTime(run.createdAt)}</span>
                    <span>версия {run.revision}</span>
                    <span>
                      сценарии:{' '}
                      {run.scenarioCodes.length > 0 ? run.scenarioCodes.join(', ') : '—'}
                    </span>
                  </div>
                  <div className="history-run-values">
                    <span>
                      <small>Лимит</small>
                      <strong>{run.commonLimit ? formatMoney(run.commonLimit) : '—'}</strong>
                    </span>
                    <span>
                      <small>Выбрано</small>
                      <strong>{run.selected.length > 0 ? run.selected.join(' + ') : '—'}</strong>
                    </span>
                    <span>
                      <small>Худший эффект</small>
                      <strong>
                        {run.worstEffect !== null && run.worstEffect !== undefined
                          ? formatSignedMoney(run.worstEffect)
                          : '—'}
                      </strong>
                    </span>
                  </div>
                </div>
                <div className="history-run-actions">
                  <Link to={`/result?run=${run.id}`} className="btn btn--secondary btn--sm">
                    Открыть
                  </Link>
                  {currentPlan.kind !== 'cash' ? (
                    <Link to={`/history?run=${run.id}&fact=1`} className="btn btn--ghost btn--sm">
                      Внести факт
                    </Link>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void copyRun(run.id)}
                    disabled={isBusy}
                  >
                    <Icon name="copy" size={15} />
                    Копия
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
        <p className="field-hint">
          Отметьте два расчёта и нажмите «Сравнить». Отличия входных параметров, лимитов, выбора и
          эффекта будут подсвечены.
        </p>
      </Card>

      {compareRequested ? (
        <Card className="compare-panel">
          <CardHead
            title="Сравнение запусков"
            kicker={compareRuns ? `№ ${compareRuns[0]?.id} и № ${compareRuns[1]?.id}` : 'Загружаем'}
            actions={
              <Button variant="ghost" size="sm" onClick={() => setCompareRequested(false)}>
                Скрыть
              </Button>
            }
          />
          {compareLoading ? <p className="muted-text">Загружаем два расчёта…</p> : null}
          {compareError ? <InfoNote tone="danger">{compareError}</InfoNote> : null}
          {compareRuns && compareRuns.length === 2 ? (
            <>
              <div className="compare-runs-head">
                {compareRuns.map((run) => (
                  <div key={run.id}>
                    <strong>№ {run.id}</strong>
                    <span>{formatDateTime(run.createdAt)}</span>
                    <StatusBadge status={run.status} />
                  </div>
                ))}
              </div>
              <div className="compare-columns">
                <section>
                  <h3>Изменённые входные данные</h3>
                  {comparedInputs.length === 0 ? (
                    <p className="muted-text">Входные параметры не менялись.</p>
                  ) : (
                    <ul className="diff-list">
                      {comparedInputs.map((item) => (
                        <li key={item.path}>
                          <span className="diff-label">{item.label}</span>
                          <span className="diff-values">
                            <span>{item.before}</span>
                            <Icon name="arrow" size={14} />
                            <strong>{item.after}</strong>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section>
                  <h3>Лимиты, выбор и эффект</h3>
                  <div className="table-scroll">
                    <table className="data-table compare-table">
                      <caption className="visually-hidden">Сравнение результатов двух запусков</caption>
                      <thead>
                        <tr>
                          <th scope="col">Показатель</th>
                          <th scope="col">№ {compareRuns[0].id}</th>
                          <th scope="col">№ {compareRuns[1].id}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comparedOutputs.map((row) => (
                          <tr key={row.label} className={row.changed ? 'compare-row--changed' : ''}>
                            <th scope="row">
                              {row.label}
                              {row.changed ? <Badge tone="warning">изменено</Badge> : null}
                            </th>
                            <td>{row.before}</td>
                            <td>{row.after}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </>
          ) : null}
        </Card>
      ) : null}

      {factOpen && detailRun && currentPlan.kind !== 'cash' ? (
        <FactDialog
          key={`${detailRun.id}-${factInitial?.value ?? ''}-${factInitial?.indicator ?? ''}`}
          run={detailRun}
          initial={factInitial}
          onClose={closeFact}
          onSaved={(updatedRun) => setDetailRun(updatedRun)}
        />
      ) : null}
    </>
  );
}
