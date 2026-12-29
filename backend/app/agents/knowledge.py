"""Обход разрешённого снимка графа из PostgreSQL или учебного профиля."""
from itertools import combinations

# Риск -> проект -> показатель -> владелец показателя.
RISK_ROUTE = ("affects", "changes", "owned_by")


class Knowledge:
    def __init__(self, edges):
        self.edges = edges

    def _live(self, relation, version, actor):
        return [e for e in self.edges
                if e["relation"] == relation and actor in e["actors"] and e["since"] <= version
                and (e.get("until") is None or version < e["until"])]

    def _next(self, node, relation, version, actor):
        """Видимость проверяется на каждом шаге, а не после обхода."""
        return [e["to"] for e in self._live(relation, version, actor) if e["from"] == node]

    def affected(self, risk, version, actor="ROUTER"):
        """Пути [риск, проект, показатель, ведомство] для этой версии графа."""
        paths = [[f"risk:{risk}"]]
        for relation in RISK_ROUTE:
            paths = [path + [node] for path in paths
                     for node in self._next(path[-1], relation, version, actor)
                     if node not in path]
        return paths

    def resources(self, version, actor="ROUTER"):
        """(проект, ресурс, ведомство): у кого спросить, хватит ли мощности."""
        return [(_code(e["from"]), _code(e["to"]), _code(owner))
                for e in self._live("requires", version, actor)
                for owner in self._next(e["to"], "managed_by", version, actor)]

    def project_pairs(self, relation, version, actor="ROUTER"):
        """Направленные предшественники или по одной записи на несовместимую пару."""
        return [(_code(e["from"]), _code(e["to"])) for e in self._live(relation, version, actor)]

    def sources(self, project, version, actor="ROUTER"):
        """Пути [проект, источник, ведомство]: кто проверяет деньги проекта."""
        start = f"project:{project}"
        return [[start, source, owner] for source in self._next(start, "funded_by", version, actor)
                for owner in self._next(source, "controlled_by", version, actor)]

    def supplies(self, version, actor="ROUTER"):
        """Пути [проект, ресурс, территория, поставщик] с распорядителем и теми, кто ведёт статистику."""
        return [([e["from"], e["to"], place, supplier], _code(manager), _code(observer))
                for e in self._live("requires", version, actor)
                for manager in self._next(e["to"], "managed_by", version, actor)
                for place in self._next(e["to"], "supplied_from", version, actor)
                for supplier in self._next(place, "governed_by", version, actor)
                for observer in self._next(place, "observed_by", version, actor)]

    def deliveries(self, version, actor="ROUTER"):
        """(проект, показатель, ведомство): результат засчитывается после приёмки."""
        return [(_code(e["from"]), _code(e["to"]), _code(owner))
                for e in self._live("delivers", version, actor)
                for owner in self._next(e["to"], "owned_by", version, actor)]

    def controllers(self, source, version, actor="ROUTER"):
        return self.holders(f"source:{source}", version, actor)

    def holders(self, node, version, actor="ROUTER"):
        """Кто отвечает за источник денег или показатель: пути [объект, ведомство]."""
        relation = {"source": "controlled_by", "kpi": "owned_by"}[node.split(":", 1)[0]]
        return [[node, owner] for owner in self._next(node, relation, version, actor)]

    def shared_groups(self, version, actor="ROUTER"):
        """(группа, проект, проект, ведомство первого): возможен повторный учёт людей."""
        groups = {}
        for e in self._live("recruits", version, actor):
            groups.setdefault(e["to"], []).append(e["from"])
        return [(_code(group), _code(first), _code(second), _code(owner))
                for group, projects in groups.items()
                for first, second in combinations(sorted(projects), 2)
                for owner in self._next(first, "proposed_by", version, actor)]


def _code(node):
    return node.split(":", 1)[1]
