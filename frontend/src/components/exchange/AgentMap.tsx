import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { JournalEntry, ProcessView } from '../../api/exchangeClient';
import { concerns, deliveries, participants, type Step } from '../../lib/dispatches';
import { agencyName, fieldLabel, fieldValue, isProject, messageName, subjectName } from '../../lib/exchange';
import { DEMO_SEATS } from '../../lib/seats';
import { useSeat } from '../../pages/SeatShell';
import { Button, Icon } from '../ui';

function shortName(code: string) {
  const names: Record<string, string> = {
    SYSTEM: 'Система',
    COURTS: 'Суды',
    BANK: 'Центробанк',
    EMERGENCY: 'Служба ЧС',
    FUND: 'Инвестфонд',
    NORTH: 'Север',
    SOUTH: 'Юг',
  };
  return names[code] ?? agencyName(code);
}
function label(code: string) {
  return isProject(code) ? 'Проект ' + code : subjectName(code);
}

function Network({
  agency,
  pairs,
  current,
  onChoose,
  filter,
}: {
  agency: string;
  pairs: [string, number][];
  current: Step;
  onChoose: (agency: string) => void;
  filter: string;
}) {
  const cols = pairs.length > 1 ? 2 : 1;
  const rows = Math.ceil(pairs.length / cols);
  const height = Math.max(190, 72 * rows);
  const nodes = pairs.map(([code, total], i) => {
    const left = i % 2 === 0;
    const count = left ? rows : Math.floor(pairs.length / 2);
    const y = ((Math.floor(i / 2) + 0.5) * height) / count;
    const active = code === current.peer;
    const from = current.event.sender === code;
    const start = cols === 1 ? 38 : left ? 25 : 75;
    const end = cols === 1 ? 62 : left ? 38 : 62;
    const mid = (start + end) / 2;
    const path = from
      ? 'M' +
        start +
        ' ' +
        y +
        ' C' +
        mid +
        ' ' +
        y +
        ' ' +
        mid +
        ' ' +
        height / 2 +
        ' ' +
        end +
        ' ' +
        height / 2
      : 'M' +
        end +
        ' ' +
        height / 2 +
        ' C' +
        mid +
        ' ' +
        height / 2 +
        ' ' +
        mid +
        ' ' +
        y +
        ' ' +
        start +
        ' ' +
        y;
    return { code, total, y, left, active, path };
  });
  return (
    <div className={'flow-canvas' + (cols === 1 ? ' is-pair' : '')} style={{ height }}>
      <svg viewBox={'0 0 100 ' + height} preserveAspectRatio="none" aria-hidden="true">
        {nodes.map((node) => (
          <path key={node.code} className="flow-wire" d={node.path} vectorEffect="non-scaling-stroke" />
        ))}
        {nodes
          .filter((node) => node.active)
          .map((node) => (
            <g key={current.event.cursor} className="flow-active">
              <path
                d={node.path}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
              <path
                d={node.path}
                className="flow-route"
                fill="none"
                strokeWidth="3"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
        {nodes.map((node) => (
          <path
            key={'target-' + node.code}
            className="flow-hit"
            d={node.path}
            stroke="transparent"
            strokeWidth="15"
            fill="none"
            vectorEffect="non-scaling-stroke"
            onClick={() => onChoose(filter === node.code ? '' : node.code)}
          />
        ))}
      </svg>
      <button
        className="flow-core"
        onClick={() => onChoose('')}
        type="button"
        aria-label="Все связи моего ведомства"
      >
        <Icon name="layers" size={17} />
        {shortName(agency)}
      </button>
      {nodes.map(({ code, total, y, left, active }) => (
        <button
          type="button"
          key={code}
          style={{ top: (y / height) * 100 + '%' }}
          className={'flow-node ' + (left ? 'left' : 'right') + (active ? ' lit' : '')}
          aria-pressed={filter === code}
          aria-label={agencyName(code) + ', сообщений ' + total}
          onClick={() => onChoose(filter === code ? '' : code)}
        >
          <span>{shortName(code)}</span>
          <b>{total}</b>
          {active && (
            <i
              aria-hidden="true"
              className={(current.event.sender === code) === left ? 'to-right' : 'to-left'}
            >
              <Icon name="arrow" size={15} />
            </i>
          )}
        </button>
      ))}
    </div>
  );
}

function Letter({ step, view }: { step: Step; view: ProcessView }) {
  const { switchRole } = useSeat();
  const peer = DEMO_SEATS.find((seat) => seat.agency === step.peer);
  const e = step.event;
  const data = Object.entries(e.payload ?? {});
  const task = view.tasks.some((t) => t.request_id === e.event_id);
  return (
    <section className="flow-letter" aria-label="Выбранное сообщение">
      <div className="flow-letter-head">
        <span>{agencyName(e.sender)}</span>
        <Icon name="arrow" size={15} />
        <span>{agencyName(e.recipient)}</span>
      </div>
      <h3>{messageName(e.type).replace(/^./, (c) => c.toLocaleUpperCase('ru'))}</h3>
      <div className="flow-time">
        <time dateTime={e.at}>{new Date(e.at).toLocaleTimeString('ru-RU')}</time>
        {task ? ' · Нужен ваш ответ' : e.sender === view.agency ? ' · Отправлено' : ' · Получено'}
      </div>
      {data.length > 0 && (
        <dl className="flow-data">
          {data.map(([name, value]) => (
            <div key={name}>
              <dt>{name === 'project_code' && !isProject(String(value)) ? 'Предмет' : fieldLabel(name)}</dt>
              <dd>{fieldValue(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {step.rules.map((rule) => (
        <div className="flow-rule" key={rule.cursor}>
          <Link
            to={
              '/knowledge?rule=' + encodeURIComponent(rule.rule ?? '') + '&at=' + view.started_at.slice(0, 10)
            }
          >
            Правило {rule.rule} <Icon name="external" size={12} />
          </Link>
          <p>{rule.explanation}</p>
        </div>
      ))}
      {peer && peer.agency !== view.agency && (
        <Button size="sm" variant="secondary" onClick={() => switchRole(peer.login, e.cursor)}>
          <Icon name="refresh" size={14} />
          {e.sender === view.agency ? 'Открыть у получателя' : 'Открыть у отправителя'}
        </Button>
      )}
      <details className="flow-json">
        <summary>Запись журнала · JSON</summary>
        <pre>{JSON.stringify(e, null, 2)}</pre>
      </details>
    </section>
  );
}

/** Пауза управляет только чтением журнала, опрос процесса продолжается. */
export function AgentMap({ view, entries }: { view: ProcessView; entries: JournalEntry[] }) {
  const steps = useMemo(() => deliveries(entries, view.agency), [entries, view.agency]);
  const [project, setProject] = useState('');
  const [peer, setPeer] = useState('');
  const location = useLocation();
  const [anchor, setAnchor] = useState<string | null>(location.state?.delivery ?? null);
  const [playing, setPlaying] = useState(false);
  const projects = [
    ...new Set(
      steps
        .flatMap(({ event: e }) => [e.payload?.project_code, e.payload?.other_project])
        .filter((v): v is string => typeof v === 'string' && isProject(v)),
    ),
  ].sort();
  const subset = steps.filter((step) => concerns(step, project));
  const pairs = participants(subset);
  const list = subset.filter((step) => !peer || peer === step.peer);
  const at = list.findIndex((step) => step.event.cursor === anchor);
  const index = at < 0 ? list.length - 1 : at;
  const step = list[index];
  const next = list[index + 1]?.event.cursor;
  useEffect(() => {
    if (!playing) return;
    const id = window.setTimeout(() => {
      if (next) setAnchor(next);
      else setPlaying(false);
    }, 1750);
    return () => window.clearTimeout(id);
  }, [playing, next]);
  function seek(i: number) {
    setPlaying(false);
    setAnchor(list[i]?.event.cursor ?? null);
  }
  function choose(code: string) {
    setPeer(code);
    setAnchor(null);
    setPlaying(false);
  }
  function chooseProject(code: string) {
    setProject(code);
    // Сохраняем выбранную связь, если она есть и в новом проекте.
    choose(steps.some((step) => step.peer === peer && concerns(step, code)) ? peer : '');
  }
  function play() {
    if (!playing && index === list.length - 1) setAnchor(list[0].event.cursor);
    if (playing) setAnchor(step.event.cursor);
    setPlaying(!playing);
  }
  return (
    <section className="flow-panel card" aria-label="Карта агентов">
      <div className="flow-title">
        <div>
          <h2>Карта агентов</h2>
          <p>Выберите связь вашего ведомства. Числа показывают количество сообщений.</p>
        </div>
        {steps.length > 0 && (
          <div className="flow-filters">
            {projects.length > 0 && (
              <select
                aria-label="Проект на карте"
                value={project}
                onChange={(e) => chooseProject(e.target.value)}
              >
                <option value="">Все проекты</option>
                {projects.map((code) => (
                  <option key={code} value={code}>
                    {label(code)}
                  </option>
                ))}
              </select>
            )}
            <select aria-label="Участник обмена" value={peer} onChange={(e) => choose(e.target.value)}>
              <option value="">Все участники</option>
              {pairs.map(([code]) => (
                <option key={code} value={code}>
                  {agencyName(code)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {step ? (
        <div className="flow-content">
          <div className="flow-player">
            <div className="flow-controls">
              <div className="flow-track">
                <button
                  type="button"
                  disabled={index <= 0}
                  onClick={() => seek(index - 1)}
                  aria-label="Предыдущее сообщение"
                >
                  <Icon name="chevron" size={16} />
                </button>
                <button
                  type="button"
                  disabled={list.length < 2}
                  onClick={play}
                  aria-label={playing ? 'Пауза' : 'Воспроизвести сообщения'}
                  className="flow-play"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <path fill="currentColor" d={playing ? 'M3 2h4v12H3zm6 0h4v12H9z' : 'M3 2l11 6-11 6Z'} />
                  </svg>
                </button>
                <button
                  type="button"
                  disabled={index === list.length - 1}
                  onClick={() => seek(index + 1)}
                  aria-label="Следующее сообщение"
                >
                  <Icon name="chevron" size={16} />
                </button>
                <input
                  aria-label="Номер сообщения"
                  type="range"
                  min="1"
                  max={list.length}
                  value={index + 1}
                  disabled={list.length < 2}
                  onChange={(e) => seek(+e.target.value - 1)}
                />
                <output>
                  {index + 1} / {list.length}
                </output>
              </div>
              <div className="flow-caption">
                <label>
                  <select
                    aria-label="Перейти к сообщению"
                    value={index}
                    onChange={(e) => seek(+e.target.value)}
                  >
                    {list.map(({ event }, i) => (
                      <option key={event.cursor} value={i}>
                        {i + 1}. {agencyName(event.sender)} → {agencyName(event.recipient)} ·{' '}
                        {messageName(event.type)}
                        {event.payload?.project_code
                          ? ' · ' + subjectName(String(event.payload.project_code))
                          : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {anchor || playing ? (
                  <button type="button" onClick={() => seek(-1)}>
                    К последнему
                  </button>
                ) : (
                  <span>По порядку доставки</span>
                )}
              </div>
            </div>
            <Network agency={view.agency} pairs={pairs} current={step} onChoose={choose} filter={peer} />
          </div>
          <Letter step={step} view={view} />
        </div>
      ) : (
        <p className="flow-none">
          {view.busy
            ? 'Агенты обрабатывают запросы…'
            : 'В этом согласовании у вашего ведомства пока нет доставленных сообщений.'}
        </p>
      )}
    </section>
  );
}
