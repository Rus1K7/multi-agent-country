import { ApiError } from '../types';
import { getServerBaseUrl } from './serverClient';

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
  sender: string;
  escalated: boolean;
  project_code: string;
  unit: string;
  territory: string;
  minimum: number;
  deadline: string;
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
  hours?: number;
  june?: string;
  worst_scenario?: string;
  evidence: Array<{ project_code: string; decided_by: string; chain: string[] }>;
}

export interface ProcessView {
  process_id: string;
  plan_id: number;
  revision: number;
  status: string;
  reason: string | null;
  agency: string;
  busy: boolean;
  conclusions: Record<string, Record<string, Conclusion>>;
  tasks: Task[];
  runs?: RunSummary[];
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
  date?: string;
}

export interface PortfolioVariant {
  projects: string[];
  feasible: boolean;
  cost: string;
  required_hours: number;
  worst_effect: string;
  worst_scenario: string;
  violations: Violation[];
}

export interface RunDetails extends RunSummary {
  details: {
    status: string;
    common_limit: string;
    available_hours: number;
    selected: string[];
    variants?: PortfolioVariant[];
  };
}

export interface EvidenceInput {
  evidence_code: string;
  guaranteed: number;
  unit: string;
  territory: string;
  valid_until: string;
}

const TOKEN_KEY = 'nordgard.v2.token';

/** Сессия живёт во вкладке: в соседней можно войти от другого ведомства. */
export function readToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function writeToken(token: string | null): void {
  try {
    if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Без хранилища сессия пропадёт при перезагрузке страницы.
  }
}

async function request<T>(path: string, options: { method?: string; body?: unknown; key?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = readToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.key) headers['Idempotency-Key'] = options.key;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`${getServerBaseUrl()}/v2${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError({ message: 'Сервер не отвечает.', kind: 'network' });
  }
  if (response.status === 204) return undefined as T;
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const source = (body ?? {}) as { message?: string; code?: string };
    throw new ApiError({
      message: source.message ?? 'Сервер не смог обработать запрос.',
      status: response.status,
      kind: 'http',
      code: source.code,
    });
  }
  return body as T;
}

const id = encodeURIComponent;

export const exchangeApi = {
  login: (login: string, password: string) =>
    request<{ token: string; user: SessionUser }>('/sessions', { method: 'POST', body: { login, password } }),
  me: () => request<SessionUser>('/me'),
  logout: () => request<void>('/sessions/current', { method: 'DELETE' }),
  createPlan: (key: string) => request<{ id: number; revision: number }>('/plans', { method: 'POST', body: {}, key }),
  startProcess: (planId: number, revision: number, key: string) =>
    request<{ process_id: string }>(`/plans/${planId}/processes`, {
      method: 'POST',
      key,
      body: {
        revision,
        profile: 'expanded_v2',
        scenario_codes: ['S0', 'S1', 'S2', 'S3'],
        knowledge_version: 1,
      },
    }),
  listProcesses: () => request<{ items: ProcessSummary[] }>('/processes'),
  getProcess: (processId: string) => request<ProcessView>(`/processes/${id(processId)}`),
  getEvents: (processId: string, after: string | null) =>
    request<JournalPage>(`/processes/${id(processId)}/events${after ? `?after=${id(after)}` : ''}`),
  respond: (processId: string, revision: number, replyTo: string, fact: EvidenceInput, key: string) =>
    request<{ event_id: string }>(`/processes/${id(processId)}/responses`, {
      method: 'POST',
      key,
      body: { revision, reply_to: replyTo, fact },
    }),
  getRun: (runId: number) => request<RunDetails>(`/runs/${runId}`),
};
