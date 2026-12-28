export type ApiMode = 'examples' | 'server';

export type PlanKind = 'budget' | 'cash';

export type ResultStatus =
  | 'ok'
  | 'budget_gap'
  | 'cash_gap'
  | 'resource_gap'
  | 'no_feasible_plan';

export type IncomeKind = 'fixed' | 'profit_tax';

export interface IncomeItem {
  id: string;
  name: string;
  kind: IncomeKind;
  amount?: string;
  base?: string;
  ratePct?: string;
  collectionPct?: string;
  note?: string;
}

export interface Scenario {
  code: string;
  label: string;
  description: string;
  ratePct: string;
  previousRatePct: string;
  marginPp: string;
  reviewDate: string;
  incomes: IncomeItem[];
  fundTransfer: string;
  carryover: string;
  newLoans: string;
  fundContribution: string;
  withholding: string;
  reserve: string;
  extraAid: string;
  debt: string;
}

export interface PaymentCell {
  date: string;
  amount: string;
}

export type ObligationCategory = 'current' | 'debt';
export type PaymentKind = 'fixed' | 'flexible' | 'interest';

export interface Obligation {
  id: string;
  recipient: string;
  agency: string;
  territory: string;
  basis: string;
  volume: string;
  tariff: string;
  fixed: string;
  category: ObligationCategory;
  paymentKind: PaymentKind;
  schedule: PaymentCell[];
  allowedDates: string[];
  requested: Record<string, string>;
  note?: string;
}

export interface CostShare {
  date: string;
  sharePct: string;
}

export interface Forecast {
  date: string;
  grossBenefit: string;
  cost: string;
  source: string;
  assumptions: string;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  agency: string;
  program: string;
  territory: string;
  executor: string;
  budgetArticle: string;
  fundingSource: string;
  schedule: CostShare[];
  hours: string;
  serviceIncrement: string;
  forecasts: Record<string, Forecast>;
}

export interface Service {
  name: string;
  unit: string;
  territory: string;
  date: string;
  base: string;
  minimum: string;
  target: string;
  weight: string;
}

export interface Resource {
  name: string;
  unit: string;
  territory: string;
  period: string;
  total: string;
  committed: string;
  emergencyUsed?: string;
  emergencyReserved: string;
}

export interface CashPlan {
  dates: string[];
  cumulativeAvailable: string[];
}

export interface Plan {
  /** Реальная ставка дисконтирования в долях, 0.04 означает 4 %. */
  discountRate?: string;
  id: string;
  year: string;
  name: string;
  revision: number;
  updatedAt: string;
  kind: PlanKind;
  selectedScenarios: string[];
  scenarios: Scenario[];
  service: Service;
  resource: Resource;
  projects: Project[];
  obligations: Obligation[];
  cash?: CashPlan;
}

export interface IncomeLine {
  id: string;
  name: string;
  amount: string;
  note?: string;
}

export interface FundLine {
  label: string;
  amount: string;
}

export interface ScenarioResult {
  scenario: string;
  ratePct: string;
  marginPp: string;
  reviewDate: string;
  income: string;
  paymentCap: string;
  interest: string;
  currentObligations: string;
  debtRepayment: string;
  obligations: string;
  reserve: string;
  extraAid: string;
  limit: string;
  incomeLines: IncomeLine[];
  paymentCapLines: FundLine[];
  obligationLines: FundLine[];
}

export type ViolationCode = 'service_min' | 'project_limit' | 'capacity' | 'cash';

export interface Violation {
  code: ViolationCode;
  ruleId: string;
  requirement: string;
  available: string;
  unit: string;
  message: string;
  scenario?: string;
  projectCodes?: string[];
}

export interface Variant {
  key: string;
  projects: string[];
  label: string;
  feasible: boolean;
  cost: string;
  hours: string;
  patients: number;
  effects: Record<string, string>;
  worstEffect: string | null;
  worstScenario: string | null;
  violations: Violation[];
  serviceIncrement: number;
}

export interface GapInfo {
  kind: 'cash' | 'budget' | 'resource';
  date?: string;
  scenario?: string;
  required: string;
  available: string;
  gap: string;
  ruleId: string;
  message: string;
}

