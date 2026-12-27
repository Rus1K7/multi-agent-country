import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { RunDetails, RunSummary, ProcessView } from '../../api/exchangeClient';
import { choiceText, conclusionText, needText, signed } from '../../lib/exchange';
import { pathText } from '../../lib/knowledge';
import { formatNumber } from '../../lib/money';

const scenarios: Record<string, [string, string]> = {
  S0: ['Базовый', 'Отправная точка. Ставка учитывает решения Центробанка.'],
  S1: ['Рост ставки', 'Проверяем, хватит ли денег при более дорогих кредитах.'],
  S2: ['Падение прибыли', 'Проверяем, как план выдержит сокращение налоговых доходов.'],
  S3: [
    'Дефицит капитала фонда',
    'Проверяем, сколько средств останется, если фонд ограничит перевод в бюджет.',
  ],
};

export function ScenarioIntro() {
  return (
    <section className="scenarios">
      <h3>Как выбирают проекты</h3>
      <p>
        Минфин проверяет каждый набор в четырёх вариантах экономики. Если денег или часов не хватает хотя бы в
        одном, набор не проходит. У каждого допустимого набора берут самый низкий эффект. Выигрывает набор, у
        которого этот минимум выше.
      </p>
      <div className="scenario-definitions">
        {Object.entries(scenarios).map(([code, [name, description]]) => (
          <div key={code}>
            <b>
              {code} · {name}
            </b>
            <p>{description}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
export function Scenarios({ run }: { run: RunDetails }) {
  const [selected, setSelected] = useState<string>();
  const budget = run.snapshot.budget;
  const effects = run.details.effects;
  const limits = budget ?? run.snapshot.scenarios;
  if (!limits) return <ScenarioIntro />;
  const codes = Object.keys(limits).sort();
  const active = selected ?? run.worst_scenario ?? codes[0];
  const current = budget?.[active];
  const values = codes.map((code) => Number(effects?.[code] ?? 0));
  const min = Math.min(0, ...values);
  const range = Math.max(0, ...values) - min || 1;
  const zero = (-min / range) * 100;
  const minimum = codes.filter((code) => Number(limits[code].limit) === Number(run.details.common_limit));
  const changes: Record<string, string> = {
    income: 'Доходы',
    fund: 'Перевод фонда',
    obligations: 'Обязательства',
    reserve: 'Резерв',
  };
  const name = choiceText(run.chosen, run.volumes);
  return (
    <section className="scenarios" aria-label="Сценарии расчёта">
      <h3>
        Как проверяли {name || 'наборы проектов'} <span>Расчёт № {run.number} · млн</span>
      </h3>
      <p>
        Это четыре варианта экономики для одного плана. Набор должен уложиться во все лимиты. Среди допустимых
        наборов Минфин сравнивает худшие результаты и выбирает наибольший. Длина полосы показывает величину
        эффекта. Нажмите на строку, чтобы увидеть, что изменилось в бюджете.
      </p>
      <div className="scenario-list">
        {codes.map((code) => {
          const effect = effects?.[code];
          return (
            <button type="button" key={code} aria-pressed={code === active} onClick={() => setSelected(code)}>
              <span>
                <b>{code}</b> {scenarios[code]?.[0]}
              </span>
              <span>
                Лимит <strong>{formatNumber(limits[code].limit)}</strong>
              </span>
              <span className="scenario-meter" aria-hidden="true">
                {effect != null && (
                  <i
                    style={{
                      marginLeft: Math.min(zero, ((Number(effect) - min) / range) * 100) + '%',
                      width: (Math.abs(Number(effect)) / range) * 100 + '%',
                      backgroundColor: Number(effect) < 0 ? 'var(--warning)' : undefined,
                    }}
                  />
                )}
              </span>
              <span>
                Эффект <strong>{effect == null ? '—' : signed(effect)}</strong>
              </span>
              <span>{run.worst_scenario === code ? 'Худший эффект' : ''}</span>
            </button>
          );
        })}
      </div>
      <div className="scenario-detail">
        <strong>
          {active} · {scenarios[active]?.[0]}
        </strong>{' '}
        {scenarios[active]?.[1]}
        {current && (
          <p>
            {Object.entries(changes)
              .map(([key, title]) => {
                const amount = current[key as keyof typeof current];
                const base = budget?.S0?.[key as keyof typeof current];
                return (
                  title +
                  ' ' +
                  (base && Number(base) !== Number(amount) ? formatNumber(base) + ' → ' : '') +
                  formatNumber(amount)
                );
              })
              .join(' · ')}{' '}
            млн{active !== 'S0' && budget?.S0 ? ' (изменения к S0)' : ''}.
          </p>
        )}
      </div>
      {minimum.length > 0 && (
        <p>
          Минимальный лимит — <b>{formatNumber(run.details.common_limit)} млн</b> ({minimum.join(', ')}).{' '}
          {run.effect != null && run.worst_scenario && (
            <>
              Оценка набора по худшему сценарию {run.worst_scenario} — <b>{signed(run.effect)} млн</b>.
            </>
          )}
        </p>
      )}
    </section>
  );
}

export function Evidence({ run, view }: { run: RunSummary; view: ProcessView }) {
  return (
    <section className="outcomes">
      <h3>Основания расчёта № {run.number}</h3>
      {run.evidence.map((item) => (
        <div className="outcome" key={item.kind + item.subject}>
          <b>{needText(item)}</b>
          <span className={item.decision === 'denied' ? 'attention' : ''}>
            {conclusionText(item.kind, item.decision)}
          </span>
          <Link to={'/knowledge?rule=' + item.decided_by + '&at=' + view.started_at.slice(0, 10)}>
            Правило {item.decided_by}
          </Link>
          <span>
            {item.paths.map((path) => (
              <Link
                className="story-path"
                key={path.join()}
                to={
                  '/knowledge?path=' +
                  encodeURIComponent(path.join(',')) +
                  '&version=' +
                  view.knowledge_version
                }
              >
                {pathText(path)}
              </Link>
            ))}
          </span>
        </div>
      ))}
    </section>
  );
}
