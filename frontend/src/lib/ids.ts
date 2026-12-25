let counter = 0;

export function makeId(prefix: string): string {
  counter += 1;
  const time = Date.now().toString(36);
  return `${prefix}-${time}-${counter.toString(36)}`;
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}
