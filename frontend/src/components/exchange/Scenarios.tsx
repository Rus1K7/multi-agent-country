import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { RunDetails, RunSummary, ProcessView } from '../../api/exchangeClient';
import {
  agencyName,
  isProject,
  subjectName,
  NEEDS,
  choiceText,
  conclusionText,
  needText,
  signed,
} from '../../lib/exchange';
import { Icon } from '../ui';
import { codeOf, pathText } from '../../lib/knowledge';
import { formatNumber } from '../../lib/money';

export const scenarios: Record<string, [string, string]> = {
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
        Проекты должны уложиться в лимит каждого сценария. Минфин выбирает набор с наибольшим эффектом в
        худшем случае. Выберите строку, чтобы сравнить бюджет с базовым.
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
          <dl aria-label="Статьи бюджета в миллионах">
            {Object.entries(changes).map(([key, title]) => {
              const amount = current[key as keyof typeof current];
              const base = budget?.S0?.[key as keyof typeof current];
              return (
                <div key={key}>
                  <dt>{title}, млн</dt>
                  <dd>
                    {base != null && Number(base) !== Number(amount) && <span>{formatNumber(base)} →</span>}
                    {formatNumber(amount)}
                  </dd>
                </div>
              );
            })}
          </dl>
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

type Decision = RunSummary['evidence'][number];

function topic(item: Decision) {
  if (item.kind === 'cash') return 'Касса по датам';
  if (['rate', 'fund', 'reserve', 'reserve_approval'].includes(item.kind)) return 'Бюджет';
  if (item.kind === 'joint_choice') return item.subject.split('+').join(' + ');
  return isProject(item.subject) ? 'Проект ' + item.subject : subjectName(item.subject);
}

function decisionTitle(item: Decision) {
  if (item.kind === 'cash') return subjectName(item.subject);
  if (item.kind === 'source') return 'Источник финансирования';
  if (!isProject(item.subject)) return needText(item);
  return NEEDS[item.kind] ?? needText(item);
}

function decisionResult(item: Decision) {
  if (item.kind === 'joint_choice' && item.decision === 'denied') return 'Вместе выбрать нельзя';
  if (item.kind === 'source' && item.decision === 'allowed') return 'Источник разрешён';
  if (item.kind === 'readiness' && item.decision === 'allowed') return 'Проект готов';
  if (item.kind === 'supply' && item.decision === 'allowed') return 'В срок';
  return conclusionText(item.kind, item.decision);
}

/** В сводке используются только основания, переданные текущему ведомству. */
export function Evidence({ run, view }: { run: RunSummary; view: ProcessView }) {
  const [selected, setSelected] = useState<string>();
  const [filter, setFilter] = useState('all');
  const denied = run.evidence.filter((item) => item.decision === 'denied');
  const chosen = run.evidence.filter((item) => run.chosen.includes(item.subject));
  const visible = filter === 'denied' ? denied : filter === 'chosen' ? chosen : run.evidence;
  const groups = new Map<string, Decision[]>();
  for (const item of visible) {
    const key = topic(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  const first = chosen[0] && topic(chosen[0]);
  const active =
    selected && groups.has(selected) ? selected : first && groups.has(first) ? first : [...groups.keys()][0];
  const items = groups.get(active) ?? [];
  if (!run.evidence.length)
    return (
      <section className="outcomes">
        <p>Для этого расчёта нет решений ведомств.</p>
      </section>
    );
  return (
    <section className="outcomes insights" aria-label="Основания расчёта">
      <div className="insights-head">
        <div>
          <h3>Что проверили ведомства</h3>
          <p>
            Расчёт № {run.number} · Решений {run.evidence.length} · Запретов {denied.length}
          </p>
        </div>
        <select
          aria-label="Фильтр решений"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            setSelected(undefined);
          }}
        >
          <option value="all">Все решения</option>
          {chosen.length > 0 && <option value="chosen">По выбранным проектам</option>}
          {denied.length > 0 && <option value="denied">Только запреты</option>}
        </select>
      </div>
      <div className="insights-body">
        <select
          className="insights-mobile"
          aria-label="Предмет проверки"
          value={active}
          onChange={(e) => setSelected(e.target.value)}
        >
          {[...groups].map(([group, members]) => (
            <option key={group} value={group}>
              {group} · {members.some((m) => m.decision === 'denied') ? 'Запрет' : members.length}
            </option>
          ))}
        </select>
        <nav className="insights-nav" aria-label="Предмет проверки">
          {[...groups].map(([group, members]) => (
            <button
              type="button"
              key={group}
              aria-pressed={group === active}
              onClick={() => setSelected(group)}
            >
              {group}
              {members.some((m) => m.decision === 'denied') ? (
                <span className="insights-denied">Запрет</span>
              ) : (
                <span>{members.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="insights-pane">
          <div className="insights-summary">
            <h4>{active}</h4>
            {items.some((m) => run.chosen.includes(m.subject)) && (
              <span className="insights-pick">В выбранном наборе</span>
            )}
          </div>
          {items.map((item) => {
            const nodes = item.paths.flat().filter((node) => node.startsWith('agency:'));
            const agencies = [...new Set(nodes.map((node) => agencyName(codeOf(node))))];
            return (
              <article className="insight-decision" key={item.kind + item.subject}>
                <div className="insight-outcome">
                  <div>
                    <h4>{decisionTitle(item)}</h4>
                    {agencies.length > 0 && <span>{agencies.join(', ')}</span>}
                  </div>
                  <strong className={item.decision === 'denied' ? 'insights-denied' : ''}>
                    {decisionResult(item)}
                  </strong>
                </div>
                <div className="insight-links">
                  <Link to={'/knowledge?rule=' + item.decided_by + '&at=' + view.started_at.slice(0, 10)}>
                    Правило {item.decided_by}
                    <Icon name="arrow" size={14} />
                  </Link>
                  {item.paths.map((path, index) => (
                    <Link
                      key={path.join()}
                      title={pathText(path)}
                      aria-label={'Открыть связи ' + pathText(path)}
                      to={
                        '/knowledge?path=' +
                        encodeURIComponent(path.join(',')) +
                        '&version=' +
                        view.knowledge_version
                      }
                    >
                      Открыть связи{item.paths.length > 1 ? ' № ' + (index + 1) : ''}
                    </Link>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
