import { ApiError } from '../types';
import { getServerBaseUrl } from './serverClient';
import { readToken } from './session';

export interface SessionUser {
  name: string;
  login: string;
  role: string;
  agency: string;
  agency_name: string;
  actions: string[];
}

export interface ProcessSummary {
  process_id: string;
  status: string;
  revision: number;
  updated_at: string;
  plan_id?: number;
  plan_name?: string;
}

export interface Conclusion {
  value: string | number | boolean;
  rule: string;
}

export interface Task {
  request_id: string;
  type:
    | 'capacity.request'
    | 'guarantee.request'
    | 'source.request'
    | 'overlap.request'
    | 'supply.request'
    | 'cofinancing.request';
  sender: string;
  escalated: boolean;
  project_code: string;
  territory: string;
  /** Запрос гарантии */
  unit?: string;
  minimum?: number;
  deadline?: string;
  /** Запрос по источнику */
  source_code?: string;
  purpose?: string;
  /** Проверка общей группы */
  other_project?: string;
  group_code?: string;
  period?: string;
  seats?: number;
  /** Срок поставки */
  resource_code?: string;
  needed_by?: string;
  /** Часть региона в субсидии, млн */
  full_cost?: string;
  share_pct?: number;
  required_regional?: string;
}

export interface SubsidyTerms {
  full_cost: string;
  share_pct: number;
  region: string;
  source_code: string;
}

export interface SubsidyResult {
  code: string;
  decision: 'allowed' | 'denied' | 'unknown';
  region: string;
  full_cost: string;
  share_pct: number;
  regional: string | null;
  /** Сколько не хватило региону при отказе */
  shortage: string | null;
  federal: string;
}

export interface Need {
  kind: string;
  subject: string;
}

export interface RunSummary {
  run_id: number;
  number: number;
  status: string;
  result: string;
  preliminary: boolean;
  chosen: string[];
  effect: string | null;
  next_action: string;
  pending: string[];
  reserve?: string;
  hours?: number | string;
  /** optimal — доказано, bounded — поиск остановлен раньше доказательства. */
  certainty?: 'optimal' | 'bounded' | null;
  /** Больше этого эффекта получить нельзя */
  bound?: string | null;
  volumes?: Volumes | null;
  june?: string;
  worst_scenario?: string;
  waiting_for: Need[];
  subsidies?: SubsidyResult[];
  /** Не хватило денег или часов ещё до отбора проектов. */
  gap?: {
    rule: string;
    amount: string;
    date: string | null;
    source?: string | null;
    codes?: string[];
  } | null;
  evidence: Array<Need & { decision: string; decided_by: string; paths: string[][]; chain: string[] }>;
}

/** Проверка финконтроля. note пуста, если всё сошлось. */
export interface ControlCheck {
  code: string;
  title: string;
  ok: boolean;
  note: string;
}

export interface ApprovalDecision {
  run_id: number;
  step: string;
  verdict: 'approved' | 'returned';
  reason: string | null;
  author: string;
  at: string;
  /** Относится ли решение к последнему расчёту */
  current: boolean;
  checks?: ControlCheck[];
}

export interface Approval {
  chambers?: {chamber:string;verdict:string;reason:string|null}[];
  run_id: number;
  /** Можно ли сейчас получить протокол этого расчёта */
  protocol: boolean;
  next: { step: string; agency: string } | null;
  actions: Array<'approved' | 'returned'>;
  decisions: ApprovalDecision[];
}

export interface AllocationPart {
  code: string;
  title: string;
  amounts: Record<string, string>;
  share_pct: Record<string, string | null>;
}

/** Роспись: одна и та же сумма в пяти разрезах. */
export interface Allocation {
  scenarios: string[];
  cap: Record<string, string>;
  totals: Record<string, string>;
  difference: Record<string, string>;
  cuts: Record<'article' | 'owner' | 'territory' | 'program' | 'period', AllocationPart[]>;
}

