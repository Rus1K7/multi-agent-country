import { request } from './exchangeClient';

export type Criterion = {
  importance: number;
  consequence: number;
  days_left: number;
  horizon_days: number;
  scale_width: string;
  demand: number;
  unmet: number;
};
export type Criteria = Record<string, Criterion>;
export type Weights = { version: number; criteria: Criteria; weights: Record<string, string> };
export type PublishedWeights = { version: number; reason: string; approved_at: string; content: Weights };
export type WeightList = {
  items: PublishedWeights[];
  services: Record<string, { unit: string; base: number; target: number; ceiling: number }>;
};
export const getWeights = () => request<WeightList>('/goal-weights');
export const previewWeights = (criteria: Criteria) =>
  request<Weights>('/goal-weights/preview', { method: 'POST', body: { criteria } });
export const approveWeights = (criteria: Criteria, based_on: number, reason: string, key: string) =>
  request<Weights>('/goal-weights', { method: 'POST', key, body: { criteria, based_on, reason } });

export interface RuleTerms {
  code: string;
  version: number;
  priority: number;
  basis: string;
  tests: string[];
  threshold_pct?: number;
}
export interface Edition extends RuleTerms {
  id: number;
  based_on: number;
  status: 'draft' | 'checked' | 'approved' | 'active' | 'retired' | 'returned';
  effective_from: string | null;
  reason: string | null;
  author: string;
  affected: string[];
}
export type RuleBook = { rules: RuleTerms[]; items: Edition[] };
export const getRuleBook = () => request<RuleBook>('/rule-editions');
export const postEdition = (path: string, body: object, key: string) =>
  request<{ id: number; status: Edition['status'] }>('/rule-editions' + path, { method: 'POST', key, body });