export interface CashResult {
  dates: string[];
  cumulativeAvailable: string[];
  cumulativeRequired: string[];
  fixedByDate: string[];
  flexibleByDate: string[];
  interestByDate: string[];
  totalByDate: string[];
  cumulativePayments: string[];
  flexibleRequested: string[];
  flexibleApproved: string[];
  status: 'ok' | 'cash_gap';
  gap?: GapInfo;
}

export interface DistributionRow {
  projectCode: string;
  projectName: string;
  agency: string;
  budgetArticle: string;
  territory: string;
  date: string;
  amount: string;
}

export interface ScenarioOutcome {
  income: string;
  paymentCap: string;
  interest: string;
  currentObligations: string;
  debtRepayment: string;
  obligations: string;
  reserve: string;
  extraAid: string;
  limit: string;
  ratePct: string;
  marginPp: string;
  reviewDate: string;
  incomeLines: IncomeLine[];
  paymentCapLines: FundLine[];
  obligationLines: FundLine[];
}

export interface RunResult {
  status: ResultStatus;
  scenarioCodes: string[];
  limits: Record<string, string>;
  commonLimit: string | null;
  alpha: Record<string, ScenarioResult>;
  selected: string[];
  effectByScenario: Record<string, string>;
  worstEffect: string | null;
  worstScenario: string | null;
  balances: Record<string, string>;
  variants: Variant[];
  distribution: DistributionRow[];
  cash?: CashResult;
  gap?: GapInfo;
  message?: string;
  emptyFeasible?: Variant | null;
}

export interface Fact {
  id: string;
  indicator: 'service' | 'effect';
  indicatorLabel: string;
  scenario: string;
  territory: string;
  date: string;
  value: string;
  forecast: string;
  deviation: string;
  unit: string;
  source: string;
  createdAt: string;
}

export interface Run {
  id: string;
  planId: string;
  revision: number;
  scenarioCodes: string[];
  createdAt: string;
  status: ResultStatus;
  snapshot: Plan;
  result: RunResult;
  facts: Fact[];
  dataHash: string;
  label?: string;
  mode: ApiMode;
}

export interface RunSummary {
  id: string;
  planId: string;
  revision: number;
  scenarioCodes: string[];
  createdAt: string;
  status: ResultStatus;
  label?: string;
  mode: ApiMode;
  commonLimit?: string | null;
  selected: string[];
  worstEffect?: string | null;
  worstScenario?: string | null;
  factsCount?: number;
}

export interface PlanSummary {
  id: string;
  name: string;
  year: string;
  revision: number;
  kind: PlanKind;
  updatedAt: string;
}

export interface FieldError {
  path: string;
  message: string;
  projectCode?: string;
  scenario?: string;
  field?: string;
}

export class ApiError extends Error {
  status: number;
  kind: 'http' | 'network' | 'validation' | 'unknown';
  errors: FieldError[];
  code?: string;

  constructor(options: {
    message: string;
    status?: number;
    kind?: ApiError['kind'];
    errors?: FieldError[];
    code?: string;
  }) {
    super(options.message);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.kind = options.kind ?? 'unknown';
    this.errors = options.errors ?? [];
    this.code = options.code;
  }
}

export interface CreatePlanInput {
  year: string;
  name?: string;
  example?: 'budget' | 'cash';
  template?: 'budget';
}

export interface FactInput {
  indicator: 'service' | 'effect';
  scenario: string;
  territory: string;
  date: string;
  value: string;
  source: string;
}

export interface FactResponse {
  run: Run;
  fact: Fact;
}

export interface LoadCaseResult {
  plan: Plan;
  runs: Run[];
  latestRun: Run | null;
}

export interface ApiClient {
  mode: ApiMode;
  listPlans(): Promise<PlanSummary[]>;
  getPlan(id: string): Promise<Plan>;
  createPlan(input: CreatePlanInput): Promise<Plan>;
  savePlan(plan: Plan): Promise<{ revision: number }>;
  listRuns(planId: string): Promise<RunSummary[]>;
  getRun(runId: string): Promise<Run>;
  runPlan(planId: string, revision: number, scenarioCodes: string[]): Promise<Run>;
  copyRun(runId: string): Promise<Plan>;
  addFact(runId: string, input: FactInput): Promise<FactResponse>;
  loadCase?(caseId: string): Promise<LoadCaseResult>;
  resetLocalData?(): Promise<void>;
}
