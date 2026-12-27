// Координаты в поле 1000 × 600. Роли не перемещаются при смене кабинета.
// Первый столбец проверяет заявки, правый — бюджет, внизу — два региона.
export const positions: [login: string, x: number, y: number][] = [
  ['minfin', 520, 180],
  ['minzdrav', 164, 60],
  ['minnauki', 164, 180],
  ['mintrud', 164, 300],
  ['minobr', 164, 420],
  ['sud', 164, 540],
  ['cb', 876, 60],
  ['fond', 876, 190],
  ['mchs', 876, 305],
  ['kazna', 876, 476],
  ['sever', 520, 416],
  ['yug', 520, 540],
];

type Connection = { a: string; b: string; path: string; x: number; y: number; upDown?: boolean };
// Начало слева (для соседей на одной стороне — сверху). Путь задаёт геометрию,
// есть ли у него стрелки и в каком направлении, определяет журнал.
function vertical(a: string, b: string, y: number): Connection {
  return {
    a,
    b,
    x: 17,
    y,
    upDown: true,
    path:
      'M50 ' +
      (y - 44) +
      ' H32 Q17 ' +
      (y - 44) +
      ' 17 ' +
      (y - 20) +
      ' V' +
      (y + 20) +
      ' Q17 ' +
      (y + 44) +
      ' 32 ' +
      (y + 44) +
      ' H50',
  };
}

export const connections: Connection[] = [
  { a: 'minzdrav', b: 'minfin', x: 338, y: 70, path: 'M280 60 C366 60 345 118 410 118' },
  { a: 'minnauki', b: 'minfin', x: 339, y: 180, path: 'M280 180 H410' },
  { a: 'mintrud', b: 'minfin', x: 338, y: 274, path: 'M280 300 C356 300 346 230 410 230' },
  { a: 'minobr', b: 'minfin', x: 338, y: 365, path: 'M280 391 C335 391 364 311 410 269' },
  { a: 'minfin', b: 'cb', x: 702, y: 70, path: 'M630 118 C695 118 674 60 760 60' },
  { a: 'minfin', b: 'fond', x: 705, y: 186, path: 'M630 180 L760 190' },
  { a: 'minfin', b: 'mchs', x: 702, y: 278, path: 'M630 230 C694 230 684 305 760 305' },
  { a: 'minfin', b: 'kazna', x: 702, y: 374, path: 'M630 265 C684 265 670 441 760 441' },
  vertical('minzdrav', 'minnauki', 120),
  vertical('mintrud', 'minobr', 360),
  vertical('minobr', 'sud', 480),
  { a: 'minobr', b: 'sever', x: 338, y: 424, path: 'M280 420 L410 416' },
  { a: 'minobr', b: 'yug', x: 338, y: 522, path: 'M280 442 C348 442 330 540 410 540' },
  { a: 'sever', b: 'kazna', x: 702, y: 449, path: 'M630 416 C681 416 695 474 760 474' },
  { a: 'yug', b: 'kazna', x: 702, y: 531, path: 'M630 540 C720 540 702 508 760 508' },
];