/** Показатель подписанного плана в натуральных единицах. */
export interface Indicator {
  goal: string;
  code: string;
  title: string;
  owner: string;
  unit: string;
  forecast: string;
  guaranteed: string;
  minimum: string;
  target: string;
  editable: boolean;
  facts: Array<{ id: number; period: string; value: number; evidence: string; effective: boolean; author: string; created_at: string }>;
}

export interface Deviation {
  id: number;
  agency: string;
  goal: string;
  status: 'open' | 'overdue' | 'answered' | 'corrected' | 'replanned';
  level: 'below_guarantee' | 'below_forecast';
  explanation: string;
  rule_code: string;
  due_on: string;
  mine: boolean;
  reason: string | null;
  measure: string | null;
  responsible: string | null;
  measure_due: string | null;
}

export interface PaymentEntry {
  id: number;
  kind: 'payment' | 'flow';
  code: string;
  title: string;
  due: string;
  amount: string;
  paid_on: string;
  evidence: string;
  effective: boolean;
  author: string;
}

export interface Execution {
  signed: boolean;
  run_id: number;
  active: boolean;
  periods: string[];
  indicators: Indicator[];
  deviations: Deviation[];
  payments?: {
    editable: boolean;
    rows: Array<{ code: string; title: string; planned: Record<string, string>; paid: Record<string, string> }>;
    flows: Array<{ code: string; title: string }>;
    entries: PaymentEntry[];
  };
  accuracy?: Array<{ goal: string; title: string; unit: string; count: number; mean: string; absolute: string }>;
}

export interface Increment {
  project: string;
  article: string;
  expected: string;
  included: string | null;
}

/** Требование о помощи. number 0 — прежние требования внутри резерва. */
export interface AidClaim {
  id: number | null;
  number: number;
  source: string;
  event: string;
  due: string | null;
  evidence: string | null;
  basis: string | null;
  amount: string;
  /** Сколько из требования принял источник */
  accepted: string;
  authority: string | null;
  paid: string;
  /** Больше этой суммы сейчас заплатить нельзя, даже если деньги на счёте есть */
  payable: string;
  uncovered: string;
  state: 'waiting' | 'ready' | 'blocked' | 'paid' | 'closed';
}

export interface Aid {
  signed: boolean;
  run_id: number;
  can: 'claim' | 'authorize' | 'pay' | null;
  sources: Array<{ code: string; title: string; limit: string; accepted: string; paid: string; free: string }>;
  claims: AidClaim[];
  payments: Array<{ id: number; number: number; event: string; amount: string; cash: string; paid_on: string; evidence: string; effective: boolean }>;
}

export interface AidCheck {
  left: string;
  free: string;
  authority: string;
  payable: string;
  uncovered: string;
  reason: string;
}

export interface NextYear {
  budget_year: number;
  source_plan_id: number;
  source_run_id: number;
  source_revision: number;
  preview_id: string;
  based_on: number;
  income: { base: string; total: string; rows: Array<Increment & { added: string }> };
  obligations: Array<{ code: string; title: string; amount: string; owner: string }>;
  not_requested_again: string[];
  /** Принятые и не оплаченные требования о помощи */
  claims: string;
  balance: { missing: string[]; paid: string; tied: string; closing: string | null; opening: string | null };
}

export interface CarryoverDraft extends Pick<NextYear,
  'budget_year' | 'source_plan_id' | 'source_run_id' | 'source_revision' | 'preview_id' | 'balance'> {
  status: 'draft';
  version: number;
  created_at: string;
  inputs: {
    year: number;
    income: NextYear['income'];
    opening_balance: string | null;
    reserve: { old_claims: string };
    excluded_projects: string[];
    obligations: Record<string, Omit<NextYear['obligations'][number], 'code'>>;
  };
}

export interface SignedAllocation {
  id: number;
  revision: number;
  run_id: number;
  active: boolean;
  signed_by: string;
  signed_at: string;
  opened_by: string | null;
  opened_at: string | null;
  replaced_at: string | null;
  /** Почему план корректировали после прежней подписи */
  reasons: string[];
  content: { selected: string[]; volumes: Volumes | null; effect: string; cost: string };
}

