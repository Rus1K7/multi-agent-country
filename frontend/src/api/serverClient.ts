import {
  ApiError,
  type ApiClient,
  type CreatePlanInput,
  type FactInput,
  type FactResponse,
  type FieldError,
  type Plan,
  type PlanSummary,
  type Run,
  type RunResult,
  type RunSummary,
} from '../types';
import { planDataHash } from '../lib/fingerprint';
import { readToken } from './session';

const API_URL_KEY = 'nordgard.apiUrl';
const DEFAULT_API_URL = 'http://localhost:8000';

export function normalizeServerBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return normalizeServerBaseUrl(DEFAULT_API_URL);
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
}

export function getServerBaseUrl(): string {
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(API_URL_KEY);
    if (saved) return normalizeServerBaseUrl(saved);
  }
  const envUrl = import.meta.env.VITE_API_URL as string | undefined;
  return normalizeServerBaseUrl(envUrl || DEFAULT_API_URL);
}

export function setServerBaseUrl(value: string): string {
  const normalized = normalizeServerBaseUrl(value);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(API_URL_KEY, normalized);
  }
  return normalized;
}

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject {
  return value && typeof value === 'object' ? (value as JsonObject) : {};
}

function text(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  return String(value);
}

function numberish(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizePlanSummary(raw: unknown): PlanSummary {
  const source = asObject(raw);
  return {
    id: text(source.id ?? source.plan_id ?? source.planId),
    name: text(source.name, 'Без названия'),
    year: text(source.year, ''),
    revision: numberish(source.revision, 1),
    kind: source.kind === 'cash' ? 'cash' : 'budget',
    updatedAt: text(source.updated_at ?? source.updatedAt, new Date().toISOString()),
  };
}

function normalizePlan(raw: unknown): Plan {
  const source = asObject(raw);
  const nested = source.plan ? asObject(source.plan) : source;
  const rawScenarios = nested.scenarios;
  const scenarioList = Array.isArray(rawScenarios)
    ? rawScenarios
    : rawScenarios && typeof rawScenarios === 'object'
      ? Object.entries(rawScenarios as JsonObject).map(([code, value]) => ({
          ...asObject(value),
          code: text(asObject(value).code ?? code),
        }))
      : [];
  const serviceRaw = asObject(nested.service);
  const resourceRaw = asObject(nested.resource);
  const selectedScenariosRaw = nested.selectedScenarios ?? nested.selected_scenarios;
  const selectedScenarios = Array.isArray(selectedScenariosRaw)
    ? selectedScenariosRaw.map((entry) => text(entry))
    : scenarioList.length > 0
      ? scenarioList.map((entry) => text(asObject(entry).code ?? asObject(entry).scenario))
      : [];
  const projectsRaw = Array.isArray(nested.projects) ? nested.projects : [];
  const obligationsRaw = Array.isArray(nested.obligations) ? nested.obligations : [];

  return {
    id: text(nested.id ?? nested.plan_id ?? source.id),
    year: text(nested.year ?? source.year),
    name: text(nested.name ?? source.name, 'План'),
    revision: numberish(nested.revision ?? source.revision, 1),
    updatedAt: text(
      nested.updated_at ?? nested.updatedAt ?? source.updated_at,
      new Date().toISOString(),
    ),
    kind: nested.kind === 'cash' ? 'cash' : 'budget',
    discountRate: text(nested.discountRate ?? nested.discount_rate, '0'),
    selectedScenarios,
    scenarios: scenarioList.map((entry) => {
      const item = asObject(entry);
      return {
        code: text(item.code ?? item.scenario),
        label: text(item.label ?? item.name, text(item.code ?? item.scenario)),
        description: text(item.description),
        ratePct: text(item.ratePct ?? item.rate_pct),
        previousRatePct: text(item.previousRatePct ?? item.previous_rate_pct ?? item.rate_pct),
        marginPp: text(item.marginPp ?? item.margin_pp),
        reviewDate: text(item.reviewDate ?? item.review_date),
        incomes: Array.isArray(item.incomes)
          ? item.incomes.map((income) => {
              const line = asObject(income);
              return {
                id: text(line.id ?? line.code ?? line.name),
                name: text(line.name, 'Доход'),
                kind: line.kind === 'profit_tax' ? 'profit_tax' : 'fixed',
                amount: text(line.amount),
                base: text(line.base),
                ratePct: text(line.ratePct ?? line.rate_pct),
                collectionPct: text(line.collectionPct ?? line.collection_pct),
                note: text(line.note),
              };
            })
          : [],
        fundTransfer: text(item.fundTransfer ?? item.fund_transfer),
        carryover: text(item.carryover),
        newLoans: text(item.newLoans ?? item.new_loans),
        fundContribution: text(item.fundContribution ?? item.fund_contribution),
        withholding: text(item.withholding),
        reserve: text(item.reserve),
        extraAid: text(item.extraAid ?? item.extra_aid),
        debt: text(item.debt),
      };
    }),
    service: {
      name: text(serviceRaw.name ?? nested.service_name, 'Услуга'),
      unit: text(serviceRaw.unit ?? nested.unit, 'единиц'),
      territory: text(serviceRaw.territory ?? nested.territory, 'Территория'),
      date: text(serviceRaw.date ?? nested.service_date, ''),
      base: text(serviceRaw.base ?? nested.base),
      minimum: text(serviceRaw.minimum ?? nested.minimum),
      target: text(serviceRaw.target ?? nested.target),
      weight: text(serviceRaw.weight ?? nested.weight, '1'),
    },
    resource: {
      name: text(resourceRaw.name, 'Ресурс'),
      unit: text(resourceRaw.unit, 'ч'),
      territory: text(resourceRaw.territory ?? nested.territory, 'Территория'),
      period: text(resourceRaw.period ?? nested.year),
      total: text(resourceRaw.total ?? nested.hours ?? nested.available_hours),
      committed: text(resourceRaw.committed ?? nested.committed_hours, '0'),
      emergencyUsed: text(resourceRaw.emergencyUsed ?? resourceRaw.emergency_used ?? nested.emergency_used, '0'),
      emergencyReserved: text(
        resourceRaw.emergencyReserved ?? resourceRaw.emergency_reserved ?? nested.emergency_reserved,
        '0',
      ),
    },
    projects: projectsRaw.map((project) => {
      const item = asObject(project);
      const forecastsRaw = item.forecasts ?? item.forecast;
      const forecasts: Plan['projects'][number]['forecasts'] = {};
      if (forecastsRaw && typeof forecastsRaw === 'object') {
        for (const [scenarioCode, forecastValue] of Object.entries(forecastsRaw as JsonObject)) {
          const forecast = asObject(forecastValue);
          forecasts[scenarioCode] = {
            date: text(forecast.date),
            grossBenefit: text(forecast.grossBenefit ?? forecast.gross_benefit),
            cost: text(forecast.cost),
            source: text(forecast.source),
            assumptions: text(forecast.assumptions),
          };
        }
      }
      return {
        id: text(item.id ?? item.code),
        code: text(item.code),
        name: text(item.name),
        agency: text(item.agency),
        program: text(item.program),
        territory: text(item.territory),
        executor: text(item.executor),
        budgetArticle: text(item.budgetArticle ?? item.budget_article),
        fundingSource: text(item.fundingSource ?? item.funding_source),
        schedule: Array.isArray(item.schedule)
          ? item.schedule.map((cell) => {
              const entry = asObject(cell);
              return {
                date: text(entry.date),
                sharePct: text(entry.sharePct ?? entry.share_pct ?? entry.share),
              };
            })
          : [],
        hours: text(item.hours),
        serviceIncrement: text(item.serviceIncrement ?? item.service_increment),
        forecasts,
      };
    }),
    obligations: obligationsRaw.map((obligation) => {
      const item = asObject(obligation);
      const requested: Record<string, string> = {};
      if (item.requested && typeof item.requested === 'object') {
        for (const [date, amount] of Object.entries(item.requested as JsonObject)) {
          requested[date] = text(amount);
        }
      }
      const allowedRaw = item.allowedDates ?? item.allowed_dates;
      return {
        id: text(item.id ?? item.code ?? item.name),
        recipient: text(item.recipient ?? item.name),
        agency: text(item.agency),
        territory: text(item.territory),
        basis: text(item.basis),
        volume: text(item.volume, '1'),
        tariff: text(item.tariff, '0'),
        fixed: text(item.fixed, '0'),
        category: item.category === 'debt' ? 'debt' : 'current',
        paymentKind:
          item.paymentKind === 'flexible' || item.payment_kind === 'flexible'
            ? 'flexible'
            : item.paymentKind === 'interest' || item.payment_kind === 'interest'
              ? 'interest'
              : 'fixed',
        schedule: Array.isArray(item.schedule)
          ? item.schedule.map((cell) => {
              const entry = asObject(cell);
              return { date: text(entry.date), amount: text(entry.amount) };
            })
          : [],
        allowedDates: Array.isArray(allowedRaw)
          ? allowedRaw.map((entry) => text(entry))
          : [],
        requested,
        note: text(item.note),
      };
    }),
    cash: nested.cash
      ? {
          dates: Array.isArray(asObject(nested.cash).dates)
            ? (asObject(nested.cash).dates as unknown[]).map((entry) => text(entry))
            : [],
          cumulativeAvailable: Array.isArray(
            asObject(nested.cash).cumulativeAvailable ?? asObject(nested.cash).cumulative_cash,
          )
            ? ((asObject(nested.cash).cumulativeAvailable ??
                asObject(nested.cash).cumulative_cash) as unknown[]).map((entry) =>
                text(entry),
              )
            : [],
        }
      : nested.dates
        ? {
            dates: Array.isArray(nested.dates) ? nested.dates.map((entry) => text(entry)) : [],
            cumulativeAvailable: Array.isArray(nested.cumulative_cash)
              ? nested.cumulative_cash.map((entry) => text(entry))
              : [],
          }
        : undefined,
  };
}

function normalizeResult(raw: unknown): RunResult {
  const source = asObject(raw);
  return {
    status: text(source.status, 'ok') as RunResult['status'],
    scenarioCodes: Array.isArray(source.scenarioCodes ?? source.scenario_codes)
      ? ((source.scenarioCodes ?? source.scenario_codes) as unknown[]).map((entry) =>
          text(entry),
        )
      : [],
    limits: asObject(source.limits) as Record<string, string>,
    commonLimit: source.commonLimit !== undefined
      ? text(source.commonLimit)
      : source.common_limit !== undefined
        ? text(source.common_limit)
        : null,
    alpha: asObject(source.alpha) as RunResult['alpha'],
    selected: Array.isArray(source.selected) ? source.selected.map((entry) => text(entry)) : [],
    effectByScenario: asObject(source.effectByScenario ?? source.effect_by_scenario) as Record<string, string>,
    worstEffect: source.worstEffect !== undefined
      ? text(source.worstEffect)
      : source.worst_effect !== undefined
        ? text(source.worst_effect)
        : null,
    worstScenario: source.worstScenario !== undefined
      ? text(source.worstScenario)
      : source.worst_scenario !== undefined
        ? text(source.worst_scenario)
        : null,
    balances: asObject(source.balances) as Record<string, string>,
    variants: Array.isArray(source.variants) ? (source.variants as RunResult['variants']) : [],
    distribution: Array.isArray(source.distribution)
      ? (source.distribution as RunResult['distribution'])
      : [],
    cash: source.cash as RunResult['cash'],
    gap: source.gap as RunResult['gap'],
    message: text(source.message) || undefined,
    emptyFeasible: (source.emptyFeasible ?? source.empty_feasible) as RunResult['emptyFeasible'],
  };
}

function normalizeRun(raw: unknown, fallback?: { plan?: Plan; planId?: string; revision?: number; scenarioCodes?: string[] }): Run {
  const source = asObject(raw);
  const resultSource = source.result ?? source.response ?? source;
  const result = normalizeResult(resultSource);
  const snapshotRaw = source.snapshot ?? source.inputs ?? source.plan;
  const snapshot = snapshotRaw ? normalizePlan(snapshotRaw) : fallback?.plan;
  const planId = text(
    source.plan_id ?? source.planId ?? snapshot?.id ?? fallback?.planId,
  );
  const scenarioRaw = source.scenario_codes ?? source.scenarioCodes ?? fallback?.scenarioCodes ?? [];
  const scenarioCodes = result.scenarioCodes.length > 0
    ? result.scenarioCodes
    : (Array.isArray(scenarioRaw) ? scenarioRaw : []).map((entry) => text(entry));
  const id = text(source.run_id ?? source.runId ?? source.id);
  const run: Run = {
    id,
    planId,
    revision: numberish(source.revision, fallback?.revision ?? 1),
    scenarioCodes,
    createdAt: text(source.created_at ?? source.createdAt, new Date().toISOString()),
    status: result.status,
    snapshot: snapshot ?? normalizePlan({}),
    result,
    facts: Array.isArray(source.facts) ? (source.facts as Run['facts']) : [],
    dataHash: snapshot ? planDataHash(snapshot) : '',
    label: text(source.label) || undefined,
    mode: 'server',
  };
  return run;
}

function normalizeFactErrors(body: unknown): FieldError[] {
  const source = asObject(body);
  if (Array.isArray(source.errors)) {
    return source.errors.map((entry) => {
      const item = asObject(entry);
      return {
        path: text(item.path),
        message: text(item.message),
      };
    });
  }
  if (Array.isArray(source.detail)) {
    return source.detail.map((entry) => {
      const item = asObject(entry);
      const loc = Array.isArray(item.loc) ? item.loc : [];
      const path = loc
        .filter((part) => part !== 'body' && part !== 'query')
        .map((part) => text(part))
        .join('.');
      return {
        path,
        message: text(item.msg ?? item.message),
      };
    });
  }
  return [];
}

async function responseBody(response: Response): Promise<unknown> {
  const raw = await response.text();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return { message: raw };
  }
}

