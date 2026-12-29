import { id, request } from './exchangeClient';

export type Method = 'sum' | 'stock' | 'unique' | 'ratio' | 'weighted' | 'median' | 'difference';
export type PeriodSize = 'month' | 'quarter' | 'year';
export type Parts = Record<string, string | string[] | Array<{ code: string; count: number }>>;

export interface PeriodValue {
  value: string | null;
  present: number;
  expected: number;
  complete: boolean;
}

export interface IndicatorEntry {
  id: number;
  period: string;
  kind: 'plan' | 'fact';
  parts: Parts;
  evidence: string;
  created_at?: string;
}

export interface CatalogIndicator {
  code: string;
  owner: string;
  area: string;
  title: string;
  unit: string;
  method: Method;
  size: PeriodSize;
  direction: 'more' | 'less' | 'watch';
  base: string | null;
  minimum: string | null;
  target: string | null;
  ceiling: string | null;
  source: string;
  status: 'draft' | 'training' | 'confirmed' | 'excluded';
  reason: string | null;
  version: number;
  in_plan: boolean;
  mine: boolean;
  /** null — показатель не считают так часто. Поля нет у чужого показателя. */
  plan?: PeriodValue | null;
  fact?: PeriodValue | null;
  execution_pct?: string | null;
  met?: boolean | null;
  entries?: IndicatorEntry[];
}

export const catalogApi = {
  indicators: (period: string) =>
    request<{ period: string; items: CatalogIndicator[] }>(`/catalogs/indicators?period=${id(period)}`),
  savePassport: (code: string, body: Record<string, unknown>, key: string) =>
    request<{ version: number }>(`/catalogs/indicators/${id(code)}`, { method: 'POST', body, key }),
  saveValue: (code: string, body: Record<string, unknown>, key: string) =>
    request<{ id: number }>(`/catalogs/indicators/${id(code)}/values`, { method: 'POST', body, key }),
};