export interface ProcessView {
  process_id: string;
  plan_id: number;
  revision: number;
  status: string;
  reason: string | null;
  agency: string;
  busy: boolean;
  started_at: string;
  knowledge_version: number;
  conclusions: Record<string, Record<string, Conclusion>>;
  tasks: Task[];
  /** Вопросы, на которые ведомство уже ответило: ответ можно исправить. */
  answered?: Task[];
  runs?: RunSummary[];
  /** Текущая версия плана. Больше revision, если план уже исправлен. */
  plan_revision?: number;
  approval?: Approval;
  allocation?: Allocation | null;
}

export interface JournalEntry {
  cursor: string;
  at: string;
  kind: string;
  event_id?: string;
  sender?: string;
  recipient?: string;
  type?: string;
  payload?: Record<string, string | number>;
  agency?: string;
  rule?: string;
  version?: number;
  explanation?: string;
  run_id?: number;
  chosen?: string[];
  effect?: string | null;
  preliminary?: boolean;
  code?: string;
  attempt?: number;
  step?: string;
  number?: number;
  verdict?: string;
  to?: string;
  reason?: string;
}

export interface JournalPage {
  items: JournalEntry[];
  next: string | null;
  status: string;
  busy: boolean;
}

export interface Violation {
  code: string;
  unit: string;
  required?: string;
  available?: string;
  gap?: string;
  project?: string;
  projects?: string[];
  predecessor?: string;
  available_from?: string;
  date?: string;
}

/** Выбранная часть делимых проектов. */
export type Volumes = Record<string, { volume: string; share_pct: string }>;

export interface PortfolioVariant {
  projects: string[];
  feasible: boolean;
  cost: string;
  required_hours: number | string;
  volumes?: Volumes;
  worst_effect: string;
  worst_scenario: string;
  violations: Violation[];
}

export interface RunDetails extends RunSummary {
  details: {
    allocation?: (Allocation & { rows: Array<{code: string; title: string; territory: string; amounts: Record<string, string>}> }) | null;
    status: string;
    effects?: Record<string, string>;
    common_limit: string;
    available_hours: number;
    selected: string[];
    variants?: PortfolioVariant[];
    service?: Record<string, { forecast: string; guaranteed: string }>;
    /** Доля цели и закрытая часть разрыва, %. */
    progress?: Record<string, { target_pct: string | null; closed_pct: string | null }>;
    /** График по реестру обязательств. Его нет, если отбор остановлен. */
    payments?: { lines: PaymentLine[]; moved: string } | null;
  };
  snapshot: {
    provenance?: { profile: string; scenarios: string[]; algorithm: string; data: string | null };
    scenarios?: Record<string, {limit:string}>;
    budget?: Record<string, BudgetRow> | null;
    fund?: FundResult | null;
    reserve?: ReserveResult | null;
    calendar?: CashRow[];
    /** Свободная касса при каждом сочетании разрешённых графиков. */
    schedules?: Array<{ left: Record<string, string> }>;
    debt?: DebtResult | null;
    projects?: Record<string, { growth?: string; expected?: Record<string, string> }>;
    goals: Record<string, { unit: string; base: string; minimum: string; target: string }>;
  };
}

export interface ProtocolSection {
  code: string;
  title: string;
  note: string | null;
  columns: string[];
  rows: Array<Array<string | null>>;
}

/** Обезличенный протокол решения. Состав разделов зависит от прав. */
export interface Protocol {
  title: string;
  note: string;
  run_id: number;
  process_id: string;
  file_name: string;
  sections: ProtocolSection[];
}

/** Значения двух версий. delta есть только у чисел. */
export interface Pair {
  base: string | null;
  other: string | null;
  delta: string | null;
}

export interface PlanVersion {
  revision: number;
  reason: string | null;
  created_at: string;
  author: string | null;
  agency: string | null;
  status: string | null;
  run_id: number | null;
  process_id: string | null;
  run: Pick<RunSummary, 'chosen' | 'volumes' | 'effect' | 'worst_scenario' | 'gap' | 'preliminary' | 'waiting_for'> | null;
}

