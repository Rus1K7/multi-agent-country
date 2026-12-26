"""Граф знаний в памяти. Те же связи и ответы, что в docs/architecture/graph_lab.sql;
реализация на PostgreSQL заменит этот класс, не меняя агентов."""

# Риск -> проект -> показатель -> владелец показателя.
RISK_ROUTE = ("affects", "changes", "owned_by")


class Knowledge:
    def __init__(self, edges):
        self.edges = edges

    def _next(self, node, relation, version, actor):
        """Видимость проверяется на каждом шаге, а не после обхода."""
        return [e["to"] for e in self.edges
                if e["from"] == node and e["relation"] == relation and actor in e["actors"]
                and e["since"] <= version and (e.get("until") is None or version < e["until"])]

    def affected(self, risk, version, actor="ROUTER"):
        """Пути [риск, проект, показатель, ведомство] для этой версии графа."""
        paths = [[f"risk:{risk}"]]
        for relation in RISK_ROUTE:
            paths = [path + [node] for path in paths
                     for node in self._next(path[-1], relation, version, actor)
                     if node not in path]
        return paths
