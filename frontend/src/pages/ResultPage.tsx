import { useCalculatorPanel } from '../components/Layout';
import { Fragment, useEffect, useMemo, useState } from 'react';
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
import { LimitBars } from '../components/charts';
import { RuleDialog } from '../components/RuleDialog';
import { FactsTable } from '../components/FactsTable';
import { formatDate, formatDateTime, pluralRu } from '../lib/dates';
import { formatMoney, formatNumber, formatSignedMoney, parseDecimal, sumNumbers } from '../lib/money';
import { formatCount } from '../lib/units';
import { describeSelection, obligationAmount } from '../lib/engine';
import type { Project, Run, Variant } from '../types';

function projectCost(project: Project, scenarioCodes: string[]): number {
  return Math.max(0, ...scenarioCodes.map((code) => parseDecimal(project.forecasts[code]?.cost) || 0));
}

function projectBenefit(project: Project, scenarioCode: string): number {
  return parseDecimal(project.forecasts[scenarioCode]?.grossBenefit) || 0;
}

function projectWorst(project: Project, scenarioCodes: string[]): number | null {
  if (scenarioCodes.length === 0) return null;
  const values = scenarioCodes.map(
    (code) => projectBenefit(project, code) - (parseDecimal(project.forecasts[code]?.cost) || 0),
  );
  return Math.min(...values);
}

function variantStatus(variant: Variant, result: Run['result']): 'recommended' | 'allowed' | 'infeasible' {
  if (!variant.feasible) return 'infeasible';
  if (variant.projects.join('+') === result.selected.join('+')) return 'recommended';
  return 'allowed';
}

