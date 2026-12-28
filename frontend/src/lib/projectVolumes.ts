import type { ProjectVolume } from '../api/exchangeClient';
import { moneyFromText } from './facts';

type VolumePreview = {
  /** null — только целиком, undefined — исправьте поля. */
  value: ProjectVolume | null | undefined;
  values: number[];
  minError?: string;
  stepError?: string;
};

// API принимает проценты с точностью до шести знаков. Считаем шаги в целых миллионных.
const SCALE = 1_000_000;
const FULL = 100 * SCALE;

function percent(input: string): number | undefined {
  const text = moneyFromText(input);
  if (!text || Number(text) > 100) return undefined;
  return Math.round(Number(text) * SCALE);
}

/** Ограничение адаптера — не больше 1000 шагов. В модели ноль означает исключение проекта. */
export function projectVolumes(volume?: ProjectVolume | null): VolumePreview {
  if (!volume) return { value: null, values: [100] };
  const min = percent(volume.min_pct);
  const step = percent(volume.step_pct);
  const invalid = 'От 0 до 100 %. До 6 знаков после запятой.';
  const minError = min === undefined ? invalid : undefined;
  let stepError: string | undefined;
  if (step === undefined) stepError = 'Больше 0 и до 100 %. До 6 знаков после запятой.';
  else if (!step) stepError = 'Шаг должен быть больше 0.';
  else if (min !== undefined && step * 1000 < FULL - min) {
    const smallest = Math.ceil((FULL - min) / 1000) / SCALE;
    stepError = `Минимальный шаг — ${formatVolume(smallest)}. Допустимо до 1 000 шагов.`;
  }
  if (min === undefined || !step || stepError) return { value: undefined, values: [], minError, stepError };

  const values: number[] = [];
  for (let n = min || step; n <= FULL; n += step) values.push(n / SCALE);
  return { value: { min_pct: String(min / SCALE), step_pct: String(step / SCALE) }, values };
}

export function formatVolume(n: number) {
  return `${String(n).replace('.', ',')} %`;
}
