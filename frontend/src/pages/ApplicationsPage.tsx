import { useCalculatorPanel, CalculatorExamples as ExamplesDialog } from '../components/Layout';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../state/AppContext';
import { Badge, Button, Card, CardHead, EmptyState, Icon, InfoNote, PageHeader } from '../components/ui';
import { DateField, NumberField, TextAreaField, TextField } from '../components/fields';
import { makeId } from '../lib/ids';
import { formatMoney, parseDecimal, sumNumbers } from '../lib/money';
import { pluralRu } from '../lib/dates';
import { formatCount } from '../lib/units';
import { availableHours } from '../lib/engine';
import type { Forecast, Project } from '../types';

type EditorTab = 'responsible' | 'cost' | 'result';

function scenariosSummary(codes: string[]): string {
  if (codes.length === 0) return 'сценарии не выбраны';
  if (codes.length === 4 && ['S1', 'S2', 'S3', 'S4'].every((code) => codes.includes(code))) {
    return 'S1–S4';
  }
  return codes.join(', ');
}

function nextAvailableCode(existing: Set<string>): string {
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (!existing.has(letter)) return letter;
  }
  let index = 3;
  while (existing.has(`P${index}`)) index += 1;
  return `P${index}`;
}

function nextCopyCode(base: string, existing: Set<string>): string {
  let index = 2;
  while (existing.has(`${base}${index}`)) index += 1;
  return `${base}${index}`;
}

function projectCost(project: Project, scenarioCodes: string[]): number {
  return Math.max(0, ...scenarioCodes.map((code) => parseDecimal(project.forecasts[code]?.cost) || 0));
}

