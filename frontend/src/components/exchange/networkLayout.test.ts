import { expect, it } from 'vitest';
import { branches } from './atlasModel';
import { positions, connections } from './networkLayout';
import { DEMO_SEATS } from '../../lib/seats';

it('схема покрывает все пары участников проверки и не дублирует роли', () => {
  const pair = (a: string, b: string) => [a, b].sort().join('/');
  const logins = positions.map(([id]) => id);
  const agency = (id: string) => DEMO_SEATS.find((seat) => seat.login === id)!.agency;
  const pairs = connections.map(({ a, b }) => pair(agency(a), agency(b)));
  expect(new Set(pairs)).toEqual(
    new Set(branches.flatMap((branch) => branch.routes.map((r) => pair(r.from, r.to)))),
  );
  expect(new Set(pairs).size).toBe(pairs.length);
  expect(new Set(logins).size).toBe(logins.length);
  for (const { a, b } of connections) {
    expect(logins).toContain(a);
    expect(logins).toContain(b);
  }
});
