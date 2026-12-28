import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../../docs/contracts/exchange.v1.json';
import contract from '../../../docs/contracts/exchange.v1.schema.json';
import envelope from '../../../docs/contracts/event.schema.json';
import flow from '../../../docs/contracts/flow.json';
import forbidden from '../../../docs/contracts/forbidden_event.json';
import { mapStatus } from '../lib/agentStatus';
import { deliveries, replyFor } from '../lib/dispatches';
import { describeEntry, describeViolation, runLabel } from '../lib/exchange';
import { exchangeApi } from './exchangeClient';
import type { AgencyFact, JournalEntry, ProcessView, RunSummary, Task, Violation } from './exchangeClient';
import type { GraphView } from './knowledgeClient';

const events = [...flow.events, ...Object.values(flow.alternative_after_request).flat()];
const { messages, state } = fixture;
const graph: GraphView = fixture.graph;
const fact: AgencyFact = fixture.fact;
const results: RunSummary[] = fixture.results;
const constraints: Violation[] = fixture.constraints;

function message(id: string) {
  const found = events.find((e) => e.event_id === id);
  if (!found) throw new Error('В примере отсутствует сообщение ' + id);
  return found;
}

function journal(id: string): JournalEntry {
  const e = message(id);
  return {
    cursor: id, at: e.created_at, kind: 'delivered', sender: e.sender, recipient: e.recipient,
    type: e.type, event_id: id, payload: Object.fromEntries(Object.entries(e.payload)),
  };
}

describe('Общий контракт A1/B1', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('клиент формирует те же тела POST, которые обрабатывает FastAPI', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(flow.start_response, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ event_id: messages.response }, { status: 202 }));
    vi.stubGlobal('fetch', fetch);
    const { plan_id, process_id } = message(messages.request);
    const { revision, knowledge_version } = flow.start_body;
    const { reply_to, fact } = flow.example_user_response;
    const started = await exchangeApi.startProcess(plan_id, revision, knowledge_version, 'start');
    expect(started.process_id).toBe(process_id);
    await exchangeApi.respond(process_id, revision, reply_to, fact, 'answer');
    expect(fetch.mock.calls.map(([url, options]) => [
      new URL(String(url), 'http://localhost').pathname, options?.method,
      new Headers(options?.headers).get('Idempotency-Key'), JSON.parse(String(options?.body)),
    ])).toEqual([
      ['/api/v2/plans/17/processes', 'POST', 'start', flow.start_body],
      [flow.start_response.location + '/responses', 'POST', 'answer', flow.example_user_response],
    ]);
  });

  it('Миннауки видит запрос и связанный с ним ответ, Минфин получает решение', () => {
    const request = message(messages.request);
    if (request.type !== 'guarantee.request') throw new Error(request.type);
    const task: Task = {
      request_id: request.event_id, type: request.type, sender: request.sender, escalated: false,
      ...request.payload,
    };
    const view: ProcessView = {
      process_id: request.process_id, plan_id: request.plan_id, revision: request.revision,
      agency: state.agency, tasks: [task], conclusions: state.projects, status: results[0].status,
      busy: false, reason: null, started_at: request.created_at, knowledge_version: graph.version,
    };
    expect(mapStatus(view, false).next).toBe('minnauki');
    const waiting = [messages.request, messages.waiting].map(journal);
    expect(replyFor(deliveries(waiting, view.agency), view.agency, task)).toBeUndefined();
    const confirmed = [...waiting, journal(messages.response), journal(messages.allowed)];
    const reply = replyFor(deliveries(confirmed, view.agency), view.agency, task);
    expect(reply?.event.payload?.guaranteed).toBe(fact.values.guaranteed);
    expect(deliveries(confirmed, 'FINANCE').map((step) => step.event.event_id)).toEqual([messages.allowed]);
    expect(message(messages.denied).payload).toMatchObject({ decision: 'denied', rule_code: 'H04' });
  });

  it('сохраняет оба результата и объясняет ограничения из модели', () => {
    expect(results.map((r) => runLabel(r, true).tone)).toEqual(['warning', 'success']);
    for (const [i, result] of results.entries()) {
      const { run_id, status, effect, chosen, preliminary } = result;
      expect(flow.runs[i]).toMatchObject({ run_id, status, effect, chosen, preliminary });
    }
    const decision = results[1].evidence[0];
    expect(decision.paths[0]).toEqual([graph.root, ...graph.edges.map((e) => e.to)]);
    expect(message(decision.chain.at(-1)!).payload).toMatchObject({
      decision: decision.decision, rule_code: decision.decided_by,
    });
    expect(constraints.map(describeViolation)).toEqual([
      expect.stringContaining('Годовой лимит'), 'C и D нельзя выбрать вместе',
    ]);
  });

  it('закрытое поле выходит за пределы схемы, журнал показывает только причину отказа', () => {
    expect(fixture.version).toBe(contract.properties.version.const);
    for (const event of [...events, forbidden]) {
      const schema = envelope.oneOf.find((s) => s.properties.type.const === event.type)?.properties.payload;
      if (!schema) throw new Error('Нет описания ' + event.type);
      expect(event.schema_version).toBe(fixture.version);
      expect(schema.additionalProperties).toBe(false);
      const extra = Object.keys(event.payload).filter((k) => !Object.hasOwn(schema.properties, k));
      expect(extra).toEqual(event === forbidden ? ['private_record'] : []);
    }
    const entry: JournalEntry = { ...fixture.rejected, at: forbidden.created_at, cursor: 'blocked' };
    expect(deliveries([entry], forbidden.recipient)).toEqual([]);
    expect(describeEntry(entry)).toMatchObject({ tone: 'danger', text: expect.stringContaining('поле') });
    expect(JSON.stringify(describeEntry(entry))).not.toContain(forbidden.payload.private_record);
  });
});
