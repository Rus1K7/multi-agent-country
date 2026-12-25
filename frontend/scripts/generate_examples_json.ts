import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ExamplesClient } from '../src/api/examplesClient';
import { CASES } from '../src/data/cases';
import { validateForRun } from '../src/lib/validation';
import type { Plan, Run } from '../src/types';

function wirePlan(plan: Plan) {
  const { id: _id, revision: _revision, updatedAt: _updatedAt, ...rest } = plan;
  return rest;
}

function wireRun(run: Run) {
  return {
    run_id: run.id,
    status: run.status,
    scenario_codes: run.scenarioCodes,
    revision: run.revision,
    created_at: run.createdAt,
    facts: run.facts,
    ...run.result,
  };
}

const client = new ExamplesClient();
const cases = [];

for (const definition of CASES) {
  const loaded = await client.loadCase(definition.id);
  const response = loaded.latestRun
    ? wireRun(loaded.latestRun)
    : {
        errors: validateForRun(definition.snapshot, definition.scenarioCodes),
      };
  const seedRuns = loaded.runs
    .filter((run) => run.id !== loaded.latestRun?.id)
    .map((run) => ({
      label: run.label,
      inputs: wirePlan(run.snapshot),
      scenario_codes: run.scenarioCodes,
      http: 201,
      response: wireRun(run),
    }));

  const item: Record<string, unknown> = {
    id: definition.id,
    title: definition.title,
    group: definition.group,
    description: definition.description,
    expected: definition.expected,
    http: definition.id === 'missing_value' ? 422 : 201,
    scenario_codes: definition.scenarioCodes,
    inputs: {
      ...wirePlan(definition.snapshot),
      scenario_codes: definition.scenarioCodes,
    },
    response,
    initial_view: definition.view,
    auto_run: definition.autoRun,
  };
  if (definition.seeds.length > 0) item.seed_runs = seedRuns;
  if (definition.hint) item.hint = definition.hint;
  if (definition.factPrefill) item.fact_input = definition.factPrefill;

  if (definition.id === 'fact' && loaded.latestRun) {
    const factResponse = await client.addFact(loaded.latestRun.id, {
      indicator: 'service',
      scenario: 'S1',
      territory: 'Северная провинция',
      date: '2028-06-30',
      value: '99',
      source: 'Реестр медицинских наблюдений',
    });
    item.fact_response = {
      forecast: factResponse.fact.forecast,
      fact: factResponse.fact.value,
      deviation: factResponse.fact.deviation,
      fact_record: factResponse.fact,
      run: wireRun(factResponse.run),
    };
  }

  cases.push(item);
}

const output = {
  note: 'Восстановленный frontend_examples.json: исходный файл из комплекта не был передан. Поля inputs/response собраны по общему ТЗ, backend- и model-документам и контрольным значениям. Перед интеграцией с FastAPI сверяйте имена полей с docs/API.md.',
  cases,
};

const destination = resolve(process.cwd(), 'frontend_examples.json');
writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(`Записано ${cases.length} примеров: ${destination}`);