/** Правка между версиями. О сведениях ведомства известно только то, что они обновлены. */
export interface VersionChange {
  revision: number;
  agency: string;
  kind: 'edit' | 'import' | 'facts';
  object?: string;
  field?: string;
  value?: unknown;
  import_id?: number;
}

export interface Condition extends Pair {
  code: string;
  subject: string | null;
  goal: string | null;
  scenario: string | null;
}

export interface GoalChange {
  goal: string;
  title: string;
  owner: string;
  unit: string;
  minimum: Pair;
  target: Pair;
  forecast: Pair;
  guaranteed: Pair;
  target_pct: Pair;
  closed_pct: Pair;
}

export type SetPlace = { chosen: boolean; feasible: boolean; effect: string; scenario: string; violations: Violation[]; volumes?: Volumes | null } | null;

export interface Comparison {
  signed: number | null;
  versions: PlanVersion[];
  base: number | null;
  other: number | null;
  changes?: VersionChange[];
  conditions?: Condition[];
  goals?: GoalChange[];
  sets?: Array<{ projects: string[]; base: SetPlace; other: SetPlace }>;
  scenarios?: Array<{ code: string; limit: Pair; effect: Pair; left: Pair }>;
  /** ok = null, если в одной из версий ещё не было баланса. */
  balance?: Array<{ scenario: string; ok: boolean | null; rows: Array<Pair & { code: string; effect: string }> }>;
}

/** Порог в одну сторону. changes = null: до значения checked выбор прежний; checked = null: порог не доказан. */
export interface Threshold {
  checked: string | null;
  changes: string | null;
  holds?: string;
  delta?: string;
  chosen?: string[];
  volumes?: Volumes | null;
  effect?: string | null;
  tied?: string[][] | null;
}

export interface SensitivityRow {
  code: string;
  subject: string | null;
  title?: string;
  unit: string;
  value: string;
  step: string;
  down: Threshold;
  up: Threshold;
}

export interface Sensitivity {
  run_id: number;
  revision: number;
  chosen: string[];
  volumes?: Volumes | null;
  effect: string;
  runner_up: { projects: string[]; effect: string; gap: string } | null;
  rows: SensitivityRow[];
}

/** Решение о сумме резерва. from — с какой даты держать деньги, есть только у помощи сверх резерва. */
export interface ReserveDecision {
  amount: string;
  basis: string;
  from?: string;
}

export type FactValue = string | number | boolean | string[] | null;
export type FactKind = 'count' | 'flag' | 'list' | 'money' | 'rate' | 'series' | 'scenarios' | 'day';
/** Касса источника к сроку, нарастающим итогом с начала года, млн. */
export interface CashRow {
  date: string;
  source?: 'CONTRACTS' | 'GENERAL';
  total: string;
  left: string;
  codes?: string[];
  /** Только у целевых денег */
  need?: string;
  /** Только у общей кассы: сценарий, в котором денег меньше всего */
  scenario?: string;
  tied?: string;
  obligations?: string;
  reserve?: string;
  extra?: string;
  subsidies?: string;
  manual?: string;
}

export interface PaymentLine {
  code: string;
  title: string;
  source: string;
  total: string;
  moved: string;
  amounts: Record<string, string>;
  wish: Record<string, string>;
}

export type ScheduleKind = 'shares' | 'amounts' | 'flexible' | 'options';

export interface Obligation {
  title: string;
  agency: string;
  basis: string;
  source: string;
  territory?: string;
  quantity: string;
  tariff: string;
  fixed: string;
  schedule: {
    kind: ScheduleKind;
    values: Record<string, string>;
    min?: Record<string, string>;
    max?: Record<string, string>;
    /** Другие разрешённые графики той же суммы */
    options?: Array<Record<string, string>>;
  };
}

export type ChangeValue = FactValue | SubsidyTerms | ReserveDecision | Obligation | ProjectVolume;

export interface BudgetPolicy {
  fund: { share_pct: string; ceiling: string; approved: string };
  reserve: { coverage_pct: string; approved: ReserveDecision | null; extra: ReserveDecision | null };
}

