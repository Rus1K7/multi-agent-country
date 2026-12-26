import type { Condition, GraphEdge, GraphNode, RuleView } from '../api/knowledgeClient';
import { AGENCIES, fieldLabel, fieldValue } from './exchange';

export const KINDS: Record<string, string> = {
  goal: 'Цель',
  program: 'Программа',
  risk: 'Риск',
  project: 'Проект',
  kpi: 'Показатель',
  resource: 'Ресурс',
  group: 'Группа людей',
  source: 'Источник денег',
  agency: 'Ведомство',
  territory: 'Территория',
  norm: 'Норма',
};

/** Слева направо: ради чего — что делаем — на что влияет — кто отвечает — на каком основании. */
const COLUMN: Record<string, number> = {
  goal: 0,
  program: 1,
  risk: 1,
  project: 2,
  kpi: 3,
  resource: 3,
  group: 3,
  source: 3,
  agency: 4,
  territory: 4,
  norm: 5,
};

export const NODE = { width: 164, height: 70, gapX: 52, gapY: 14 };

export interface Placed extends GraphNode {
  x: number;
  y: number;
}

export function codeOf(node: string): string {
  return node.slice(node.indexOf(':') + 1);
}

/** «OUTAGE → B → HEALTH01 → Минздрав» */
export function pathText(path: string[]): string {
  return path
    .map((node) => (node.startsWith('agency:') ? (AGENCIES[codeOf(node)] ?? codeOf(node)) : codeOf(node)))
    .join(' → ');
}

/** Столбцы по смыслу объекта, порядок внутри столбца — ближе к своим соседям. */
export function placeNodes(nodes: GraphNode[], edges: GraphEdge[]): { nodes: Placed[]; width: number; height: number } {
  const used = [...new Set(nodes.map((node) => COLUMN[node.kind] ?? 3))].sort((a, b) => a - b);
  const columns = used.map((column) => nodes.filter((node) => (COLUMN[node.kind] ?? 3) === column));
  const row = new Map<string, number>();
  columns.forEach((column) => column.forEach((node, index) => row.set(node.id, index)));
  const neighbours = (node: string): number[] =>
    edges.flatMap((edge) => {
      if (edge.from === node) return [row.get(edge.to) ?? 0];
      return edge.to === node ? [row.get(edge.from) ?? 0] : [];
    });
  for (let sweep = 0; sweep < 3; sweep += 1) {
    for (const column of columns) {
      const weight = new Map(
        column.map((node) => {
          const near = neighbours(node.id);
          const mean = near.length ? near.reduce((sum, value) => sum + value, 0) / near.length : row.get(node.id)!;
          return [node.id, mean];
        }),
      );
      column.sort((left, right) => weight.get(left.id)! - weight.get(right.id)! || left.id.localeCompare(right.id));
      column.forEach((node, index) => row.set(node.id, index));
    }
  }
  const tallest = Math.max(1, ...columns.map((column) => column.length));
  const step = NODE.height + NODE.gapY;
  const height = tallest * step - NODE.gapY;
  const placed = columns.flatMap((column, columnIndex) => {
    const top = (height - (column.length * step - NODE.gapY)) / 2;
    return column.map((node, index) => ({
      ...node,
      x: columnIndex * (NODE.width + NODE.gapX),
      y: top + index * step,
    }));
  });
  return { nodes: placed, width: columns.length * (NODE.width + NODE.gapX) - NODE.gapX, height };
}

/** Ближайшая к y высота, на которой линия не заденет объекты между концами. */
function clearHeight(y: number, between: Placed[]): number {
  const free = (value: number) =>
    between.every((node) => value < node.y - 4 || value > node.y + NODE.height + 4);
  for (let shift = 0; shift < 2000; shift += 2) {
    if (free(y - shift)) return y - shift;
    if (free(y + shift)) return y + shift;
  }
  return y;
}

/** Линия между объектами: сбоку, внутри столбца — дугой, через столбец — в просвете между объектами. */
export function edgePath(from: Placed, to: Placed, all: Placed[] = []): string {
  if (from.x > to.x) return edgePath(to, from, all);
  const [y1, y2] = [from.y + NODE.height / 2, to.y + NODE.height / 2];
  const x1 = from.x + NODE.width;
  if (from.x === to.x) return `M${x1},${y1} C${x1 + 34},${y1} ${x1 + 34},${y2} ${x1},${y2}`;
  const x2 = to.x;
  const half = NODE.gapX / 2;
  const between = all.filter((node) => node.x > from.x && node.x < to.x);
  if (between.length === 0) return `M${x1},${y1} C${x1 + half},${y1} ${x2 - half},${y2} ${x2},${y2}`;
  const y = clearHeight((y1 + y2) / 2, between);
  return (
    `M${x1},${y1} C${x1 + half},${y1} ${x1 + half},${y} ${x1 + NODE.gapX},${y} ` +
    `L${x2 - NODE.gapX},${y} C${x2 - half},${y} ${x2 - half},${y2} ${x2},${y2}`
  );
}