function VariantsTable({
  variants,
  result,
  emptyFeasible,
  onRule,
}: {
  variants: Variant[];
  result: Run['result'];
  emptyFeasible: Variant | null | undefined;
  onRule: (ruleId: string) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const rows = variants.filter((variant) => !(emptyFeasible && variant.projects.length === 0));
  if (rows.length === 0) return null;
  return (
    <div className="table-scroll">
      <table className="data-table variants-table">
        <caption className="visually-hidden">Все проверенные варианты набора заявок</caption>
        <thead>
          <tr>
            <th scope="col">Вариант</th>
            <th scope="col">Статус</th>
            <th scope="col">Стоимость</th>
            <th scope="col">Часы</th>
            <th scope="col">Услуга</th>
            <th scope="col">Худший эффект</th>
            <th scope="col">Причина</th>
            <th scope="col">
              <span className="visually-hidden">Подробности</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((variant) => {
            const status = variantStatus(variant, result);
            const isOpen = expanded === variant.key;
            return (
              <Fragment key={variant.key}>
                <tr className={isOpen ? 'variant-row--open' : ''}>
                  <th scope="row">{variant.label}</th>
                  <td>
                    {status === 'recommended' ? (
                      <Badge tone="success">Рекомендован</Badge>
                    ) : status === 'allowed' ? (
                      <Badge tone="info">Допустим</Badge>
                    ) : (
                      <Badge tone="danger">Не проходит</Badge>
                    )}
                  </td>
                  <td className="numeric-cell">{formatMoney(variant.cost)}</td>
                  <td className="numeric-cell">{formatCount(Number(variant.hours), 'ч')}</td>
                  <td className="numeric-cell">{formatCount(variant.patients, 'пациентов')}</td>
                  <td className="numeric-cell">
                    {variant.worstEffect !== null ? formatSignedMoney(variant.worstEffect) : '—'}
                  </td>
                  <td className="variant-reason">
                    {variant.violations.length === 0 ? (
                      'Ограничения выполнены'
                    ) : (
                      <>
                        {variant.violations[0].message}
                        {variant.violations.length > 1 ? (
                          <Badge tone="neutral">ещё {variant.violations.length - 1}</Badge>
                        ) : null}
                      </>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="view-button"
                      aria-label={`${isOpen ? 'Свернуть' : 'Раскрыть'} вариант ${variant.label}`}
                      aria-expanded={isOpen}
                      onClick={() => setExpanded(isOpen ? null : variant.key)}
                    >
                      {isOpen ? 'Скрыть' : 'Подробнее'} <Icon name={isOpen ? 'chevron' : 'arrow'} size={15} />
                    </button>
                  </td>
                </tr>
                {isOpen ? (
                  <tr className="variant-details-row">
                    <td colSpan={8}>
                      <div className="variant-details">
                        <div>
                          <h3>Почему такой статус</h3>
                          {variant.violations.length === 0 ? (
                            <p>Ограничения выполнены: услуга, лимит и мощность в допуске.</p>
                          ) : (
                            <ul className="violations-list">
                              {variant.violations.map((violation, index) => (
                                <li key={`${violation.code}-${index}`}>
                                  <span>{violation.message}</span>
                                  <Button variant="ghost" size="sm" onClick={() => onRule(violation.ruleId)}>
                                    Основание
                                  </Button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div>
                          <h3>Эффект по сценариям</h3>
                          <div className="effects-grid">
                            {result.scenarioCodes.map((code) => (
                              <span key={code}>
                                <small>{code}</small>
                                <strong>
                                  {variant.effects[code] !== undefined
                                    ? formatSignedMoney(variant.effects[code])
                                    : '—'}
                                </strong>
                              </span>
                            ))}
                          </div>
                          <p className="muted-text">
                            Стоимость: {formatMoney(variant.cost)}; услуга:{' '}
                            {formatCount(variant.patients, 'пациентов')}; часы:{' '}
                            {formatCount(Number(variant.hours), 'ч')}.
                          </p>
                        </div>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function ResultPage() {
  const { currentPlan, latestRun, api, stale, calculate, copyRun, isBusy, isRunning } = useApp();
  const [searchParams] = useSearchParams();
  const { panel, tabs } = useCalculatorPanel('decision', {
    decision: 'Решение',
    details: 'По сценариям',
    options: 'Варианты',
    distribution: 'Распределение',
  });
  const runParam = searchParams.get('run');
  const [historicalRun, setHistoricalRun] = useState<Run | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [ruleId, setRuleId] = useState<string | null>(null);

  useEffect(() => {
    if (!runParam) {
      setHistoricalRun(null);
      setHistoryError(null);
      return;
    }
    if (latestRun?.id === runParam) {
      setHistoricalRun(null);
      setHistoryError(null);
      return;
    }
    let active = true;
    setLoadingHistory(true);
    setHistoryError(null);
    api
      .getRun(runParam)
      .then((run) => {
        if (active) setHistoricalRun(run);
      })
      .catch((caught: unknown) => {
        if (active) setHistoryError(caught instanceof Error ? caught.message : 'Расчёт не найден.');
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [runParam, latestRun?.id, api]);

  const displayRun = runParam
    ? (historicalRun ?? (latestRun?.id === runParam ? latestRun : null))
    : latestRun;
  const isHistorical = Boolean(runParam && latestRun?.id !== runParam);
  const isStale = Boolean(stale && !isHistorical);

  const selectedProjects = useMemo(() => {
    if (!displayRun) return [];
    return displayRun.result.selected
      .map((code) => displayRun.snapshot.projects.find((project) => project.code === code))
      .filter((project): project is Project => Boolean(project));
  }, [displayRun]);

  if (!displayRun) {
    if (loadingHistory || runParam) {
      return (
        <>
          <PageHeader title="Результат" description="Просмотр сохранённого расчёта." />
          {loadingHistory ? <p className="muted-text">Загружаем расчёт № {runParam}…</p> : null}
          {historyError ? (
            <InfoNote tone="danger" title="Расчёт не найден">
              <p>{historyError}</p>
              <Link to="/history" className="text-link">
                Вернуться в историю
                <Icon name="chevron" size={14} />
              </Link>
            </InfoNote>
          ) : null}
        </>
      );
    }
    return (
      <>
        <PageHeader
          title="Результат"
          description="Рекомендация Минфину, проверки и причины отказа по последнему запуску."
        />
        <EmptyState
          icon="chart"
          title={currentPlan ? 'Расчёт ещё не выполнялся' : 'Нет черновика расчёта'}
          description={
            currentPlan
              ? 'Нажмите «Рассчитать», чтобы проверить сценарии и выбрать допустимый набор проектов.'
              : 'Создайте черновик или откройте учебный пример. Результат появится после первого запуска.'
          }
          actions={
            currentPlan ? (
              <Button onClick={() => void calculate()} disabled={isBusy}>
                {isRunning ? 'Расчёт…' : 'Рассчитать'}
              </Button>
            ) : (
              <Link to="/overview" className="btn btn--primary btn--md">
                Перейти к обзору
              </Link>
            )
          }
        />
      </>
    );
  }

  const { result, snapshot } = displayRun;
  const isCash = snapshot.kind === 'cash';
  const isNoFeasible = result.status === 'no_feasible_plan';
  const isGap =
    result.status === 'budget_gap' || result.status === 'cash_gap' || result.status === 'resource_gap';
  const minLimitCode =
    displayRun.scenarioCodes
      .filter((code) => result.limits[code] !== undefined)
      .sort((left, right) => parseDecimal(result.limits[left]) - parseDecimal(result.limits[right]))[0] ??
    null;
  const selectedVariant =
    result.variants.find((variant) => variant.projects.join('+') === result.selected.join('+')) ?? null;
  const emptyFeasible = result.emptyFeasible ?? null;
  const emptyIsRecommended = result.status === 'ok' && result.selected.length === 0;
  const whyLines = describeSelection(result, snapshot);
  const grossBenefitByScenario = Object.fromEntries(
    displayRun.scenarioCodes.map((code) => [
      code,
      sumNumbers(selectedProjects.map((project) => projectBenefit(project, code))),
    ]),
  ) as Record<string, number>;
  const selectedCostByScenario = Object.fromEntries(
    displayRun.scenarioCodes.map((code) => [
      code,
      sumNumbers(selectedProjects.map((project) => parseDecimal(project.forecasts[code]?.cost) || 0)),
    ]),
  ) as Record<string, number>;

  function projectEffect(project: Project): number | null {
    return projectWorst(project, displayRun?.scenarioCodes ?? []);
  }

  return (
    <>
      <PageHeader
        title="Результат"
        description={`Расчёт № ${displayRun.id} от ${formatDateTime(displayRun.createdAt)}. Версия ${displayRun.snapshot.revision}. Сценарии: ${displayRun.scenarioCodes.join(', ')}.`}
        actions={
          <>
            {result.status === 'cash_gap' && displayRun.result.gap?.date ? (
              <Link
                to={`/obligations?run=${displayRun.id}${displayRun.result.gap.date ? `&focus=${displayRun.result.gap.date}` : ''}`}
                className="btn btn--primary btn--md"
              >
                Открыть календарь
                <Icon name="arrow" size={16} />
              </Link>
            ) : null}
            {!isCash ? (
              <Link to={`/history?run=${displayRun.id}&fact=1`} className="btn btn--ghost btn--md">
                <Icon name="flag" size={16} />
                Внести факт
              </Link>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void copyRun(displayRun.id)}
              disabled={isBusy}
            >
              <Icon name="copy" size={16} />
              Скопировать для редактирования
            </Button>
          </>
        }
      />

      {isStale ? (
        <InfoNote tone="warning" title="Данные изменились — нужен пересчёт">
          Этот результат получен для сохранённой версии. В черновике есть более новые правки; старые цифры
          помечены «Нужен пересчёт». Нажмите «Рассчитать», чтобы получить новый запуск.
        </InfoNote>
      ) : null}
      {isHistorical ? (
        <InfoNote tone="info" title={`Просмотр расчёта № ${displayRun.id}`}>
          Прошлые расчёты доступны только для просмотра. Для редактирования условий создайте копию расчёта —
          оригинал и его история сохранятся.
        </InfoNote>
      ) : null}

      {isCash ? (
        <>
          <Card>
            <CardHead
              title={result.status === 'cash_gap' ? 'Кассовый разрыв' : 'Кассовый план выполним'}
              kicker="Кассовый пример"
              actions={<StatusBadge status={result.status} />}
              subtitle={`Расчёт № ${displayRun.id} · ${displayRun.scenarioCodes.join(', ')}`}
            />
            {result.gap ? (
              <InfoNote tone="danger" title="Отбор остановлен">
                <div className="gap-message">
                  <span>{result.gap.message}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setRuleId(result.gap?.ruleId ?? 'alpha_cash')}
                  >
                    Основание
                  </Button>
                </div>
              </InfoNote>
            ) : (
              <InfoNote tone="success" title="Выплаты обеспечены">
                На каждую дату доступно не меньше обязательных выплат. Гибкие выплаты распределены только
                между разрешёнными датами.
              </InfoNote>
            )}
            {result.cash ? (
              <>
                <div className="table-scroll">
                  <table className="data-table cash-table">
                    <caption className="visually-hidden">Кассовый план по датам</caption>
                    <thead>
                      <tr>
                        <th scope="col">Дата</th>
                        <th scope="col">Доступно</th>
                        <th scope="col">Обязательные выплаты</th>
                        <th scope="col">Гибкие выплаты</th>
                        <th scope="col">Проценты</th>
                        <th scope="col">Накоплено</th>
                        <th scope="col">Остаток</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.cash.dates.map((date, index) => {
                        const balance =
                          (parseDecimal(result.cash?.cumulativeAvailable[index]) || 0) -
                          (parseDecimal(result.cash?.cumulativePayments[index]) || 0);
                        return (
                          <tr
                            key={date}
                            className={date === result.gap?.date ? 'cash-row--focus cash-row--danger' : ''}
                          >
                            <th scope="row">{formatDate(date)}</th>
                            <td className="numeric-cell">
                              {formatMoney(result.cash?.cumulativeAvailable[index])}
                            </td>
                            <td className="numeric-cell">{formatMoney(result.cash?.fixedByDate[index])}</td>
                            <td className="numeric-cell">
                              {formatMoney(result.cash?.flexibleByDate[index])}
                            </td>
                            <td className="numeric-cell">
                              {formatMoney(result.cash?.interestByDate[index])}
                            </td>
                            <td className="numeric-cell">
                              {formatMoney(result.cash?.cumulativePayments[index])}
                            </td>
                            <td className={`numeric-cell ${balance < -0.005 ? 'text-danger' : ''}`}>
                              {formatMoney(balance)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="muted-text">
                  Накопленные выплаты по плану:{' '}
                  {formatMoney(result.cash.cumulativePayments[result.cash.cumulativePayments.length - 1])}.
                  Годовые обязательства фрагмента:{' '}
                  {formatMoney(sumNumbers(displayRun.snapshot.obligations.map(obligationAmount)))}. Гибкая
                  строка: заявка{' '}
                  {result.cash.flexibleRequested.map((value) => formatMoney(value, false)).join(' / ')},
                  утверждено{' '}
                  {result.cash.flexibleApproved.map((value) => formatMoney(value, false)).join(' / ')}.
                </p>
              </>
            ) : null}
            <div className="card-footer-actions">
              <Link
                to={`/obligations?run=${displayRun.id}${result.gap?.date ? `&focus=${result.gap.date}` : ''}`}
                className="btn btn--primary btn--md"
              >
                Открыть платёжный календарь
                <Icon name="arrow" size={16} />
              </Link>
            </div>
          </Card>
          <Card>
            <CardHead
              title="Решение по заявкам"
              kicker={result.status === 'cash_gap' ? 'Остановлено до выбора' : 'Заявки не участвуют'}
            />
            <InfoNote tone={result.status === 'cash_gap' ? 'warning' : 'info'}>
              {result.status === 'cash_gap'
                ? 'Для кассового разрыва рекомендация не показывается: сначала нужно закрыть разрыв или согласовать источник. В истории сохранены и исходный, и проблемный запуски.'
                : 'В этом примере проверяется только график выплат. Для отбора проектов откройте пример с годовым бюджетом.'}
            </InfoNote>
          </Card>
        </>
      ) : (
        <>
          {tabs}
          {panel === 'decision' && (
            <>
              {isGap && result.gap ? (
                <Card>
                  <CardHead title="Отбор остановлен" kicker="Обязательные расходы" />
                  <InfoNote
                    tone="danger"
                    title={result.gap.kind === 'budget' ? 'Не хватает бюджета' : 'Не хватает ресурса'}
                  >
                    <div className="gap-message">
                      <span>{result.gap.message}</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setRuleId(result.gap?.ruleId ?? 'alpha_budget_gap')}
                      >
                        Основание
                      </Button>
                    </div>
                    <div className="gap-metrics">
                      <span>
                        <small>Требуется</small>
                        <strong>{formatMoney(result.gap.required)}</strong>
                      </span>
                      <span>
                        <small>Доступно</small>
                        <strong>{formatMoney(result.gap.available)}</strong>
                      </span>
                      <span>
                        <small>Разрыв</small>
                        <strong>{formatMoney(result.gap.gap)}</strong>
                      </span>
                      {result.gap.scenario ? (
                        <span>
                          <small>Сценарий</small>
                          <strong>{result.gap.scenario}</strong>
                        </span>
                      ) : null}
                    </div>
                  </InfoNote>
                </Card>
              ) : null}

              {isNoFeasible ? (
                <Card>
                  <CardHead
                    title="Нет допустимого набора"
                    kicker="Ограничения проектов"
                    actions={<StatusBadge status={result.status} />}
                  />
                  <InfoNote tone="warning" title="Ни одна заявка не проходит ограничения">
                    Победитель не выбран. Проверьте нарушения по вариантам ниже: минимум услуги, общий лимит и
                    доступная мощность. Допустимый пустой набор показывается отдельно.
                  </InfoNote>
                </Card>
              ) : null}

              {result.status === 'ok' ? (
                <div className="result-top">
                  <Card className="recommendation-card">
                    <CardHead
                      title="Рекомендация Минфину"
                      kicker={`Расчёт № ${displayRun.id}`}
                      actions={<StatusBadge status={result.status} />}
                      subtitle={`${displayRun.scenarioCodes.length} ${pluralRu(displayRun.scenarioCodes.length, 'сценарий', 'сценария', 'сценариев')} · общий лимит ${formatMoney(result.commonLimit)}`}
                    />
                    {selectedProjects.length > 0 ? (
                      <>
                        <div className="recommended-projects">
                          {selectedProjects.map((project) => {
                            const worst = projectEffect(project);
                            return (
                              <article className="recommended-project" key={project.id}>
                                <div className="recommended-project-kicker">
                                  Проект {project.code} · {project.agency}
                                </div>
                                <h3>{project.name}</h3>
                                <div className="recommended-metrics">
                                  <div>
                                    <span>Стоимость</span>
                                    <strong>
                                      {formatMoney(projectCost(project, displayRun.scenarioCodes))}
                                    </strong>
                                  </div>
                                  <div>
                                    <span>Худший чистый эффект</span>
                                    <strong
                                      className={
                                        worst !== null && worst >= 0 ? 'text-positive' : 'text-danger'
                                      }
                                    >
                                      {worst !== null ? formatSignedMoney(worst) : '—'}
                                    </strong>
                                  </div>
                                </div>
                              </article>
                            );
                          })}
                        </div>
                        <div className="recommendation-total">
                          <span>Стоимость набора</span>
                          <strong>
                            {formatMoney(
                              selectedVariant?.cost ??
                                sumNumbers(
                                  selectedProjects.map((project) =>
                                    projectCost(project, displayRun.scenarioCodes),
                                  ),
                                ),
                            )}
                          </strong>
                          <span>Худший чистый эффект набора</span>
                          <strong
                            className={
                              result.worstEffect && parseDecimal(result.worstEffect) >= 0
                                ? 'text-positive'
                                : 'text-danger'
                            }
                          >
                            {result.worstEffect !== null ? formatSignedMoney(result.worstEffect) : '—'}
                          </strong>
                          <span>Худший сценарий</span>
                          <strong>{result.worstScenario ?? '—'}</strong>
                        </div>
                        <section className="why-block">
                          <h3>
                            Почему выбран{' '}
                            {selectedProjects.length === 1
                              ? selectedProjects[0].code
                              : 'набор ' + result.selected.join(' + ')}
                          </h3>
                          <ul>
                            {whyLines.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        </section>
                      </>
                    ) : (
                      <div className="empty-set-card">
                        <Badge tone="success">Допустимый пустой набор</Badge>
                        <p>
                          Проекты не требуются: ни одна заявка не даёт положительного эффекта без нарушения
                          ограничений. Сервер вернул допустимый пустой набор, а не ошибку.
                        </p>
                        <div className="recommendation-total">
                          <span>Худший чистый эффект</span>
                          <strong>{formatSignedMoney(result.worstEffect ?? '0')}</strong>
                        </div>
                      </div>
                    )}
                    {emptyFeasible && !emptyIsRecommended ? (
                      <InfoNote tone="info" title="Допустимый пустой набор">
                        Пустой набор тоже проходит ограничения и показан отдельно. Он не выбран, потому что
                        уступает по худшему чистому эффекту.
                      </InfoNote>
                    ) : null}
                  </Card>
                  <Card>
                    <CardHead
                      title="Лимиты по сценариям, млн"
                      subtitle="Сколько останется на проекты после обязательных выплат и резерва."
                    />
                    <LimitBars
                      limits={result.limits}
                      scenarioCodes={displayRun.scenarioCodes}
                      highlightCode={minLimitCode}
                    />
                    <InfoNote tone="info" title="Общий лимит">
                      Для отбора берём самый низкий лимит — <strong>{formatMoney(result.commonLimit)}</strong>
                      {minLimitCode ? ' в ' + minLimitCode : ''}.
                    </InfoNote>
                  </Card>
                </div>
              ) : null}
            </>
          )}
          {panel === 'details' && (result.status === 'ok' || isGap) ? (
            <Card>
              <CardHead title="Результаты по сценариям" kicker="Проверка выбранного набора" />
              <div className="table-scroll">
                <table className="data-table result-scenario-table">
                  <caption className="visually-hidden">Результаты по сценариям</caption>
                  <thead>
                    <tr>
                      <th scope="col">Сценарий</th>
                      <th scope="col">Ставка</th>
                      <th scope="col">Лимит</th>
                      <th scope="col">Стоимость набора</th>
                      <th scope="col">Выгода</th>
                      <th scope="col">Эффект</th>
                      <th scope="col">Остаток</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRun.scenarioCodes.map((code) => (
                      <tr key={code}>
                        <th scope="row">{code}</th>
                        <td>
                          {formatNumber(result.alpha[code]?.ratePct)} %
                          <div className="muted-text">
                            Проценты за год — {formatMoney(result.alpha[code]?.interest)}
                          </div>
                        </td>
                        <td className="numeric-cell">{formatMoney(result.limits[code])}</td>
                        <td className="numeric-cell">
                          {result.selected.length > 0 ? formatMoney(selectedCostByScenario[code]) : '—'}
                        </td>
                        <td className="numeric-cell">
                          {result.selected.length > 0 ? formatMoney(grossBenefitByScenario[code]) : '—'}
                        </td>
                        <td className="numeric-cell">
                          {result.effectByScenario[code] !== undefined
                            ? formatSignedMoney(result.effectByScenario[code])
                            : '—'}
                        </td>
                        <td className="numeric-cell">
                          {result.balances[code] !== undefined ? formatMoney(result.balances[code]) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {result.selected.length > 0 && selectedVariant ? (
                <div className="result-balance-note">
                  <span>
                    Проверка по сценариям: стоимость {formatMoney(selectedVariant.cost)} и услуга{' '}
                    {formatCount(selectedVariant.patients, 'пациентов')} не превышают ограничений. Остаток в{' '}
                    {displayRun.scenarioCodes[0]} —{' '}
                    {formatMoney(result.balances[displayRun.scenarioCodes[0]])}, в последнем сценарии —{' '}
                    {formatMoney(
                      result.balances[displayRun.scenarioCodes[displayRun.scenarioCodes.length - 1]],
                    )}
                    .
                  </span>
                </div>
              ) : null}
            </Card>
          ) : null}
          {panel === 'details' && !(result.status === 'ok' || isGap) && (
            <InfoNote tone="info">
              В этом расчёте нет выбранного набора. Откройте «Варианты», чтобы увидеть причины.
            </InfoNote>
          )}
          {panel === 'options' && (
            <Card>
              <CardHead
                title="Варианты набора"
                kicker="Все проверенные варианты"
                subtitle="Нажмите «Подробнее», чтобы увидеть эффект по каждому сценарию и причины отказа."
              />
              <VariantsTable
                variants={result.variants}
                result={result}
                emptyFeasible={emptyFeasible}
                onRule={setRuleId}
              />
              {result.variants.length === 0 ? (
                <p className="muted-text">Сервер не вернул варианты для этого запуска.</p>
              ) : null}
            </Card>
          )}
          {panel === 'distribution' && !result.distribution.length && (
            <InfoNote tone="info">У этого расчёта нет распределения по ведомствам.</InfoNote>
          )}
          {panel === 'distribution' && result.distribution.length > 0 ? (
            <Card>
              <CardHead
                title="Распределение рекомендации"
                kicker="По ведомствам, статьям, территориям и датам"
              />
              <div className="table-scroll">
                <table className="data-table distribution-table">
                  <caption className="visually-hidden">Распределение выбранного набора</caption>
                  <thead>
                    <tr>
                      <th scope="col">Ведомство</th>
                      <th scope="col">Статья</th>
                      <th scope="col">Территория</th>
                      <th scope="col">Дата платежа</th>
                      <th scope="col">Сумма</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.distribution.map((row, index) => (
                      <tr key={`${row.projectCode}-${row.date}-${index}`}>
                        <th scope="row">{row.agency}</th>
                        <td>
                          {row.budgetArticle}
                          <div className="muted-text">{row.projectName}</div>
                        </td>
                        <td>{row.territory}</td>
                        <td>{formatDate(row.date)}</td>
                        <td className="numeric-cell">{formatMoney(row.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </>
      )}

      {(isCash || panel === 'decision') && displayRun.facts.length > 0 ? (
        <Card>
          <CardHead
            title="Фактические показатели"
            kicker={`Прогноз и факт · расчёт № ${displayRun.id}`}
            actions={
              <Link to={`/history?run=${displayRun.id}`} className="text-link">
                Открыть в истории
                <Icon name="chevron" size={14} />
              </Link>
            }
          />
          <FactsTable facts={displayRun.facts} />
        </Card>
      ) : null}

      <div className="result-footer-actions">
        <Link to="/history" className="btn btn--secondary btn--md">
          <Icon name="history" size={16} />
          Все расчёты и сравнение
        </Link>
        <Link to="/overview" className="btn btn--ghost btn--md">
          Вернуться к обзору
        </Link>
      </div>

      <RuleDialog ruleId={ruleId} onClose={() => setRuleId(null)} />
    </>
  );
}
