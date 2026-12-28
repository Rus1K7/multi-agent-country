import { id, request } from './exchangeClient';

export interface GraphNode {
  id: string;
  kind: string;
  title: string;
  attrs: Record<string, string | number>;
  distance?: number;
}

export interface GraphScope {
  valid_from?: string | null;
  valid_until?: string | null;
  territory?: string;
  purpose?: string;
}

export interface ManagedEdge extends GraphScope {
  id: number;
  from: string;
  to: string;
  title: string;
}

export interface GraphEdge extends GraphScope {
  id: number;
  relation: string;
  from: string;
  to: string;
  since: number;
  note: string | null;
  title: string;
  reverse_title: string;
}

export interface GraphView {
  root: string;
  version: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  complete: boolean;
}

export interface Relation {
  relation: string;
  from_kind: string;
  to_kind: string;
  title: string;
}

export interface Condition {
  op: string;
  field?: string;
  left?: string;
  right?: string;
  value?: string | number | boolean;
  part?: string;
  whole?: string;
}

export interface RuleView {
  code: string;
  version: number;
  owner: string;
  trigger: string | string[];
  basis_code: string;
  math_ref?: string;
  conditions: Condition[];
  /** Достаточно одного из этих условий. */
  any_of: Condition[];
  actions: Array<{
    action: string;
    field?: string;
    value?: string | number;
    type?: string;
    recipient?: string;
    recipient_from?: string;
  }>;
}

export interface NormEdition {
  code: string;
  version: number;
  title: string;
  body: string;
  clause: string;
  refs: Array<{ title: string; url: string }>;
  comparison?: string | null;
  issued_by: string;
  effective_from: string;
}

export interface NormView {
  code: string;
  at: string;
  current: NormEdition | null;
  upcoming: NormEdition[];
  latest_version: number;
}

export type GraphChange =
  | ({ op: 'add'; relation: string; from: string; to: string; public: boolean } & GraphScope)
  | { op: 'close'; edge_id: number };

export interface DraftReport {
  id: number | null;
  errors: Array<{ change: number | null; message: string }>;
  added: Array<{ agency: string; question: string }>;
  removed: Array<{ agency: string; question: string }>;
}

/** Черновик, переданный на утверждение. */
export interface SubmittedDraft {
  id: number;
  based_on: number;
  basis: string;
  status: 'waiting' | 'returned' | 'published' | 'outdated';
  submitted_at: string;
  decided_at: string | null;
  returned_reason: string | null;
  published_as: number | null;
  author: string | null;
  decided_by: string | null;
  changes: string[];
  added: DraftReport['added'];
  removed: DraftReport['removed'];
}

export const knowledgeApi = {
  versions: () =>
    request<{ latest: number; items: Array<{ number: number; basis: string; published_at: string }> }>(
      '/knowledge/versions',
    ),
  nodes: () => request<{ items: GraphNode[] }>('/knowledge/nodes'),
  relations: () => request<{ items: Relation[] }>('/knowledge/relations'),
  managed: () => request<{ items: ManagedEdge[] }>('/knowledge/managed'),
  read: (root: string, version: number, depth: number) =>
    request<GraphView>(`/knowledge?root=${id(root)}&version=${version}&depth=${depth}`),
  draft: (basedOn: number, basis: string, changes: GraphChange[], key: string) =>
    request<DraftReport>('/knowledge/versions', {
      method: 'POST',
      body: { based_on: basedOn, basis, changes },
      key,
    }),
  drafts: () => request<{ items: SubmittedDraft[] }>('/knowledge/drafts'),
  submit: (draftId: number, key: string) =>
    request<{ status: string }>(`/knowledge/${draftId}/submit`, { method: 'POST', key }),
  giveBack: (draftId: number, reason: string, key: string) =>
    request<{ status: string }>(`/knowledge/${draftId}/return`, { method: 'POST', body: { reason }, key }),
  publish: (draftId: number, key: string) =>
    request<{ version: number }>(`/knowledge/${draftId}/publish`, { method: 'POST', key }),
  rule: (code: string, at?: string) =>
    request<RuleView & { norm: NormView }>(`/rules/${id(code)}${at ? `?at=${id(at)}` : ''}`),
  norm: (code: string, at?: string) =>
    request<NormView & { rules: RuleView[] }>(`/norms/${id(code)}${at ? `?at=${id(at)}` : ''}`),
  addEdition: (
    code: string,
    edition: { version: number; body: string; clause: string; refs: NormEdition['refs']; effective_from: string },
    key: string,
  ) => request<{ version: number }>(`/norms/${id(code)}`, { method: 'POST', body: edition, key }),
};
