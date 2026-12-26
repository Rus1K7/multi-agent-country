"""Поиск лучшего объёма делением диапазона пополам, с доказательством.

Точка — номера шагов объёма. Ключ сравнивают как кортеж: меньше — лучше. Для каждой
коробки известна нижняя граница ключа всех её точек, и первой открывают самую
многообещающую. Когда граница не лучше найденной точки, перебор остальных не нужен.
"""
import heapq
from itertools import count


class Budget:
    """Общий предел числа коробок. Счёт шагов, а не секунд: ответ не зависит от компьютера."""

    def __init__(self, steps):
        self.left = steps

    def spend(self):
        self.left -= 1
        return self.left >= 0


def best_point(ranges, value, floor, budget):
    """(лучший ключ, точка, граница). Граница None означает, что лучшее доказано.

    value(point) — ключ или None, если точка недопустима. floor(low, high) — граница по
    коробке или None, если допустимых точек в ней быть не может."""
    order, heap, best = count(), [], (None, None)

    def push(low, high):
        limit = floor(low, high)
        if limit is not None and (best[0] is None or limit < best[0]):
            heapq.heappush(heap, (limit, next(order), low, high))

    push(tuple(r[0] for r in ranges), tuple(r[1] for r in ranges))
    while heap:
        limit, _, low, high = heapq.heappop(heap)
        if best[0] is not None and limit >= best[0]:
            break
        if low != high and not budget.spend():
            return (*best, limit)
        for point in {low, high}:  # углы коробки часто сразу дают хороший план
            key = value(point)
            if key is not None and (best[0] is None or key < best[0]):
                best = (key, point)
        if low == high:
            continue
        side = max(range(len(low)), key=lambda i: high[i] - low[i])
        middle = (low[side] + high[side]) // 2
        push(low, (*high[:side], middle, *high[side + 1:]))
        push((*low[:side], middle + 1, *low[side + 1:]), high)
    return (*best, None)


def most(gains, weights, spans, slack):
    """Наибольший прирост при ограниченном ресурсе, если объёмы можно дробить.

    Это ослабленная задача, поэтому ответ — верхняя граница для шагов целиком."""
    total = 0
    for gain, weight, span in sorted(
            (row for row in zip(gains, weights, spans) if row[0] > 0 and row[2] > 0),
            key=lambda row: (row[1] > 0, -row[0] / row[1] if row[1] > 0 else 0)):
        if weight > 0:
            span = min(span, slack / weight)
            slack -= span * weight
        total += gain * span
        if slack <= 0:
            slack = 0
    return total