/** Условия займа с плавающей ставкой и пределы долга, млн. */
export interface LoanTerms {
  fixings: string[];
  balance_limit: string;
  borrowing_limit: string;
  service_pct: string;
}

/** Договор, по которому государству передаётся удорожание кредита подрядчика. */
export interface CreditTerms {
  base: string;
  agreed_pct: string;
  index_pct: string;
  pass_pct: string;
  from: string;
}

export interface DebtResult {
  coupons: Record<string, Array<{ from: string; rate_pct: string; amount: string }>>;
  checks: Array<{ code: string; scenario: string | null; need: string; limit: string }>;
}

export interface ProjectVolume {
  min_pct: string;
  step_pct: string;
}

export interface ProjectInput {
  name: string;
  agency: string;
  hours: number;
  nominal_cost: Record<string, string | null>;
  volume?: ProjectVolume | null;
}

/** Строка баланса по сценарию: из чего сложился лимит проектов, млн. */
export type BudgetRow = Record<
  | 'income' | 'fund' | 'opening' | 'borrowing' | 'contribution' | 'cap' | 'obligations'
  | 'idle' | 'reserve' | 'extra' | 'subsidies' | 'manual' | 'limit',
  string
>;

export interface FundResult {
  decision: 'allowed' | 'denied' | 'unknown';
  capital_gap: string | null;
  future: Record<string, string>;
  total: Record<string, string>;
}

export interface ReserveResult {
  basis: 'plan' | 'history' | 'approved' | 'needs_approval';
  amount: string | null;
  old_claims?: string;
  new_losses?: string;
  years?: number;
  coverage_pct?: string;
  document?: string;
}

export interface AgencyFact {
  object: string;
  title: string;
  projects: string[];
  version: number;
  source: string;
  values: Record<string, FactValue>;
  editable: Record<string, FactKind>;
}

export interface IncomeRow {
  code: string;
  article: string;
  name: string;
  base_unit: string;
  base: string;
  rate_unit: string;
  rate: string;
  paid: string;
  other: string;
  amount: string;
  source: string;
  calendar: string[];
}

export interface IncomeScenario {
  rate: string;
  profit_base: string;
  fund_transfer: string;
  reserve: string;
  income: string;
  payment_cap: string;
  obligations: string;
  limit: string;
}

export interface IncomeData {
  import_id: number;
  rows: IncomeRow[];
  articles: Record<string, string>;
  scenarios: Record<string, IncomeScenario>;
}

export interface ImportError {
  owner?: string;
  action?: string;
  rule?: string;
  sheet: string;
  row: number | null;
  cell: string | null;
  code: string | null;
  period: string | null;
  message: string;
}

export interface ImportReport {
  id: number;
  plan_id: number;
  file_name: string;
  status: 'rejected' | 'checked' | 'published';
  errors: ImportError[];
  warnings: string[];
  rows: number;
  scenarios: Record<string, IncomeScenario> | null;
  changes: {
    first: boolean;
    rows: Array<{ code: string; name: string; before: string | null; after: string }>;
    limits: Array<{ scenario: string; before: string; after: string }>;
  } | null;
  plan_revision: number;
  in_use: boolean;
}

export interface PlanView {
  id: number;
  year: number;
  revision: number;
  profile: string;
  name?: string;
  facts: AgencyFact[];
  inputs?: { selected_scenarios?: string[]; goal_weights?: {version:number}; limits: string[]; projects?: Record<string, ProjectInput>; income?: IncomeData; subsidies?: Record<string, SubsidyTerms>; budget?: {
      policy: BudgetPolicy;
      obligations?: Record<string, Obligation>;
      debt?: LoanTerms;
      credit?: Record<string, CreditTerms>;
    };
  };
}

export interface PlanChange {
  object: string;
  field: string;
  value: ChangeValue;
}

export interface RiskAssessment {
  score: number | null;
  reaction: 'observe' | 'act' | 'escalate' | 'not_assessed';
  next_step: string;
  check_required: boolean;
}