export class ServerClient implements ApiClient {
  mode = 'server' as const;

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${getServerBaseUrl()}${path}`;
    const token = readToken();
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init?.headers ?? {}),
        },
      });
    } catch {
      throw new ApiError({
        message:
          'Не удалось связаться с сервером. Проверьте адрес API и повторите попытку. Введённые данные сохранены в форме.',
        kind: 'network',
        code: 'network_error',
      });
    }
    const body = await responseBody(response);
    if (!response.ok) {
      const source = asObject(body);
      const detail =
        typeof source.detail === 'string'
          ? source.detail
          : typeof source.message === 'string'
            ? source.message
            : response.status === 404
              ? 'Запись не найдена.'
              : response.status === 409
                ? 'Версия устарела. Загрузите актуальные данные и повторите действие.'
                : 'Сервер не смог обработать запрос.';
      throw new ApiError({
        message: response.status === 401 ? 'Чтобы работать с сервером, войдите как сотрудник Минфина.' : detail,
        status: response.status,
        kind: response.status === 422 ? 'validation' : 'http',
        errors: normalizeFactErrors(body),
        code: typeof source.code === 'string' ? source.code : undefined,
      });
    }
    return body as T;
  }

  async listPlans(): Promise<PlanSummary[]> {
    const body = await this.request<unknown>('/plans');
    const source = asObject(body);
    const items = Array.isArray(body)
      ? body
      : Array.isArray(source.items)
        ? source.items
        : Array.isArray(source.plans)
          ? source.plans
          : [];
    return items.map(normalizePlanSummary);
  }

  async getPlan(id: string): Promise<Plan> {
    return normalizePlan(await this.request<unknown>(`/plans/${encodeURIComponent(id)}`));
  }

  async createPlan(input: CreatePlanInput): Promise<Plan> {
    const payload: Record<string, unknown> = { year: input.year };
    if (input.name) payload.name = input.name;
    if (input.example) payload.example = input.example;
    const body = await this.request<unknown>('/plans', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const source = asObject(body);
    if (source.id !== undefined && (source.scenarios || source.plan)) {
      return normalizePlan(body);
    }
    const id = text(source.id ?? source.plan_id ?? source.planId);
    if (!id) {
      throw new ApiError({
        message: 'Сервер не вернул идентификатор плана.',
        kind: 'http',
        status: 500,
      });
    }
    return this.getPlan(id);
  }

  async savePlan(plan: Plan): Promise<{ revision: number }> {
    const { id: _id, ...payload } = plan;
    const body = await this.request<unknown>(`/plans/${encodeURIComponent(plan.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ ...payload, revision: plan.revision }),
    });
    const source = asObject(body);
    return {
      revision: numberish(source.revision ?? plan.revision, plan.revision + 1),
    };
  }

  async listRuns(planId: string): Promise<RunSummary[]> {
    const body = await this.request<unknown>(`/plans/${encodeURIComponent(planId)}/runs`);
    const source = asObject(body);
    const items = Array.isArray(body)
      ? body
      : Array.isArray(source.items)
        ? source.items
        : Array.isArray(source.runs)
          ? source.runs
          : [];
    return items.map((entry) => {
      const item = asObject(entry);
      return {
        id: text(item.run_id ?? item.runId ?? item.id),
        planId: text(item.plan_id ?? item.planId ?? planId),
        revision: numberish(item.revision, 1),
        scenarioCodes: Array.isArray(item.scenario_codes ?? item.scenarioCodes)
          ? ((item.scenario_codes ?? item.scenarioCodes) as unknown[]).map((value) =>
              text(value),
            )
          : [],
        createdAt: text(item.created_at ?? item.createdAt, new Date().toISOString()),
        status: text(item.status, 'ok') as RunSummary['status'],
        label: text(item.label) || undefined,
        mode: 'server',
        commonLimit:
          item.common_limit !== undefined
            ? text(item.common_limit)
            : item.commonLimit !== undefined
              ? text(item.commonLimit)
              : null,
        selected: Array.isArray(item.selected) ? item.selected.map((value) => text(value)) : [],
        worstEffect:
          item.worst_effect !== undefined
            ? text(item.worst_effect)
            : item.worstEffect !== undefined
              ? text(item.worstEffect)
              : null,
        worstScenario:
          item.worst_scenario !== undefined
            ? text(item.worst_scenario)
            : item.worstScenario !== undefined
              ? text(item.worstScenario)
              : null,
        factsCount: numberish(item.facts_count ?? item.factsCount, 0),
      };
    });
  }

  async getRun(runId: string): Promise<Run> {
    return normalizeRun(await this.request<unknown>(`/runs/${encodeURIComponent(runId)}`));
  }

  async runPlan(
    planId: string,
    revision: number,
    scenarioCodes: string[],
  ): Promise<Run> {
    const body = await this.request<unknown>(
      `/plans/${encodeURIComponent(planId)}/runs`,
      {
        method: 'POST',
        body: JSON.stringify({ revision, scenario_codes: scenarioCodes }),
      },
    );
    const source = asObject(body);
    const runId = text(source.run_id ?? source.runId ?? source.id);
    if (!runId) {
      throw new ApiError({
        message: 'Сервер не вернул идентификатор расчёта.',
        status: 500,
        kind: 'http',
      });
    }
    try {
      return await this.getRun(runId);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        const plan = await this.getPlan(planId);
        return normalizeRun(body, { plan, planId, revision, scenarioCodes });
      }
      throw error;
    }
  }

  async copyRun(runId: string): Promise<Plan> {
    const body = await this.request<unknown>(
      `/runs/${encodeURIComponent(runId)}/copy`,
      { method: 'POST', body: JSON.stringify({}) },
    );
    const source = asObject(body);
    if (source.scenarios || source.plan) return normalizePlan(body);
    const id = text(source.id ?? source.plan_id ?? source.planId);
    if (!id) {
      throw new ApiError({
        message: 'Сервер не вернул идентификатор копии плана.',
        status: 500,
        kind: 'http',
      });
    }
    return this.getPlan(id);
  }

  async addFact(runId: string, input: FactInput): Promise<FactResponse> {
    const body = await this.request<unknown>(
      `/runs/${encodeURIComponent(runId)}/facts`,
      {
        method: 'POST',
        body: JSON.stringify({
          indicator: input.indicator,
          scenario: input.scenario,
          territory: input.territory,
          date: input.date,
          value: input.value,
          source: input.source,
        }),
      },
    );
    const source = asObject(body);
    const run = await this.getRun(runId);
    const responseFact = asObject(source.fact);
    const fact =
      run.facts[run.facts.length - 1] ??
      ({
        id: text(responseFact.id ?? 'fact'),
        indicator: input.indicator,
        indicatorLabel: text(responseFact.indicator_label ?? responseFact.indicatorLabel),
        scenario: input.scenario,
        territory: input.territory,
        date: input.date,
        value: text(responseFact.value ?? input.value),
        forecast: text(responseFact.forecast ?? source.forecast),
        deviation: text(responseFact.deviation ?? source.deviation),
        unit: text(responseFact.unit),
        source: input.source,
      } as FactResponse['fact']);
    return { run, fact };
  }
}

export function createServerClient(): ServerClient {
  return new ServerClient();
}
