import type { RunDetails, PortfolioVariant } from '../../api/exchangeClient';
import { formatNumber, parseDecimal } from '../../lib/money';

// Снимок хранит исходные числа в базовых ценах. Старые расчёты могут не содержать часть полей.
type Project = {
  hours?: number;
  cost?: Record<string, string>;
  income?: Record<string, string>;
  savings?: string;
  upfront?: string;
  volume?: { min: string; step: string; max: string } | null;
};
type Snapshot = { price_index?: string; discount_rate?: string; projects?: Record<string, Project> };

/** Разбор вкладов для показа. Итог и выбор набора всегда приходят с сервера. */
export function explainRun(run: RunDetails, scenario: string) {
  const source = run.snapshot as Snapshot;
  const index = parseDecimal(source.price_index);
  const factor = 1 + parseDecimal(source.discount_rate);
  const entries = run.chosen.map((code) => {
    const project = source.projects?.[code];
    const share = parseDecimal(run.volumes?.[code]?.share_pct ?? 100) / 100;
    const upfront = parseDecimal(project?.upfront ?? 0);
    const income = parseDecimal(project?.income?.[scenario]);
    const savings = parseDecimal(project?.savings);
    const prices = Object.values(project?.cost ?? {}).map(parseDecimal);
    const cost = parseDecimal(project?.cost?.[scenario]);
    const maximum = prices.length ? Math.max(...prices) + upfront : NaN;
    const effect = share * ((income + savings - cost / index) / factor - upfront);
    const hours = parseDecimal(project?.hours);
    const volume = project?.volume;
    let limit = '';
    if (volume && share < 1) {
      const step = parseDecimal(volume.step) / parseDecimal(volume.max);
      const next = share + step;
      const need = parseDecimal(run.hours) + step * hours;
      const amount = parseDecimal(run.reserve) + step * maximum;
      if (step > 0 && next <= 1 + 1e-9) {
        const note = 'При ' + formatNumber(next * 100) + ' % проекта ' + code + ' набор потребует ';
        if (need > Number(run.details.available_hours) + 1e-9)
          limit =
            note + formatNumber(need) + ' ч, а доступно ' + formatNumber(run.details.available_hours) + ' ч.';
        else if (amount > Number(run.details.common_limit) + 1e-9)
          limit =
            note +
            formatNumber(amount) +
            ' млн при лимите ' +
            formatNumber(run.details.common_limit) +
            ' млн.';
      }
    }
    const expression =
      '(' +
      formatNumber(income) +
      ' + ' +
      formatNumber(savings) +
      ' − ' +
      formatNumber(cost) +
      ' / ' +
      formatNumber(index) +
      ') / ' +
      formatNumber(factor);
    const net = upfront ? '(' + expression + ' − ' + formatNumber(upfront) + ')' : expression;
    return {
      code,
      percent: formatNumber(share * 100) + ' %',
      cost: formatNumber(maximum * share),
      hours: formatNumber(hours * share),
      effect,
      formula: share === 1 ? net : formatNumber(share) + ' × ' + net,
      limit,
    };
  });
  const expected = parseDecimal(run.details.effects?.[scenario]);
  const total = entries.reduce((sum, row) => sum + row.effect, 0);
  return {
    entries,
    canExplain: entries.length > 0 && index > 0 && factor > 0 && Math.abs(expected - total) < 0.005,
  };
}

export function isPicked(variant: PortfolioVariant, run: RunDetails) {
  return (
    variant.feasible &&
    variant.projects.length === run.chosen.length &&
    run.chosen.every((project) => variant.projects.includes(project))
  );
}

export function bestAlternative(run: RunDetails) {
  return run.details.variants
    ?.filter((v) => v.feasible && !isPicked(v, run))
    .sort((a, b) => Number(b.worst_effect) - Number(a.worst_effect))[0];
}
