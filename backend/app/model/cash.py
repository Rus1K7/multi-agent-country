"""Нордгард. Сроки обязательных платежей: формулы (2)–(3а) и (14).

Строка реестра задаёт границы платежа на каждую дату. Все проверки идут по суммам
нарастающим итогом: деньги, пришедшие позже, раннюю выплату не обеспечивают.
"""
from collections import deque, namedtuple
from fractions import Fraction
from itertools import accumulate, product

ZERO = Fraction(0)

# low и high — границы платежа на дату, wish — заявка. У твёрдого графика все три равны.
Line = namedtuple("Line", "code total low high wish")


def fixed_line(code, amounts):
    return Line(code, sum(amounts, ZERO), amounts, amounts, amounts)


def least(line):
    """Сколько по строке нужно к каждой дате, если платить как можно позже.

    Это наименьший возможный итог сразу для всех дат, поэтому по нему и судят,
    хватает ли кассы."""
    done = accumulate(line.low)
    return [max(paid, line.total - sum(line.high[t + 1:], ZERO)) for t, paid in enumerate(done)]


def needs(lines, size):
    """Обязательная потребность всех строк нарастающим итогом."""
    rows = [least(line) for line in lines]
    return [sum((row[t] for row in rows), ZERO) for t in range(size)]


def first_gap(lines, limits):
    """(14) Первый непокрытый срок: (номер даты, нехватка, коды строк) или None.

    Очерёдность отказа не устанавливается: названы все строки, претендующие на эти деньги."""
    for t, (need, limit) in enumerate(zip(needs(lines, len(limits)), limits)):
        if need > limit:
            return t, need - limit, [line.code for line in lines if least(line)[t] > 0]
    return None


def schedule(lines, limits):
    """(3а) График, ближайший к заявкам. {код: [платежи]}; кассы должно хватать.

    Среди равных выбран меньший платёж в первой различающейся ячейке по дате и коду.
    Это поток наименьшей стоимости. Сумма за год постоянна: сколько денег сверх заявки
    на одних датах, столько же недостаёт на других, поэтому платным сделано только
    превышение, W за единицу. Каждая ячейка стоит ещё свою степень двойки, меньшую W:
    сумма отклонений важнее порядка ячеек, а ранняя ячейка важнее всех следующих."""
    size = len(limits)
    lines = sorted(lines, key=lambda line: line.code)
    left = list(limits)
    for line in lines:
        for t, paid in enumerate(accumulate(line.low)):
            left[t] -= paid
    if min(left, default=ZERO) < 0:
        raise ValueError("Кассы не хватает на обязательные суммы.")
    flexible = [line for line in lines if line.low != line.high]
    cells = size * len(flexible)
    away = 1 << cells
    start, finish = 0, 1 + len(flexible) + size
    graph = _Graph(finish + 1)
    parts = {}
    for i, line in enumerate(flexible):
        graph.add(start, 1 + i, line.total - sum(line.low, ZERO), 0)
        for t in range(size):
            order = 1 << (cells - 1 - (t * len(flexible) + i))
            parts[line.code, t] = [
                graph.add(1 + i, 1 + len(flexible) + t, line.wish[t] - line.low[t], order),
                graph.add(1 + i, 1 + len(flexible) + t, line.high[t] - line.wish[t], order + away)]
    for t in range(size):  # остаток срока переходит на следующий
        graph.add(1 + len(flexible) + t, 1 + len(flexible) + t + 1, left[t], 0)
    wanted = sum((line.total - sum(line.low, ZERO) for line in flexible), ZERO)
    if graph.send(start, finish) != wanted:
        raise ValueError("Кассы не хватает на обязательные суммы.")
    return {line.code: [line.low[t] + sum((graph.flow(e) for e in parts.get((line.code, t), [])), ZERO)
                        for t in range(size)] for line in lines}


def deviation(lines, plan):
    return sum((abs(paid - wish) for line in lines for paid, wish in zip(plan[line.code], line.wish)),
               ZERO)


def best_schedule(ways, limits):
    """(график, сумма сдвигов) или None. ways — разрешённые виды каждой строки реестра.

    Из нескольких разрешённых графиков одной работы берётся тот, что ближе к заявке."""
    best = None
    for lines in product(*ways):
        if first_gap(lines, limits):
            continue
        plan = schedule(lines, limits)
        cells = [plan[line.code][t] for t in range(len(limits))
                 for line in sorted(lines, key=lambda line: line.code)]
        key = (deviation(lines, plan), cells)
        if best is None or key < best[0]:
            best = key, plan
    return None if best is None else (best[1], best[0][0])


def payment_plan(payments, cost):
    """График всех строк, когда проектам нужна сумма cost. None, если кассы не хватает."""
    plans, moved = {}, ZERO
    for source in payments["sources"]:
        taken = [cost * Fraction(share) for share in source["projects"]]
        limits = [Fraction(limit) - part for limit, part in zip(source["limits"], taken)]
        found = best_schedule([[_read(row, way) for way in row["ways"]] for row in source["lines"]], limits)
        if found is None:
            return None
        plans.update(found[0])
        moved += found[1]
    return plans, moved


def _read(row, way):
    def numbers(values):
        return [Fraction(x) for x in values]
    return Line(row["code"], Fraction(row["total"]), numbers(way["low"]), numbers(way["high"]),
                numbers(row["wish"]))


class _Graph:
    """Поток наименьшей стоимости кратчайшими путями. Ёмкости — дроби, цены — целые."""

    def __init__(self, size):
        self.edges, self.out = [], [[] for _ in range(size)]

    def add(self, start, end, capacity, cost):
        self.out[start].append(len(self.edges))
        self.edges.append([end, capacity, cost])
        self.out[end].append(len(self.edges))
        self.edges.append([start, ZERO, -cost])
        return len(self.edges) - 2

    def flow(self, edge):
        return self.edges[edge ^ 1][1]

    def send(self, start, finish):
        total = ZERO
        while True:
            came = self._cheapest(start, finish)
            if came is None:
                return total
            path, node = [], finish
            while node != start:
                path.append(came[node])
                node = self.edges[came[node] ^ 1][0]
            amount = min(self.edges[e][1] for e in path)
            for e in path:
                self.edges[e][1] -= amount
                self.edges[e ^ 1][1] += amount
            total += amount

    def _cheapest(self, start, finish):
        price, came = {start: 0}, {}
        queue, waiting = deque([start]), {start}
        while queue:
            node = queue.popleft()
            waiting.discard(node)
            for e in self.out[node]:
                end, capacity, cost = self.edges[e]
                if capacity > 0 and (end not in price or price[node] + cost < price[end]):
                    price[end], came[end] = price[node] + cost, e
                    if end not in waiting:
                        waiting.add(end)
                        queue.append(end)
        return came if finish in price else None
