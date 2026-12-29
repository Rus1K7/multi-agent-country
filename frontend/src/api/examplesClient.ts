import {
  ApiError,
  type ApiClient,
  type CreatePlanInput,
  type Fact,
  type FactInput,
  type FactResponse,
  type FieldError,
  type LoadCaseResult,
  type Plan,
  type PlanSummary,
  type Run,
  type RunSummary,
} from '../types';
import { getCase } from '../data/cases';
import { buildBudgetPlan, buildCashPlan } from '../data/planFixtures';
import { calcRun } from '../lib/engine';
import { planDataHash } from '../lib/fingerprint';
import { makeId } from '../lib/ids';
import { validateForRun } from '../lib/validation';
import { parseDecimal, round, sumNumbers, toMoneyString } from '../lib/money';

interface ExamplesStore {
  version: 1;
  plans: Record<string, Plan>;
  runs: Record<string, Run>;
  nextRunId: number;
  nextPlanId: number;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const STORAGE_KEY = 'nordgard.examples.v1';
const INITIAL_RUN_ID = 41;

function emptyStore(): ExamplesStore {
  return {
    version: 1,
    plans: {},
    runs: {},
    nextRunId: INITIAL_RUN_ID,
    nextPlanId: 1,
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

function summarizeRun(run: Run): RunSummary {
  return {
    id: run.id,
    planId: run.planId,
    revision: run.revision,
    scenarioCodes: [...run.scenarioCodes],
    createdAt: run.createdAt,
    status: run.status,
    label: run.label,
    mode: run.mode,
    commonLimit: run.result.commonLimit,
    selected: [...run.result.selected],
    worstEffect: run.result.worstEffect,
    worstScenario: run.result.worstScenario,
    factsCount: run.facts.length,
  };
}

function summarizePlan(plan: Plan): PlanSummary {
  return {
    id: plan.id,
    name: plan.name,
    year: plan.year,
    revision: plan.revision,
    kind: plan.kind,
    updatedAt: plan.updatedAt,
  };
}

function sortRuns(runs: Run[]): Run[] {
  return [...runs].sort((left, right) => {
    const dateCompare = right.createdAt.localeCompare(left.createdAt);
    if (dateCompare !== 0) return dateCompare;
    return Number(right.id) - Number(left.id);
  });
}

function planFromInput(input: CreatePlanInput, id: string): Plan {
  if (input.example === 'cash') {
    const plan = buildCashPlan({ id, name: input.name ?? 'Кассовый пример 2027' });
    plan.year = input.year;
    return plan;
  }
  if (input.example === 'budget') {
    const plan = buildBudgetPlan({
      id,
      name: input.name ?? 'Бюджет 2027 — учебный пример',
    });
    plan.year = input.year;
    return plan;
  }
  const plan = buildBudgetPlan({
    id,
    name: input.name ?? 'Черновик 2027',
    selectedScenarios: ['S1'],
  });
  plan.year = input.year;
  return plan;
}

export class ExamplesClient implements ApiClient {
  mode = 'examples' as const;
  private store: ExamplesStore;
  private storage?: StorageLike;

  constructor(storage?: StorageLike) {
    this.storage = storage;
    this.store = emptyStore();
    this.load();
  }

  private load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<ExamplesStore>;
      if (parsed && parsed.version === 1 && parsed.plans && parsed.runs) {
        this.store = {
          version: 1,
          plans: parsed.plans,
          runs: parsed.runs,
          nextRunId: parsed.nextRunId ?? INITIAL_RUN_ID,
          nextPlanId: parsed.nextPlanId ?? 1,
        };
        // Хеш мог быть сохранён прежней версией приложения.
        for (const run of Object.values(this.store.runs)) {
          run.dataHash = planDataHash(run.snapshot);
        }
      }
    } catch {
      this.store = emptyStore();
    }
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.store));
    } catch {
      // Хранилище может быть недоступно в приватном режиме; приложение
      // продолжает работать в памяти.
    }
  }

  private nextPlanId(prefix: string): string {
    const id = `${prefix}:${this.store.nextPlanId}`;
    this.store.nextPlanId += 1;
    return id;
  }

  private nextRunId(): string {
    const id = String(this.store.nextRunId);
    this.store.nextRunId += 1;
    return id;
  }

  private findPlan(id: string): Plan {
    const plan = this.store.plans[id];
    if (!plan) {
      throw new ApiError({
        message: 'План не найден.',
        status: 404,
        kind: 'http',
        code: 'plan_not_found',
      });
    }
    return plan;
  }

  private findRun(id: string): Run {
    const run = this.store.runs[id];
    if (!run) {
      throw new ApiError({
        message: 'Расчёт не найден.',
        status: 404,
        kind: 'http',
        code: 'run_not_found',
      });
    }
    return run;
  }

  private makeRun(
    plan: Plan,
    revision: number,
    scenarioCodes: string[],
    options?: { label?: string; createdAt?: string },
  ): Run {
    const snapshot = structuredClone(plan);
    snapshot.selectedScenarios = [...scenarioCodes];
    snapshot.revision = revision;
    snapshot.updatedAt = options?.createdAt ?? nowIso();
    const result = calcRun(snapshot, scenarioCodes);
    const run: Run = {
      id: this.nextRunId(),
      planId: plan.id,
      revision,
      scenarioCodes: [...scenarioCodes],
      createdAt: options?.createdAt ?? nowIso(),
      status: result.status,
      snapshot,
      result,
      facts: [],
      dataHash: planDataHash(snapshot),
      label: options?.label,
      mode: 'examples',
    };
    this.store.runs[run.id] = run;
    return run;
  }

  async listPlans(): Promise<PlanSummary[]> {
    return Object.values(this.store.plans)
      .map(summarizePlan)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async getPlan(id: string): Promise<Plan> {
    return structuredClone(this.findPlan(id));
  }

  async createPlan(input: CreatePlanInput): Promise<Plan> {
    const id = this.nextPlanId('draft');
    const plan = planFromInput(input, id);
    plan.revision = 1;
    plan.updatedAt = nowIso();
    this.store.plans[id] = plan;
    this.persist();
    return structuredClone(plan);
  }

  async savePlan(plan: Plan): Promise<{ revision: number }> {
    const stored = this.store.plans[plan.id];
    if (!stored) {
      throw new ApiError({
        message: 'План не найден.',
        status: 404,
        kind: 'http',
        code: 'plan_not_found',
      });
    }
    if (stored.revision !== plan.revision) {
      throw new ApiError({
        message: 'Версия плана устарела. Загрузите актуальные данные и повторите правку.',
        status: 409,
        kind: 'http',
        code: 'revision_conflict',
      });
    }
    const next = structuredClone(plan);
    next.revision = stored.revision + 1;
    next.updatedAt = nowIso();
    this.store.plans[next.id] = next;
    this.persist();
    return { revision: next.revision };
  }

  async listRuns(planId: string): Promise<RunSummary[]> {
    return sortRuns(
      Object.values(this.store.runs).filter((run) => run.planId === planId),
    ).map(summarizeRun);
  }

  async getRun(runId: string): Promise<Run> {
    return structuredClone(this.findRun(runId));
  }

  async runPlan(
    planId: string,
    revision: number,
    scenarioCodes: string[],
  ): Promise<Run> {
    const plan = this.findPlan(planId);
    if (plan.revision !== revision) {
      throw new ApiError({
        message: 'Версия плана устарела. Загрузите актуальные данные и повторите расчёт.',
        status: 409,
        kind: 'http',
        code: 'revision_conflict',
      });
    }
    const errors = validateForRun(plan, scenarioCodes);
    if (errors.length > 0) {
      throw new ApiError({
        message: 'Проверьте заполнение полей.',
        status: 422,
        kind: 'validation',
        errors,
        code: 'invalid_input',
      });
    }
    const run = this.makeRun(plan, revision, scenarioCodes);
    this.persist();
    return structuredClone(run);
  }

  async copyRun(runId: string): Promise<Plan> {
    const source = this.findRun(runId);
    const copy = structuredClone(source.snapshot);
    const id = this.nextPlanId('copy');
    copy.id = id;
    copy.name = `${source.snapshot.name} (копия)`;
    copy.revision = 1;
    copy.updatedAt = nowIso();
    copy.selectedScenarios = [...source.scenarioCodes];
    this.store.plans[id] = copy;
    this.persist();
    return structuredClone(copy);
  }

  async addFact(runId: string, input: FactInput): Promise<FactResponse> {
    const run = this.findRun(runId);
    const errors = validateFactInput(run, input);
    if (errors.length > 0) {
      throw new ApiError({
        message: 'Проверьте поля факта.',
        status: 422,
        kind: 'validation',
        errors,
        code: 'invalid_fact',
      });
    }
    const forecast = calculateForecast(run, input);
    const value = parseDecimal(input.value);
    const fact: Fact = {
      id: makeId('fact'),
      indicator: input.indicator,
      indicatorLabel:
        input.indicator === 'service'
          ? 'Пациенты, получившие услугу'
          : 'Чистый эффект, млн',
      scenario: input.scenario,
      territory: input.territory,
      date: input.date,
      value: toMoneyString(value, 2),
      forecast: toMoneyString(forecast, 2),
      deviation: toMoneyString(round(value - forecast, 2), 2),
      unit: input.indicator === 'service' ? run.snapshot.service.unit : 'млн',
      source: input.source.trim(),
      createdAt: nowIso(),
    };
    run.facts = [...run.facts, fact];
    this.store.runs[run.id] = run;
    this.persist();
    return { run: structuredClone(run), fact: structuredClone(fact) };
  }

  async loadCase(caseId: string): Promise<LoadCaseResult> {
    const definition = getCase(caseId);
    if (!definition) {
      throw new ApiError({
        message: 'Учебный пример не найден.',
        status: 404,
        kind: 'http',
        code: 'case_not_found',
      });
    }
    const planId = `case:${caseId}`;
    const existing = this.store.plans[planId];
    if (existing) {
      delete this.store.plans[planId];
      for (const [runId, run] of Object.entries(this.store.runs)) {
        if (run.planId === planId) delete this.store.runs[runId];
      }
    }

    const plan = structuredClone(definition.snapshot);
    plan.id = planId;
    plan.revision = 1;
    plan.updatedAt = nowIso();
    plan.selectedScenarios = [...definition.scenarioCodes];
    this.store.plans[planId] = plan;

    const baseTime = Date.now();
    definition.seeds.forEach((seed, index) => {
      const seedSnapshot = structuredClone(seed.snapshot);
      seedSnapshot.id = planId;
      seedSnapshot.revision = 1;
      seedSnapshot.selectedScenarios = [...seed.scenarioCodes];
      const createdAt = new Date(baseTime - (definition.seeds.length - index + 1) * 1000).toISOString();
      this.makeRun(seedSnapshot, 1, seed.scenarioCodes, {
        label: seed.label,
        createdAt,
      });
    });

    let latestRun: Run | null = null;
    if (definition.autoRun) {
      const errors = validateForRun(plan, definition.scenarioCodes);
      if (errors.length === 0) {
        latestRun = this.makeRun(plan, plan.revision, definition.scenarioCodes, {
          createdAt: new Date(baseTime).toISOString(),
        });
      }
    }
    this.persist();

    const runs = sortRuns(
      Object.values(this.store.runs).filter((run) => run.planId === planId),
    );
    return {
      plan: structuredClone(plan),
      runs: runs.map((run) => structuredClone(run)),
      latestRun: latestRun ? structuredClone(latestRun) : null,
    };
  }

  async resetLocalData(): Promise<void> {
    this.store = emptyStore();
    this.persist();
  }
}