export interface RiskInput {
  code: string;
  event: string;
  category: string;
  cause: string | null;
  consequence: string | null;
  project_code: string | null;
  territory: string;
  probability_pct: string | null;
  probability_basis: string | null;
  impact_class: number | null;
  threatens_guarantee: boolean;
  stress_damages: string[];
  owner_name: string | null;
  measure: string | null;
  review_date: string | null;
  residual: string | null;
  shared_summary: string | null;
}

export interface RiskCard extends RiskInput {
  version: number;
  updated_at: string;
  assessment: RiskAssessment;
}

export interface SharedRisk {
  agency: string;
  code: string;
  project_code: string | null;
  summary: string;
  score: number | null;
  reaction: RiskAssessment['reaction'];
}

export interface RiskList {
  method: { name: string; basis: string };
  items: RiskCard[];
  shared?: SharedRisk[];
}

interface RequestOptions {
  /** Явный сеанс для завершения и проверки входа в учебном режиме. */
  session?: string;
  method?: string;
  body?: unknown;
  file?: File;
  key?: string;
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = {};
  const token = options.session ?? readToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.key) headers['Idempotency-Key'] = options.key;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.file) {
    headers['Content-Type'] = 'application/octet-stream';
    headers['X-File-Name'] = encodeURIComponent(options.file.name);
  }
  let response: Response;
  try {
    response = await fetch(`${getServerBaseUrl()}/v2${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.file ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });
  } catch {
    throw new ApiError({ message: 'Сервер не отвечает.', kind: 'network' });
  }
  if (!response.ok) {
    const source = ((await response.json().catch(() => null)) ?? {}) as { message?: string; code?: string };
    throw new ApiError({
      message: source.message ?? 'Сервер не смог обработать запрос.',
      status: response.status,
      kind: 'http',
      code: source.code,
    });
  }
  return response;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(path, options);
  if (response.status === 204) return undefined as T;
  return (await response.json().catch(() => null)) as T;
}

export const id = encodeURIComponent;

export const exchangeApi = {
  login: (login: string, password: string) =>
    request<{ token: string; user: SessionUser }>('/sessions', { method: 'POST', body: { login, password } }),
  me: (session?: string) => request<SessionUser>('/me', { session }),
  logout: (session?: string) => request<void>('/sessions/current', { method: 'DELETE', session }),
  createPlan: (key: string, name?: string, conditions?: {
    profile: string; scenario_codes: string[]; weights_version?: number;
  }) => request<{ id: number; revision: number }>('/plans', {
    method: 'POST', body: { name, ...conditions }, key,
  }),
  startProcess: (planId: number, revision: number, knowledgeVersion: number, key: string,
    profile = 'expanded_v2', scenarioCodes = ['S0', 'S1', 'S2', 'S3']) =>
    request<{ process_id: string }>(`/plans/${planId}/processes`, {
      method: 'POST',
      key,
      body: {
        revision,
        profile,
        scenario_codes: scenarioCodes,
        knowledge_version: knowledgeVersion,
      },
    }),
  listPlans: () => request<{ items: Array<{ id: number; revision: number; year: number; name?: string }> }>('/plans'),
  getPlan: (planId: number) => request<PlanView>(`/plans/${planId}`),
  changePlan: (planId: number, revision: number, changes: PlanChange[], key: string, reason = '') =>
    request<{ revision: number }>(`/plans/${planId}`, {
      method: 'PATCH',
      body: { revision, changes, reason: reason || null },
      key,
    }),
  uploadIncome: (planId: number, file: File, key: string) =>
    request<{ id: number; repeated: boolean }>(`/imports?plan_id=${planId}`, { method: 'POST', file, key }),
  getImport: (importId: number) => request<ImportReport>(`/imports/${importId}`),
  publishImport: (importId: number, revision: number, key: string) =>
    request<{ revision: number; changed: boolean }>(`/imports/${importId}/publish`, {
      method: 'POST',
      body: { revision },
      key,
    }),
  listRisks: () => request<RiskList>('/risks'),
  saveRisk: (risk: RiskInput, version: number, key: string) =>
    request<{ version: number }>('/risks', { method: 'POST', body: { version, risk }, key }),
  listProcesses: () => request<{ items: ProcessSummary[] }>('/processes'),
  getProcess: (processId: string) => request<ProcessView>(`/processes/${id(processId)}`),
  getEvents: (processId: string, after: string | null) =>
    request<JournalPage>(`/processes/${id(processId)}/events${after ? `?after=${id(after)}` : ''}`),
  respond: (processId: string, revision: number, replyTo: string, fact: Record<string, unknown>, key: string) =>
    request<{ event_id: string }>(`/processes/${id(processId)}/responses`, {
      method: 'POST',
      key,
      body: { revision, reply_to: replyTo, fact },
    }),
  getRun: (runId: number) => request<RunDetails>(`/runs/${runId}`),
  getChecks: (runId: number) => request<{ checks: ControlCheck[] }>(`/runs/${runId}/control`),
  decide: (runId: number, verdict: string, reason: string, key: string) =>
    request<{ status: string }>(`/runs/${runId}/decisions`, {
      method: 'POST',
      key,
      body: { verdict, reason: reason || null },
    }),
  getExecution: (processId: string) => request<Execution>(`/processes/${id(processId)}/execution`),
  recordFact: (runId: number, fact: Record<string, unknown>, key: string) =>
    request<{ id: number }>(`/runs/${runId}/facts`, { method: 'POST', body: fact, key }),
  recordPayment: (runId: number, payment: Record<string, unknown>, key: string) =>
    request<{ id: number }>(`/runs/${runId}/payments`, { method: 'POST', body: payment, key }),
  explain: (deviationId: number, answer: Record<string, unknown>, key: string) =>
    request<{ status: string }>(`/deviations/${deviationId}/answers`, { method: 'POST', body: answer, key }),
  getAid: (processId: string) => request<Aid>(`/processes/${id(processId)}/aid`),
  addClaim: (runId: number, claim: Record<string, unknown>, key: string) =>
    request<{ number: number }>(`/runs/${runId}/claims`, { method: 'POST', body: claim, key }),
  authorizeClaim: (runId: number, number: number, body: Record<string, unknown>, key: string) =>
    request<{ number: number }>(`/runs/${runId}/claims/${number}/authority`, { method: 'POST', body, key }),
  checkClaim: (runId: number, number: number, cash: string) =>
    request<AidCheck>(`/runs/${runId}/claims/${number}/payable?cash=${id(cash)}`),
  payClaim: (runId: number, number: number, body: Record<string, unknown>, key: string) =>
    request<{ number: number }>(`/runs/${runId}/claims/${number}/payments`, { method: 'POST', body, key }),
  nextYear: (planId: number, increments: Increment[]) =>
    request<NextYear>(`/plans/${planId}/next-year`, { method: 'POST', body: { increments } }),
  getCarryover: (planId: number, version?: number) =>
    request<{ draft: CarryoverDraft | null }>(`/plans/${planId}/next-year/draft${version ? `?version=${version}` : ''}`),
  saveCarryover: (draft: NextYear, key: string) =>
    request<CarryoverDraft>(`/plans/${draft.source_plan_id}/next-year/draft`, {
      method: 'POST', key, body: {
        preview_id: draft.preview_id, based_on: draft.based_on,
        increments: draft.income.rows.map(({ project, article, expected, included }) =>
          ({ project, article, expected, included })),
      },
    }),
  compare: (planId: number, base?: number, other?: number) =>
    request<Comparison>(`/plans/${planId}/comparison${base && other ? `?base=${base}&other=${other}` : ''}`),
  getSensitivity: (runId: number) => request<Sensitivity>(`/runs/${runId}/sensitivity`),
  getProtocol: (runId: number) => request<Protocol>(`/runs/${runId}/export?format=json`),
  downloadProtocol: async (runId: number) => (await send(`/runs/${runId}/export?format=csv`, {})).blob(),
  listAllocations: (planId: number) => request<{ items: SignedAllocation[] }>(`/plans/${planId}/allocations`),
};
