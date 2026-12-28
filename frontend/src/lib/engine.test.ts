import { describe, expect, it } from 'vitest';
import { ExamplesClient } from '../api/examplesClient';
import { CASES, getCase } from '../data/cases';
import { validateForRun } from './validation';
import { availableHours, calcRun } from './engine';

function client() {
  return new ExamplesClient();
}

function variantFor(result: Awaited<ReturnType<ExamplesClient['runPlan']>>, key: string) {
  return result.result.variants.find((variant) => variant.projects.join('+') === key);
}

describe('контрольные примеры ТЗ', () => {
  it('дисконтирует выгоду и отдельно вычитает расход и резерв на ЧС', async () => {
    const { plan } = await client().loadCase('budget');
    const scenarios = ['S1', 'S2', 'S3', 'S4'];
    delete plan.discountRate;
    delete plan.resource.emergencyUsed;
    plan.resource.emergencyReserved = '0';
    const baseHours = availableHours(plan);
    expect(calcRun(plan, scenarios).worstEffect).toBe('8');
    plan.discountRate = '0.04';
    plan.resource.emergencyUsed = '2';
    plan.resource.emergencyReserved = '1';
    expect(availableHours(plan)).toBe(baseHours - 3);
    const variant = calcRun(plan, scenarios).variants.find((v) => v.projects.join('+') === 'A');
    expect(variant?.effects.S4).toBe('5');
    plan.discountRate = '-1';
    plan.resource.emergencyUsed = '-1';
    expect(validateForRun(plan, scenarios).map((e) => e.path)).toEqual(
      expect.arrayContaining(['discountRate', 'resource.emergencyUsed']),
    );
  });

  it('rate_8 — ставка 8 %, только S1: лимит 150, проценты 10', async () => {
    const result = await client().loadCase('rate_8');
    const run = result.latestRun;
    expect(run).not.toBeNull();
    expect(run?.status).toBe('ok');
    expect(run?.result.scenarioCodes).toEqual(['S1']);
    expect(run?.result.commonLimit).toBe('150');
    expect(run?.result.alpha.S1.income).toBe('9850');
    expect(run?.result.alpha.S1.paymentCap).toBe('10000');
    expect(run?.result.alpha.S1.interest).toBe('10');
    expect(run?.result.alpha.S1.obligations).toBe('9800');
    expect(run?.result.alpha.S1.limit).toBe('150');
  });

  it('rate_10 — ставка 10 %: лимит 148, проценты 12, обязательства 9802', async () => {
    const result = await client().loadCase('rate_10');
    const run = result.latestRun;
    expect(run?.result.commonLimit).toBe('148');
    expect(run?.result.alpha.S1.interest).toBe('12');
    expect(run?.result.alpha.S1.obligations).toBe('9802');
    expect(result.runs).toHaveLength(2);
    expect(result.runs[1].result.commonLimit).toBe('150');
    expect(result.runs[1].label).toContain('8 %');
  });

  it('изменение ставки 8 → 10 в одном плане даёт два расчёта и лимит 148', async () => {
    const api = client();
    const loaded = await api.loadCase('rate_8');
    const plan = loaded.plan;
    expect(loaded.latestRun?.result.commonLimit).toBe('150');
    const changed = structuredClone(plan);
    const s1 = changed.scenarios.find((scenario) => scenario.code === 'S1');
    if (s1) s1.ratePct = '10';
    const saved = await api.savePlan(changed);
    const run = await api.runPlan(plan.id, saved.revision, ['S1']);
    expect(run.result.commonLimit).toBe('148');
    expect(run.result.alpha.S1.interest).toBe('12');
    expect(run.result.alpha.S1.obligations).toBe('9802');
    const runs = await api.listRuns(plan.id);
    expect(runs).toHaveLength(2);
    expect(runs.map((entry) => entry.commonLimit)).toEqual(['148', '150']);
  });

  it('budget — четыре сценария: лимиты 150/148/129/109, выбран A с эффектом +8', async () => {
    const result = await client().loadCase('budget');
    const run = result.latestRun;
    expect(run?.result.commonLimit).toBe('109');
    expect(run?.result.limits).toEqual({
      S1: '150',
      S2: '148',
      S3: '129',
      S4: '109',
    });
    expect(run?.result.status).toBe('ok');
    expect(run?.result.selected).toEqual(['A']);
    expect(run?.result.worstEffect).toBe('8');
    expect(run?.result.worstScenario).toBe('S4');
    expect(run?.result.balances.S1).toBe('80');
    expect(run?.result.balances.S4).toBe('39');
    const variantA = variantFor(run as NonNullable<typeof run>, 'A');
    expect(variantA?.effects).toEqual({ S1: '14', S2: '12', S3: '10', S4: '8' });
    const pair = variantFor(run as NonNullable<typeof run>, 'A+B');
    expect(pair?.feasible).toBe(false);
    expect(pair?.violations.map((entry) => entry.code).sort()).toEqual([
      'capacity',
      'project_limit',
    ]);
  });

  it('switch_b — выгода B в S4 70: выбран B с эффектом +10, история содержит оба расчёта', async () => {
    const result = await client().loadCase('switch_b');
    const run = result.latestRun;
    expect(run?.result.selected).toEqual(['B']);
    expect(run?.result.worstEffect).toBe('10');
    expect(run?.result.worstScenario).toBe('S4');
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0].result.selected).toEqual(['B']);
    expect(result.runs[1].result.selected).toEqual(['A']);
  });

  it('minimum_103 — ни одна заявка не достигает минимума 103, A+B дороже лимита', async () => {
    const result = await client().loadCase('minimum_103');
    const run = result.latestRun;
    expect(run?.status).toBe('no_feasible_plan');
    expect(run?.result.selected).toEqual([]);
    expect(run?.result.emptyFeasible).toBeFalsy();
    const variantA = variantFor(run as NonNullable<typeof run>, 'A');
    const variantB = variantFor(run as NonNullable<typeof run>, 'B');
    const pair = variantFor(run as NonNullable<typeof run>, 'A+B');
    expect(variantA?.feasible).toBe(false);
    expect(variantB?.feasible).toBe(false);
    expect(variantA?.violations.map((entry) => entry.code)).toContain('service_min');
    expect(variantB?.violations.map((entry) => entry.code)).toContain('service_min');
    expect(pair?.patients).toBe(112);
    expect(pair?.violations.map((entry) => entry.code).sort()).toEqual([
      'capacity',
      'project_limit',
    ]);
  });

  it('hours_5 — A требует 6 часов и отклоняется, выбран B', async () => {
    const result = await client().loadCase('hours_5');
    const run = result.latestRun;
    expect(run?.result.selected).toEqual(['B']);
    expect(run?.result.worstEffect).toBe('5');
    const variantA = variantFor(run as NonNullable<typeof run>, 'A');
    expect(variantA?.feasible).toBe(false);
    expect(variantA?.violations.map((entry) => entry.code)).toContain('capacity');
    const variantB = variantFor(run as NonNullable<typeof run>, 'B');
    expect(variantB?.feasible).toBe(true);
  });

  it('cash_ok — гибкие выплаты 0/30/30, накопленные выплаты 30/90/190', async () => {
    const result = await client().loadCase('cash_ok');
    const run = result.latestRun;
    expect(run?.status).toBe('ok');
    expect(run?.result.cash?.flexibleApproved).toEqual(['0', '30', '30']);
    expect(run?.result.cash?.cumulativePayments).toEqual(['30', '90', '190']);
    expect(run?.result.cash?.totalByDate).toEqual(['30', '60', '100']);
    expect(run?.result.commonLimit).toBeNull();
    expect(run?.result.selected).toEqual([]);
  });

  it('cash_gap — к 30 июня требуется 60, доступно 55, разрыв 5', async () => {
    const result = await client().loadCase('cash_gap');
    const run = result.latestRun;
    expect(run?.status).toBe('cash_gap');
    expect(run?.result.gap?.date).toBe('2027-06-30');
    expect(run?.result.gap?.required).toBe('60');
    expect(run?.result.gap?.available).toBe('55');
    expect(run?.result.gap?.gap).toBe('5');
    expect(run?.result.gap?.ruleId).toBe('alpha_cash');
    expect(run?.result.selected).toEqual([]);
    expect(result.runs).toHaveLength(2);
    expect(result.runs[1].status).toBe('ok');
  });

  it('missing_value — пустой прогноз A в S4 даёт 422 с путём к полю', async () => {
    const api = client();
    const loaded = await api.loadCase('missing_value');
    expect(loaded.latestRun).toBeNull();
    const caseDefinition = getCase('missing_value');
    const errors = validateForRun(loaded.plan, caseDefinition?.scenarioCodes ?? []);
    expect(errors).toHaveLength(1);
    expect(errors[0].path).toBe('projects.0.gross_benefit.S4');
    expect(errors[0].message).toContain('проекту A');
    expect(errors[0].message).toContain('Пустое значение');
    await expect(
      api.runPlan(loaded.plan.id, loaded.plan.revision, ['S1', 'S2', 'S3', 'S4']),
    ).rejects.toMatchObject({
      status: 422,
      kind: 'validation',
    });
    const runs = await api.listRuns(loaded.plan.id);
    expect(runs).toHaveLength(0);
  });

  it('fact — факт 99 при прогнозе 102 даёт отклонение −3 и сохраняет прогноз', async () => {
    const api = client();
    const loaded = await api.loadCase('fact');
    const run = loaded.latestRun;
    expect(run).not.toBeNull();
    const response = await api.addFact(run!.id, {
      indicator: 'service',
      scenario: 'S1',
      territory: 'Северная провинция',
      date: '2028-06-30',
      value: '99',
      source: 'Реестр медицинских наблюдений',
    });
    expect(response.fact.forecast).toBe('102');
    expect(response.fact.value).toBe('99');
    expect(response.fact.deviation).toBe('-3');
    expect(response.run.facts).toHaveLength(1);
    expect(response.run.facts[0].forecast).toBe('102');
    expect(response.run.result.selected).toEqual(['A']);
  });

  it('все 10 примеров присутствуют в каталоге', () => {
    expect(CASES.map((entry) => entry.id).sort()).toEqual([
      'budget',
      'cash_gap',
      'cash_ok',
      'fact',
      'hours_5',
      'minimum_103',
      'missing_value',
      'rate_10',
      'rate_8',
      'switch_b',
    ]);
  });
});
