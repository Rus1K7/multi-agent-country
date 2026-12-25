import type { Plan } from '../types';

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return Object.fromEntries(entries.map(([key, entryValue]) => [key, stableValue(entryValue)]));
  }
  return value;
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Хеш данных, влияющих на расчёт. Название плана, id и служебные поля
 * не должны делать результат устаревшим.
 */
export function planDataHash(plan: Plan): string {
  const { id: _id, name: _name, revision: _revision, updatedAt: _updatedAt, ...data } = plan;
  return hashString(stableStringify(data));
}

/**
 * Полный отпечаток сохранённого черновика. updatedAt исключён, а revision
 * входит: после сохранения отпечаток должен совпасть.
 */
export function planFingerprint(plan: Plan): string {
  const { updatedAt: _updatedAt, ...data } = plan;
  return hashString(stableStringify(data));
}