const OPERATORS: Record<string, string> = {
  eq: 'равно',
  gte: 'не меньше, чем',
  lt: 'меньше, чем',
  gt: 'больше, чем',
  lte: 'не больше, чем',
  share_over: 'больше, чем',
  share_within: 'не больше, чем',
  in: 'есть в списке',
  not_in: 'нет в списке',
};

export function conditionText(condition: Condition): string {
  if (condition.part) {
    return (
      `доля «${fieldLabel(condition.part)}» от «${fieldLabel(condition.whole ?? '')}» ` +
      `${OPERATORS[condition.op]} «${fieldLabel(condition.right ?? '')}»`
    );
  }
  const subject = fieldLabel(condition.field ?? condition.left ?? '');
  if (condition.op === 'exists') return `${subject}: известно`;
  if (condition.op === 'missing') return `${subject}: нет сведений`;
  const other = condition.value !== undefined ? fieldValue(condition.value) : fieldLabel(condition.right ?? '');
  return `${subject} ${OPERATORS[condition.op] ?? condition.op} «${other}»`;
}

const ACTIONS: Record<string, string> = {
  'guarantee.request': 'запросить гарантию',
  'guarantee.response': 'ответить о гарантии',
  'guarantee.unknown': 'сообщить, что подтверждения нет',
  'admission.decision': 'сообщить решение о допуске',
  'source.request': 'запросить разрешение источника',
  'source.decision': 'сообщить решение по источнику',
  'source.unknown': 'сообщить, что перечня нет',
  'overlap.request': 'запросить проверку группы',
  'overlap.response': 'ответить о пересечении группы',
  'overlap.unknown': 'сообщить, что группа не сверена',
  'joint.decision': 'сообщить решение о совместном выборе',
  'readiness.decision': 'сообщить решение о готовности',
  'dispute.statistics': 'передать сводку споров',
  'supply.request': 'спросить о сроке поставки',
  'supply.response': 'сообщить срок поставки',
  'supply.unknown': 'сообщить, что срока нет',
  'supply.decision': 'сообщить решение о сроке поставки',
  'acceptance.report': 'сообщить итог приёмки',
  'cofinancing.request': 'спросить о доле региона',
  'cofinancing.response': 'подтвердить долю региона',
  'cofinancing.unknown': 'сообщить, что доля не подтверждена',
  'subsidy.decision': 'сообщить решение по субсидии',
  'fund.report': 'передать отчёт о капитале',
  'emergency.report': 'передать отчёт о потерях',
  'cash.decision': 'сообщить решение о деньгах к сроку',
  'rate.report': 'передать решение о ставке',
};

export function actionText(action: RuleView['actions'][number]): string {
  if (action.action === 'recalculate') return 'повторить отбор проектов';
  if (action.action === 'emit') {
    // Поставщика, регион и распорядителя правило не называет: их находит граф.
    const recipient = action.recipient ? (AGENCIES[action.recipient] ?? action.recipient) : 'по графу';
    return `${ACTIONS[action.type ?? ''] ?? action.type}: ${recipient}`;
  }
  const value = action.value === undefined ? '' : `: ${fieldValue(action.value)}`;
  return `вывод «${fieldLabel(action.field ?? '')}»${value}`;
}

/** Строки «Название | https://…» из поля ввода. */
export function parseRefs(text: string): Array<{ title: string; url: string }> {
  return text
    .split('\n')
    .map((line) => line.split('|').map((part) => part.trim()))
    .filter(([title, url]) => title && url)
    .map(([title, url]) => ({ title, url }));
}

/** Только цепочка, из-за которой задан вопрос: её объекты и связи между соседями. */
export function onlyPath<T extends { nodes: GraphNode[]; edges: GraphEdge[] }>(graph: T, path: string[]): T {
  const steps = new Set(path.slice(1).flatMap((node, index) => [`${path[index]} ${node}`, `${node} ${path[index]}`]));
  return {
    ...graph,
    nodes: graph.nodes.filter((node) => path.includes(node.id)),
    edges: graph.edges.filter((edge) => steps.has(`${edge.from} ${edge.to}`)),
  };
}
