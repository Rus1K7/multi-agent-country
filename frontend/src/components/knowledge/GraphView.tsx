import { useLayoutEffect, useRef } from 'react';
import type { GraphView as Graph } from '../../api/knowledgeClient';
import { KINDS, NODE, codeOf, edgePath, placeNodes } from '../../lib/knowledge';

/** Место по краям для дуг и линий, обходящих крайние объекты. */
const EDGE = 26;

/** Схема окрестности объекта. Те же связи есть рядом списком. */
export function GraphView({
  graph,
  chain = false,
  onOpen,
}: {
  graph: Graph;
  /** Показана одна цепочка: выделяются все её связи. */
  chain?: boolean;
  onOpen: (id: string) => void;
}) {
  const placed = placeNodes(graph.nodes, graph.edges);
  const nodes = placed.nodes.map((node) => ({ ...node, x: node.x + 2, y: node.y + EDGE }));
  const width = placed.width + EDGE;
  const height = placed.height + EDGE * 2;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const viewport = useRef<HTMLDivElement>(null);
  const root = byId.get(graph.root);
  const x = root?.x;
  const y = root?.y;
  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box || x == null || y == null) return;
    const center = () => {
      box.scrollLeft = x + (NODE.width - box.clientWidth) / 2;
      box.scrollTop = y + (NODE.height - box.clientHeight) / 2;
    };
    center();
    const resize = new ResizeObserver(center);
    resize.observe(box);
    return () => resize.disconnect();
  }, [x, y, graph.root]);
  return (
    <div className="kg-scroll" ref={viewport} role="region" aria-label="Схема связей" tabIndex={0}>
      <div className="kg-canvas" style={{ width, height }}>
        <svg width={width} height={height} aria-hidden="true">
          {graph.edges.map((edge) => {
            const from = byId.get(edge.from);
            const to = byId.get(edge.to);
            if (!from || !to) return null;
            const main = chain || edge.from === graph.root || edge.to === graph.root;
            return (
              <path
                key={edge.id}
                d={edgePath(from, to, nodes)}
                className={`kg-edge ${main ? 'is-main' : ''}`}
              />
            );
          })}
        </svg>
        {nodes.map((node) => (
          <button
            key={node.id}
            type="button"
            className={`kg-node kg-node--${node.kind} ${node.id === graph.root ? 'is-root' : ''}`}
            style={{ left: node.x, top: node.y, width: NODE.width, height: NODE.height }}
            onClick={() => onOpen(node.id)}
            aria-current={node.id === graph.root ? 'true' : undefined}
            title={node.title}
          >
            <small>
              {KINDS[node.kind] ?? node.kind} {node.kind === 'agency' ? '' : codeOf(node.id)}
            </small>
            <span>{node.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
