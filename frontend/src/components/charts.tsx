import type { CashResult } from '../types';
import { formatDate } from '../lib/dates';
import { formatMoney, parseDecimal } from '../lib/money';

export function LimitBars({
  limits,
  scenarioCodes,
  highlightCode,
  title = 'Лимиты по сценариям',
}: {
  limits: Record<string, string>;
  scenarioCodes: string[];
  highlightCode?: string | null;
  title?: string;
}) {
  const entries = scenarioCodes.map((code) => ({
    code,
    value: limits[code] ?? '',
  }));
  const max = Math.max(
    1,
    ...entries.map((entry) => {
      const value = parseDecimal(entry.value);
      return Number.isFinite(value) ? value : 0;
    }),
  );
  return (
    <div className="limit-bars" role="group" aria-label={title}>
      {entries.map((entry) => {
        const value = parseDecimal(entry.value);
        const height = Number.isFinite(value) ? Math.max(4, (value / max) * 100) : 4;
        const isHighlight = entry.code === highlightCode;
        return (
          <div className="limit-bar" key={entry.code}>
            <div className="limit-bar-value">
              {entry.value ? formatMoney(entry.value, false) : '—'}
            </div>
            <div
              className={`limit-bar-track ${isHighlight ? 'limit-bar-track--highlight' : ''}`}
              role="img"
              aria-label={`${entry.code}: ${entry.value ? formatMoney(entry.value) : 'нет данных'}`}
            >
              <div className="limit-bar-fill" style={{ height: `${height}%` }} />
            </div>
            <div className="limit-bar-label">{entry.code}</div>
          </div>
        );
      })}
      <div className="chart-legend chart-legend--compact">
        <span>
          <i className="legend-dot legend-dot--teal" /> общий лимит
        </span>
        <span>
          <i className="legend-dot legend-dot--light" /> остальные сценарии
        </span>
      </div>
    </div>
  );
}

function linePath(points: Array<{ x: number; y: number }>): string {
  return points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(' ');
}

export function CashChart({
  cash,
  focusDate,
}: {
  cash: CashResult;
  focusDate?: string;
}) {
  const width = 760;
  const height = 280;
  const padding = { top: 24, right: 28, bottom: 48, left: 58 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const available = cash.cumulativeAvailable.map((value) => parseDecimal(value) || 0);
  const payments = cash.cumulativePayments.map((value) => parseDecimal(value) || 0);
  const maxValue = Math.max(1, ...available, ...payments);
  const niceMax = Math.ceil(maxValue / 50) * 50 || maxValue;
  const x = (index: number) =>
    padding.left +
    (cash.dates.length <= 1 ? plotWidth / 2 : (plotWidth * index) / (cash.dates.length - 1));
  const y = (value: number) => padding.top + plotHeight - (value / niceMax) * plotHeight;
  const availablePoints = available.map((value, index) => ({ x: x(index), y: y(value) }));
  const paymentPoints = payments.map((value, index) => ({ x: x(index), y: y(value) }));
  const ticks = [0, niceMax / 3, (niceMax * 2) / 3, niceMax].map((value) => Math.round(value));
  const gapIndex = focusDate ? cash.dates.indexOf(focusDate) : -1;
  const gapValue = cash.gap ? parseDecimal(cash.gap.gap) : NaN;

  return (
    <figure className="chart-figure">
      <figcaption className="chart-caption">
        <span className="chart-title">Кассовый календарь</span>
        <span className="chart-legend">
          <span>
            <i className="legend-line legend-line--teal" /> Доступно с начала года
          </span>
          <span>
            <i className="legend-line legend-line--navy" /> Платежи по плану
          </span>
        </span>
      </figcaption>
      <div className="chart-scroll">
        <svg
          className="cash-chart"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`График кассового календаря. Доступно: ${cash.dates
            .map((date, index) => `${formatDate(date)} — ${formatMoney(cash.cumulativeAvailable[index])}`)
            .join('; ')}. Платежи: ${cash.dates
            .map((date, index) => `${formatDate(date)} — ${formatMoney(cash.cumulativePayments[index])}`)
            .join('; ')}.`}
        >
          <rect
            x={padding.left}
            y={padding.top}
            width={plotWidth}
            height={plotHeight}
            rx="10"
            className="chart-plot"
          />
          {gapIndex >= 0 ? (
            <rect
              x={x(gapIndex) - 26}
              y={padding.top}
              width="52"
              height={plotHeight}
              className="chart-gap-band"
            />
          ) : null}
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={padding.left}
                x2={padding.left + plotWidth}
                y1={y(tick)}
                y2={y(tick)}
                className="chart-grid"
              />
              <text x={padding.left - 12} y={y(tick) + 4} textAnchor="end" className="chart-axis-text">
                {tick}
              </text>
            </g>
          ))}
          <path d={linePath(availablePoints)} className="chart-line chart-line--teal" />
          <path d={linePath(paymentPoints)} className="chart-line chart-line--navy" />
          {availablePoints.map((point, index) => (
            <g key={`available-${cash.dates[index]}`}>
              <circle cx={point.x} cy={point.y} r="5" className="chart-point chart-point--teal" />
            </g>
          ))}
          {paymentPoints.map((point, index) => (
            <g key={`payment-${cash.dates[index]}`}>
              <circle
                cx={point.x}
                cy={point.y}
                r="5"
                className={`chart-point chart-point--navy ${
                  index === gapIndex ? 'chart-point--danger' : ''
                }`}
              />
            </g>
          ))}
          {cash.dates.map((date, index) => (
            <text
              key={date}
              x={x(index)}
              y={height - 18}
              textAnchor="middle"
              className="chart-axis-text chart-axis-text--date"
            >
              {formatDate(date).slice(0, 5)}
            </text>
          ))}
          {gapIndex >= 0 && Number.isFinite(gapValue) ? (
            <g>
              <text
                x={x(gapIndex)}
                y={Math.max(16, y(payments[gapIndex]) - 16)}
                textAnchor="middle"
                className="chart-gap-label"
              >
                дефицит {formatMoney(gapValue)}
              </text>
            </g>
          ) : null}
          <text x={padding.left} y={height - 2} className="chart-axis-text chart-note">
            млн денежных единиц Нордгарда
          </text>
        </svg>
      </div>
    </figure>
  );
}