export default function ApplicationsPage() {
  const {
    currentPlan,
    latestRun,
    updatePlan,
    createDraft,
    requestConfirm,
    showToast,
    isBusy,
    dirty,
    stale,
    fieldErrorMap,
  } = useApp();
  const [searchParams] = useSearchParams();
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [tab, setTab] = useState<EditorTab>('responsible');
  const forecastRef = useRef<HTMLElement | null>(null);

  const projectParam = searchParams.get('project');
  const scenarioParam = searchParams.get('scenario');
  const { panel, open, tabs } = useCalculatorPanel(
    projectParam || scenarioParam
      ? 'editor'
      : Object.keys(fieldErrorMap).some((path) => path === 'discountRate' || path.startsWith('service.') || path.startsWith('resource.'))
        ? 'service'
        : 'list',
    {
      list: 'Все заявки',
      service: 'Условия отбора',
      ...(currentPlan?.projects.length ? { editor: 'Карточка проекта' } : {}),
    },
  );

  useEffect(() => {
    if (!currentPlan) return;
    if (projectParam && currentPlan.projects.some((project) => project.id === projectParam)) {
      setSelectedProjectId(projectParam);
    } else if (
      !selectedProjectId ||
      !currentPlan.projects.some((project) => project.id === selectedProjectId)
    ) {
      setSelectedProjectId(currentPlan.projects[0]?.id ?? null);
    }
    if (scenarioParam) setTab('result');
    // Навигация по ошибке приходит параметрами project/scenario.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectParam, scenarioParam, currentPlan?.id]);

  const selectedProject =
    currentPlan?.projects.find((project) => project.id === selectedProjectId) ??
    currentPlan?.projects[0] ??
    null;
  const selectedIndex =
    currentPlan && selectedProject
      ? currentPlan.projects.findIndex((project) => project.id === selectedProject.id)
      : -1;

  useEffect(() => {
    if (tab === 'result' && scenarioParam) {
      const element = document.getElementById(`forecast-${scenarioParam}`);
      element?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      forecastRef.current = element;
    }
  }, [tab, scenarioParam, selectedProject?.id]);

  const serviceTotal = useMemo(() => {
    if (!currentPlan) return 0;
    return (
      (parseDecimal(currentPlan.service.base) || 0) +
      sumNumbers(currentPlan.projects.map((project) => project.serviceIncrement))
    );
  }, [currentPlan]);

  const singleProjectService = useMemo(() => {
    if (!currentPlan || !selectedProject) return 0;
    return (
      (parseDecimal(currentPlan.service.base) || 0) + (parseDecimal(selectedProject.serviceIncrement) || 0)
    );
  }, [currentPlan, selectedProject]);

  if (!currentPlan) {
    return (
      <>
        <PageHeader
          title="Заявки"
          description="Карточки проектов, общая услуга территории и заявки ведомств на финансирование."
        />
        <EmptyState
          icon="document"
          title="Нет черновика расчёта"
          description="Создайте черновик или откройте учебный пример с двумя заявками A и B."
          actions={
            <>
              <Button onClick={() => void createDraft()} disabled={isBusy}>
                Создать черновик расчёта
              </Button>
              <Button variant="secondary" onClick={() => setExamplesOpen(true)} disabled={isBusy}>
                Загрузить пример
              </Button>
            </>
          }
        />
        <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
      </>
    );
  }

  if (currentPlan.kind === 'cash') {
    return (
      <>
        <PageHeader
          title="Заявки"
          description="В кассовом примере заявки не участвуют: проверяется только фрагмент обязательств и кассовый календарь."
        />
        <Card>
          <InfoNote tone="info" title="Здесь нет выбора проектов">
            Кассовый пример отдельный. Чтобы увидеть две заявки, общую услугу и выбор победителя, откройте
            пример с годовым бюджетом.
          </InfoNote>
          <div className="card-footer-actions">
            <Link to="/obligations" className="btn btn--primary btn--md">
              Открыть обязательства
              <Icon name="arrow" size={16} />
            </Link>
          </div>
        </Card>
      </>
    );
  }

  const plan = currentPlan;
  const service = plan.service;
  const resource = plan.resource;
  const resourceAvailable = availableHours(plan);
  const basePath = selectedIndex >= 0 ? `projects.${selectedIndex}` : '';

  function selectProject(id: string): void {
    open('editor');
    setSelectedProjectId(id);
    setTab('responsible');
  }

  function updateService(
    field: 'name' | 'unit' | 'territory' | 'date' | 'base' | 'minimum' | 'target' | 'weight',
    value: string,
  ): void {
    updatePlan((draft) => {
      draft.service[field] = value;
    });
  }

  function updateProjectProject(patch: Partial<Project>): void {
    if (!selectedProject) return;
    updatePlan((draft) => {
      const project = draft.projects.find((entry) => entry.id === selectedProject.id);
      if (project) Object.assign(project, patch);
    });
  }

  function updateForecast(scenarioCode: string, field: keyof Forecast, value: string): void {
    if (!selectedProject) return;
    updatePlan((draft) => {
      const project = draft.projects.find((entry) => entry.id === selectedProject.id);
      if (!project) return;
      const forecast = project.forecasts[scenarioCode];
      if (forecast) forecast[field] = value;
    });
  }

  function updateScheduleCell(index: number, field: 'date' | 'sharePct', value: string): void {
    if (!selectedProject) return;
    updatePlan((draft) => {
      const project = draft.projects.find((entry) => entry.id === selectedProject.id);
      if (!project) return;
      const cell = project.schedule[index];
      if (cell) cell[field] = value;
    });
  }

  function addScheduleCell(): void {
    if (!selectedProject) return;
    updatePlan((draft) => {
      const project = draft.projects.find((entry) => entry.id === selectedProject.id);
      if (!project) return;
      const current = sumNumbers(project.schedule.map((cell) => cell.sharePct));
      const remaining = Math.max(0, 100 - current);
      project.schedule.push({
        date: `${plan.year}-12-31`,
        sharePct: String(remaining),
      });
    });
  }

  function removeScheduleCell(index: number): void {
    if (!selectedProject) return;
    updatePlan((draft) => {
      const project = draft.projects.find((entry) => entry.id === selectedProject.id);
      if (!project) return;
      project.schedule = project.schedule.filter((_, cellIndex) => cellIndex !== index);
    });
  }

  function addProject(): void {
    const existing = new Set(plan.projects.map((project) => project.code));
    const code = nextAvailableCode(existing);
    const forecasts: Record<string, Forecast> = {};
    for (const scenario of plan.scenarios) {
      forecasts[scenario.code] = {
        date: '2028-12-31',
        grossBenefit: '',
        cost: '',
        source: '',
        assumptions: '',
      };
    }
    const project: Project = {
      id: makeId('project'),
      code,
      name: 'Новая заявка',
      agency: '',
      program: '',
      territory: plan.service.territory,
      executor: '',
      budgetArticle: '',
      fundingSource: '',
      schedule: [{ date: `${plan.year}-12-31`, sharePct: '100' }],
      hours: '0',
      serviceIncrement: '0',
      forecasts,
    };
    updatePlan((draft) => {
      draft.projects.push(project);
    });
    open('editor');
    setSelectedProjectId(project.id);
    setTab('responsible');
    showToast(`Добавлена заявка ${code}. Заполните карточку.`, 'info');
  }

  async function copySelectedProject(): Promise<void> {
    if (!selectedProject) return;
    const existing = new Set(plan.projects.map((project) => project.code));
    const copy = structuredClone(selectedProject);
    copy.id = makeId('project');
    copy.code = nextCopyCode(selectedProject.code, existing);
    copy.name = `${selectedProject.name} (копия)`;
    updatePlan((draft) => {
      draft.projects.push(copy);
    });
    setSelectedProjectId(copy.id);
    showToast(`Создана копия заявки ${copy.code}.`, 'success');
  }

  async function deleteSelectedProject(): Promise<void> {
    if (!selectedProject) return;
    const confirmed = await requestConfirm({
      title: `Удалить заявку ${selectedProject.code}?`,
      message: 'Заявка будет удалена из черновика. Сохранённые расчёты и история останутся без изменений.',
      confirmLabel: 'Удалить заявку',
      tone: 'danger',
    });
    if (!confirmed) return;
    const nextId = plan.projects.find((project) => project.id !== selectedProject.id)?.id ?? null;
    updatePlan((draft) => {
      draft.projects = draft.projects.filter((project) => project.id !== selectedProject.id);
    });
    open('list');
    setSelectedProjectId(nextId);
    showToast(`Заявка ${selectedProject.code} удалена.`, 'info');
  }

  function errorFor(path: string): string | undefined {
    return fieldErrorMap[path]?.message;
  }

  return (
    <>
      <PageHeader
        title="Заявки"
        description="Сравните стоимость проектов, потребность в часах и прирост услуги для территории"
      />
      {tabs}

      {dirty || stale ? (
        <InfoNote tone="warning">Нажмите «Рассчитать», чтобы проверить обновлённые условия отбора.</InfoNote>
      ) : null}

      {panel === 'service' && (
        <div className="applications-top">
          <Card>
            <CardHead
              title="Общая услуга территории"
              kicker={service.territory}
              subtitle="К базовому уровню прибавляются результаты выбранных проектов. Минимум общий для всей территории."
              actions={
                <Badge tone="info">
                  +
                  {formatCount(
                    sumNumbers(currentPlan.projects.map((project) => project.serviceIncrement)),
                    service.unit,
                  )}
                </Badge>
              }
            />
            <div className="form-grid form-grid--2">
              <TextField
                label="Услуга"
                value={service.name}
                onValueChange={(value) => updateService('name', value)}
                disabled={isBusy}
              />
              <TextField
                label="Единица измерения"
                value={service.unit}
                onValueChange={(value) => updateService('unit', value)}
                disabled={isBusy}
              />
              <TextField
                label="Территория"
                value={service.territory}
                onValueChange={(value) => updateService('territory', value)}
                disabled={isBusy}
              />
              <DateField
                label="Дата оценки"
                value={service.date}
                onValueChange={(value) => updateService('date', value)}
                disabled={isBusy}
                error={errorFor('service.date')}
              />
              <NumberField
                label="Базовое значение"
                value={service.base}
                onValueChange={(value) => updateService('base', value)}
                unit={service.unit}
                error={errorFor('service.base')}
                disabled={isBusy}
              />
              <NumberField
                label="Минимум услуги"
                value={service.minimum}
                onValueChange={(value) => updateService('minimum', value)}
                unit={service.unit}
                error={errorFor('service.minimum')}
                disabled={isBusy}
              />
              <NumberField
                label="Цель по услуге"
                value={service.target}
                onValueChange={(value) => updateService('target', value)}
                unit={service.unit}
                hint="Используется при равенстве эффектов (β5)."
                disabled={isBusy}
              />
              <NumberField
                label="Вес цели"
                value={service.weight}
                onValueChange={(value) => updateService('weight', value)}
                unit="доля"
                disabled={isBusy}
              />
              <NumberField
                label="Ставка дисконтирования"
                value={plan.discountRate ?? '0'}
                onValueChange={(value) => updatePlan((draft) => {
                  draft.discountRate = value.replace(',', '.');
                })}
                error={errorFor('discountRate')}
                unit="доля"
                hint="Например, для 4 % введите 0,04"
                disabled={isBusy}
              />
            </div>
            <div className="service-summary">
              <span>
                Услуга при запуске всех заявок: <strong>{formatCount(serviceTotal, service.unit)}</strong>
              </span>
              <span>
                База <strong>{service.base}</strong> + приросты{' '}
                <strong>{sumNumbers(currentPlan.projects.map((project) => project.serviceIncrement))}</strong>
              </span>
              <span>
                Минимум <strong>{service.minimum}</strong>
              </span>
            </div>
          </Card>

          <Card>
            <CardHead title="Ресурс для заявок" kicker={`${resource.name} · ${resource.period}`} />
            <div className="resource-strip">
              <div>
                <small>Доступно</small>
                <strong>
                  {resourceAvailable} из {resource.total} {resource.unit}
                </strong>
              </div>
              <div>
                <small>Занято</small>
                <span>
                  {resource.committed} {resource.unit}
                </span>
              </div>
              <div>
                <small>Потрачено на помощь</small>
                <span>{resource.emergencyUsed ?? '0'} {resource.unit}</span>
              </div>
              <div>
                <small>Резерв помощи</small>
                <span>
                  {resource.emergencyReserved} {resource.unit}
                </span>
              </div>
            </div>
            <p className="field-hint">
              {currentPlan.projects.length === 0
                ? 'Заявок пока нет.'
                : currentPlan.projects
                    .slice(0, 4)
                    .map((project) => `${project.code} — ${project.hours} ${resource.unit}`)
                    .join(', ')}
              . Доступная мощность меняется на странице «Обязательства».
            </p>
            <Link to="/obligations?part=resource" className="text-link">
              Настроить мощность
              <Icon name="chevron" size={16} />
            </Link>
          </Card>
        </div>
      )}
      {panel === 'list' && (
        <Card>
          <CardHead
            title="Список заявок"
            kicker={`${currentPlan.projects.length} ${pluralRu(currentPlan.projects.length, 'заявка', 'заявки', 'заявок')}`}
            actions={
              <Button variant="secondary" size="sm" onClick={addProject} disabled={isBusy}>
                <Icon name="plus" size={16} />
                Добавить заявку
              </Button>
            }
          />
          {currentPlan.projects.length === 0 ? (
            <EmptyState
              icon="document"
              title="Заявок нет"
              description="Добавьте первую заявку: код, ведомство, стоимость по сценариям, график оплаты, ресурс и прирост услуги."
              actions={
                <Button onClick={addProject} disabled={isBusy}>
                  <Icon name="plus" size={16} />
                  Добавить заявку
                </Button>
              }
            />
          ) : (
            <div className="table-scroll">
              <table className="data-table project-table">
                <caption className="visually-hidden">Список заявок ведомств</caption>
                <thead>
                  <tr>
                    <th scope="col">Код</th>
                    <th scope="col">Проект</th>
                    <th scope="col">Ведомство</th>
                    <th scope="col">Макс. стоимость</th>
                    <th scope="col">Территория</th>
                    <th scope="col">Часы</th>
                    <th scope="col">Прирост</th>
                    <th scope="col">
                      <span className="visually-hidden">Действия</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {currentPlan.projects.map((project) => {
                    const isSelected = project.id === selectedProject?.id;
                    const cost = projectCost(project, currentPlan.selectedScenarios);
                    return (
                      <tr key={project.id} className={isSelected ? 'is-viewed' : ''}>
                        <th scope="row">
                          <span className="project-code">{project.code}</span>
                        </th>
                        <td>
                          <div className="project-name">{project.name}</div>
                          <div className="muted-text">{project.program}</div>
                        </td>
                        <td>{project.agency}</td>
                        <td className="numeric-cell">{formatMoney(cost)}</td>
                        <td>{project.territory}</td>
                        <td className="numeric-cell">
                          {project.hours} {resource.unit}
                        </td>
                        <td className="numeric-cell">
                          +{formatCount(Number(project.serviceIncrement), service.unit)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={`view-button ${isSelected ? 'is-active' : ''}`}
                            onClick={() => selectProject(project.id)}
                          >
                            Открыть
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {panel === 'editor' && selectedProject ? (
        <Card id="project-editor" className="project-editor">
          <CardHead
            title={`Заявка ${selectedProject.code} · ${selectedProject.name}`}
            kicker={selectedProject.agency || 'Ведомство не указано'}
            actions={
              <>
                <Badge tone={currentPlan.selectedScenarios.length ? 'info' : 'neutral'}>
                  {scenariosSummary(currentPlan.selectedScenarios)}
                </Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copySelectedProject()}
                  disabled={isBusy}
                >
                  <Icon name="copy" size={16} />
                  Копировать
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void deleteSelectedProject()}
                  disabled={isBusy}
                >
                  <Icon name="trash" size={16} />
                  Удалить
                </Button>
              </>
            }
          />
          <div className="editor-tabs" role="tablist" aria-label="Группы полей заявки">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'responsible'}
              className={`editor-tab ${tab === 'responsible' ? 'is-active' : ''}`}
              onClick={() => setTab('responsible')}
            >
              Ответственные
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'cost'}
              className={`editor-tab ${tab === 'cost' ? 'is-active' : ''}`}
              onClick={() => setTab('cost')}
            >
              Стоимость
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'result'}
              className={`editor-tab ${tab === 'result' ? 'is-active' : ''}`}
              onClick={() => setTab('result')}
            >
              Результат
            </button>
          </div>

          {tab === 'responsible' ? (
            <div className="form-grid form-grid--2">
              <TextField
                label="Код проекта"
                value={selectedProject.code}
                onValueChange={(value) => updateProjectProject({ code: value.toUpperCase() })}
                hint="Латинские буквы, уникальный в плане. В учебном примере A и B."
                error={errorFor(`${basePath}.code`)}
                disabled={isBusy}
                required
              />
              <TextField
                label="Название"
                value={selectedProject.name}
                onValueChange={(value) => updateProjectProject({ name: value })}
                disabled={isBusy}
                required
              />
              <TextField
                label="Ведомство"
                value={selectedProject.agency}
                onValueChange={(value) => updateProjectProject({ agency: value })}
                disabled={isBusy}
              />
              <TextField
                label="Программа"
                value={selectedProject.program}
                onValueChange={(value) => updateProjectProject({ program: value })}
                disabled={isBusy}
              />
              <TextField
                label="Территория"
                value={selectedProject.territory}
                onValueChange={(value) => updateProjectProject({ territory: value })}
                disabled={isBusy}
              />
              <TextField
                label="Исполнитель"
                value={selectedProject.executor}
                onValueChange={(value) => updateProjectProject({ executor: value })}
                disabled={isBusy}
              />
              <TextField
                label="Статья расхода"
                value={selectedProject.budgetArticle}
                onValueChange={(value) => updateProjectProject({ budgetArticle: value })}
                disabled={isBusy}
              />
              <TextField
                label="Допустимый источник финансирования"
                value={selectedProject.fundingSource}
                onValueChange={(value) => updateProjectProject({ fundingSource: value })}
                error={errorFor(`${basePath}.funding_source`)}
                disabled={isBusy}
              />
            </div>
          ) : null}

          {tab === 'cost' ? (
            <>
              <h3 className="form-section-title">Цена по сценариям</h3>
              <p className="field-hint">
                Для неделимой заявки резервируется максимум стоимости по включённым сценариям.
              </p>
              <div className="form-grid form-grid--4">
                {currentPlan.scenarios.map((scenario) => {
                  const forecast = selectedProject.forecasts[scenario.code];
                  return (
                    <NumberField
                      key={scenario.code}
                      label={`Цена · ${scenario.code}`}
                      value={forecast?.cost ?? ''}
                      onValueChange={(value) => updateForecast(scenario.code, 'cost', value)}
                      unit="млн"
                      error={errorFor(`${basePath}.cost.${scenario.code}`)}
                      disabled={isBusy}
                    />
                  );
                })}
              </div>
              <section className="dialog-section">
                <div className="dialog-section-head">
                  <h3>Даты и доли оплаты</h3>
                  <Badge
                    tone={
                      Math.abs(sumNumbers(selectedProject.schedule.map((cell) => cell.sharePct)) - 100) < 0.01
                        ? 'success'
                        : 'danger'
                    }
                  >
                    {sumNumbers(selectedProject.schedule.map((cell) => cell.sharePct))} %
                  </Badge>
                </div>
                {errorFor(`${basePath}.schedule`) ? (
                  <p className="field-error">{errorFor(`${basePath}.schedule`)}</p>
                ) : null}
                <div className="schedule-list">
                  {selectedProject.schedule.map((cell, index) => (
                    <div className="schedule-row" key={`${cell.date}-${index}`}>
                      <DateField
                        label="Дата оплаты"
                        value={cell.date}
                        onValueChange={(value) => updateScheduleCell(index, 'date', value)}
                        disabled={isBusy}
                      />
                      <NumberField
                        label="Доля оплаты"
                        value={cell.sharePct}
                        onValueChange={(value) => updateScheduleCell(index, 'sharePct', value)}
                        unit="%"
                        error={errorFor(`${basePath}.schedule.${index}.sharePct`)}
                        disabled={isBusy}
                      />
                      <button
                        type="button"
                        className="icon-btn icon-btn--danger"
                        onClick={() => removeScheduleCell(index)}
                        aria-label="Удалить строку графика оплаты"
                        disabled={isBusy}
                      >
                        <Icon name="trash" size={16} />
                      </button>
                    </div>
                  ))}
                </div>
                <Button variant="secondary" size="sm" onClick={addScheduleCell} disabled={isBusy}>
                  <Icon name="plus" size={16} />
                  Добавить дату оплаты
                </Button>
                <p className="field-hint">Распределите 100 % стоимости по датам платежей</p>
              </section>
              <div className="form-grid form-grid--2">
                <NumberField
                  label={`Потребность в ресурсе (${resource.unit})`}
                  value={selectedProject.hours}
                  onValueChange={(value) => updateProjectProject({ hours: value })}
                  unit={resource.unit}
                  hint={`Доступно ${resourceAvailable} ${resource.unit}. Ресурс — ${resource.name}.`}
                  error={errorFor(`${basePath}.hours`)}
                  disabled={isBusy}
                />
                <div className="form-readonly form-readonly--boxed">
                  <span className="form-readonly-label">Период ресурса</span>
                  <strong>{resource.period}</strong>
                  <span className="field-hint">{resource.territory}</span>
                </div>
              </div>
            </>
          ) : null}

          {tab === 'result' ? (
            <>
              <div className="form-grid form-grid--2">
                <NumberField
                  label="Прирост услуги"
                  value={selectedProject.serviceIncrement}
                  onValueChange={(value) => updateProjectProject({ serviceIncrement: value })}
                  unit={service.unit}
                  hint={`База территории ${service.base}; минимум ${service.minimum}.`}
                  error={errorFor(`${basePath}.service_increment`)}
                  disabled={isBusy}
                />
                <div className="form-readonly form-readonly--boxed">
                  <span className="form-readonly-label">Услуга после запуска одной заявки</span>
                  <strong>{formatCount(singleProjectService, service.unit)}</strong>
                  <span className="field-hint">
                    Общая услуга при всех заявках: {formatCount(serviceTotal, service.unit)}
                  </span>
                </div>
              </div>
              <div className="forecast-list">
                {currentPlan.scenarios.map((scenario) => {
                  const forecast = selectedProject.forecasts[scenario.code];
                  const benefitMissing = !forecast || String(forecast.grossBenefit ?? '').trim() === '';
                  const benefitError = errorFor(`${basePath}.gross_benefit.${scenario.code}`);
                  const costError = errorFor(`${basePath}.cost.${scenario.code}`);
                  return (
                    <section
                      key={scenario.code}
                      id={`forecast-${scenario.code}`}
                      className={`forecast-card ${benefitMissing && currentPlan.selectedScenarios.includes(scenario.code) ? 'forecast-card--warning' : ''}`}
                    >
                      <div className="forecast-card-head">
                        <h3>
                          <span>{scenario.code}</span> · {scenario.label}
                        </h3>
                        {benefitMissing && currentPlan.selectedScenarios.includes(scenario.code) ? (
                          <Badge tone="warning">прогноз не заполнен</Badge>
                        ) : null}
                      </div>
                      <div className="form-grid form-grid--2">
                        <NumberField
                          label="Поступления и экономия"
                          value={forecast?.grossBenefit ?? ''}
                          onValueChange={(value) => updateForecast(scenario.code, 'grossBenefit', value)}
                          unit="млн"
                          hint={
                            benefitMissing
                              ? 'Пустое значение не заменяется нулём. Укажите прогноз или выберите другой сценарий.'
                              : 'Выгода до дисконтирования и вычета цены проекта.'
                          }
                          error={benefitError}
                          disabled={isBusy}
                        />
                        <div className="form-readonly form-readonly--boxed">
                          <span className="form-readonly-label">Затраты по сценарию</span>
                          <strong>{formatMoney(forecast?.cost ?? '')}</strong>
                          <span className="field-hint">Меняются в группе «Стоимость».</span>
                          {costError ? <span className="field-error">{costError}</span> : null}
                        </div>
                        <DateField
                          label="Дата прогноза"
                          value={forecast?.date ?? ''}
                          onValueChange={(value) => updateForecast(scenario.code, 'date', value)}
                          disabled={isBusy}
                        />
                        <TextField
                          label="Источник прогноза"
                          value={forecast?.source ?? ''}
                          onValueChange={(value) => updateForecast(scenario.code, 'source', value)}
                          disabled={isBusy}
                        />
                      </div>
                      <TextAreaField
                        label="Допущения"
                        value={forecast?.assumptions ?? ''}
                        onValueChange={(value) => updateForecast(scenario.code, 'assumptions', value)}
                        rows={2}
                        disabled={isBusy}
                      />
                    </section>
                  );
                })}
              </div>
            </>
          ) : null}
        </Card>
      ) : null}

      <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
    </>
  );
}
