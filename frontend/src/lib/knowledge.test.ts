import { describe, expect, it } from 'vitest';
import type { GraphEdge, GraphNode } from '../api/knowledgeClient';
import { NODE, actionText, conditionText, edgePath, onlyPath, parseRefs, pathText, placeNodes } from './knowledge';

const node = (id: string): GraphNode => ({ id, kind: id.split(':')[0], title: id, attrs: {} });
const edge = (from: string, to: string): GraphEdge => ({
  id: 1, relation: 'r', from, to, since: 1, note: null, title: '', reverse_title: '',
});

describe('схема графа', () => {
  const nodes = ['agency:HEALTH', 'kpi:HEALTH01', 'project:A', 'project:B', 'risk:OUTAGE'].map(node);
  const edges = [edge('risk:OUTAGE', 'project:B'), edge('project:A', 'kpi:HEALTH01'),
    edge('project:B', 'kpi:HEALTH01'), edge('kpi:HEALTH01', 'agency:HEALTH')];

  it('ставит причину левее следствия и не накладывает объекты', () => {
    const { nodes: placed, width, height } = placeNodes(nodes, edges);
    const x = Object.fromEntries(placed.map((item) => [item.id, item.x]));
    expect(x['risk:OUTAGE']).toBeLessThan(x['project:B']);
    expect(x['project:B']).toBeLessThan(x['kpi:HEALTH01']);
    expect(x['kpi:HEALTH01']).toBeLessThan(x['agency:HEALTH']);
    expect(new Set(placed.map((item) => `${item.x}:${item.y}`)).size).toBe(placed.length);
    for (const item of placed) {
      expect(item.x + NODE.width).toBeLessThanOrEqual(width);
      expect(item.y + NODE.height).toBeLessThanOrEqual(height);
    }
  });

  it('рисует связь внутри столбца дугой', () => {
    const { nodes: placed } = placeNodes([node('project:A'), node('project:B')], []);
    expect(edgePath(placed[0], placed[1])).toMatch(new RegExp(`^M${NODE.width},`));
  });

  it('ведёт длинную связь мимо чужих объектов', () => {
    const { nodes: placed } = placeNodes(
      ['project:B', 'kpi:SCIENCE01', 'agency:SCIENCE'].map(node),
      [edge('project:B', 'kpi:SCIENCE01'), edge('kpi:SCIENCE01', 'agency:SCIENCE')],
    );
    const [project, kpi, agency] = ['project:B', 'kpi:SCIENCE01', 'agency:SCIENCE'].map(
      (id) => placed.find((item) => item.id === id)!,
    );
    const height = Number(/L[\d.-]+,([\d.-]+)/.exec(edgePath(project, agency, placed))![1]);
    expect(height < kpi.y || height > kpi.y + NODE.height).toBe(true);
  });

  it('оставляет только цепочку вопроса', () => {
    const view = onlyPath({ nodes, edges }, ['risk:OUTAGE', 'project:B', 'kpi:HEALTH01', 'agency:HEALTH']);
    expect(view.nodes.map((item) => item.id)).not.toContain('project:A');
    expect(view.edges).toHaveLength(3);
  });

  it('показывает путь словами', () => {
    expect(pathText(['risk:OUTAGE', 'project:B', 'kpi:HEALTH01', 'agency:HEALTH'])).toBe(
      'OUTAGE → B → HEALTH01 → Минздрав',
    );
  });
});

describe('карточка правила', () => {
  it('переводит условия и действия', () => {
    expect(conditionText({ op: 'gte', left: 'guaranteed', right: 'minimum' }))
      .toBe('Гарантировано не меньше, чем «Минимум»');
    expect(conditionText({ op: 'missing', field: 'guaranteed' })).toBe('Гарантировано: нет сведений');
    expect(actionText({ action: 'emit', type: 'admission.decision', recipient: 'FINANCE' }))
      .toBe('сообщить решение о допуске: Минфин');
    expect(conditionText({ op: 'share_over', part: 'disputes', whole: 'cases', right: 'dispute_threshold_pct' }))
      .toBe('доля «Споров о поставках» от «Всего дел» больше, чем «Порог споров, %»');
    expect(actionText({ action: 'emit', type: 'supply.request', recipient_from: 'supplier' }))
      .toBe('спросить о сроке поставки: по графу');
    expect(actionText({ action: 'derive', field: 'accepted_count', value: 0 }))
      .toBe('вывод «Засчитано после приёмки»: 0');
    expect(actionText({ action: 'recalculate' })).toBe('повторить отбор проектов');
  });

  it('разбирает ссылки и пропускает неполные строки', () => {
    expect(parseRefs('БК РФ, статья 38 | https://example.org/38\n\nбез ссылки')).toEqual([
      { title: 'БК РФ, статья 38', url: 'https://example.org/38' },
    ]);
  });
});