function validateFactInput(run: Run, input: FactInput): FieldError[] {
  const errors: FieldError[] = [];
  if (input.indicator !== 'service' && input.indicator !== 'effect') {
    errors.push({ path: 'indicator', message: 'Выберите показатель.' });
  }
  if (!run.scenarioCodes.includes(input.scenario)) {
    errors.push({
      path: 'scenario',
      message: 'Сценарий не входит в выбранный набор расчёта.',
    });
  }
  if (!Number.isFinite(parseDecimal(input.value))) {
    errors.push({ path: 'value', message: 'Укажите фактическое значение числом.' });
  }
  if (!input.source.trim()) {
    errors.push({ path: 'source', message: 'Укажите источник факта.' });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    errors.push({ path: 'date', message: 'Укажите дату факта.' });
  }
  if (!input.territory.trim()) {
    errors.push({ path: 'territory', message: 'Укажите территорию.' });
  }
  return errors;
}

function calculateForecast(run: Run, input: FactInput): number {
  if (input.indicator === 'service') {
    const increments = sumNumbers(
      run.result.selected.map((code) => {
        const project = run.snapshot.projects.find((entry) => entry.code === code);
        return project ? project.serviceIncrement : 0;
      }),
    );
    return round(parseDecimal(run.snapshot.service.base) + increments, 2);
  }
  const effect = run.result.effectByScenario[input.scenario];
  if (effect === undefined) {
    throw new ApiError({
      message: 'Нет прогноза чистого эффекта для выбранного сценария.',
      status: 422,
      kind: 'validation',
      errors: [{ path: 'scenario', message: 'Для сценария нет прогноза эффекта.' }],
    });
  }
  return parseDecimal(effect);
}

export function createExamplesClient(storage?: StorageLike): ExamplesClient {
  return new ExamplesClient(storage);
}
