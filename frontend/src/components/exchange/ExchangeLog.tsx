import { useState, useMemo, useRef, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  agencyName,
  conclusionText,
  describeEntry,
  fieldLabel,
  fieldValue,
  isProject,
  messageName,
  subjectName,
} from '../../lib/exchange';
import { concerns, deliveries, participants, type Step } from '../../lib/dispatches';
import type { JournalEntry, ProcessView } from '../../api/exchangeClient';
import { DEMO_SEATS } from '../../lib/seats';
import { useSeat } from '../../pages/SeatShell';
import { Button, Icon, Card, CardHead, Modal } from '../ui';
import { DeskIcon } from '../DeskIdentity';
import { formatDateTime } from '../../lib/dates';
import '../../agency-inbox.css';

function Participant({ agency }: { agency: string }) {
  const seat = DEMO_SEATS.find((desk) => desk.agency === agency);
  return (
    <span className="message-party">
      {seat && <DeskIcon login={seat.login} />}
      {agencyName(agency)}
    </span>
  );
}

export function MessageRoute({ sender, recipient }: { sender: string; recipient: string }) {
  return (
    <span className="message-route">
      <Participant agency={sender} />
      <Icon name="arrow" size={16} />
      <Participant agency={recipient} />
    </span>
  );
}

export function brief(step: Step) {
  const e = step.event,
    p = e.payload ?? {};
  if (e.type === 'rate.report' && p.rate_pct != null)
    return 'Ключевая ставка — ' + fieldValue(p.rate_pct) + ' %.';
  if (e.type === 'cash.decision')
    return 'К сроку нужно ' + fieldValue(p.required) + ' млн, доступно ' + fieldValue(p.available) + ' млн.';
  if (e.type === 'source.decision')
    return (
      'Источник ' +
      p.source_code +
      (p.decision === 'allowed'
        ? ' разрешён для проекта '
        : p.decision === 'denied'
          ? ' запрещён для проекта '
          : ' проверяется для проекта ') +
      p.project_code +
      '.'
    );
  if (e.type === 'readiness.decision')
    return 'Необходимо ' + fieldValue(p.required) + ', подтверждено ' + fieldValue(p.confirmed) + '.';
  if (e.type === 'risk.detected' && p.risk_code === 'OUTAGE')
    return 'При сбое часть пациентов может остаться без наблюдения.';
  if (e.type === 'guarantee.request')
    return 'Нужна гарантия на случай сбоя. Минимальный охват — ' + fieldValue(p.minimum) + ' пациентов.';
  if (e.type === 'guarantee.unknown') return 'Подтверждения пока нет. Нужен ответ сотрудника Миннауки.';
  if (e.type === 'guarantee.response')
    return (
      'Подтверждён охват ' +
      fieldValue(p.guaranteed) +
      ' пациентов' +
      (p.evidence_code ? ' по документу ' + p.evidence_code : '') +
      '.'
    );
  if (e.type === 'admission.decision')
    return 'Проект ' + p.project_code + ' ' + fieldValue(p.decision) + ' по медицинским условиям.';
  if (e.type === 'source.request')
    return (
      'Нужно проверить, разрешено ли использовать источник ' + (p.source_code ?? '') + ' для этого проекта.'
    );
  if (e.type === 'joint.decision' && p.decision === 'denied')
    return 'Проекты ' + p.project_code + ' и ' + p.other_project + ' нельзя выбрать одновременно.';
  if (e.type === 'process.started')
    return 'Начинаем проверку заявок. Ведомства получают вопросы по своей части плана.';
  if (e.type === 'project.submitted')
    return 'Заявка поступила в Минфин. Следующий шаг — проверить её условия.';
  const useful = Object.entries(p).filter(
    ([key]) => !['territory', 'project_code', 'rule_code', 'unit'].includes(key),
  );
  return useful
    .slice(0, 2)
    .map(([k, v]) => fieldLabel(k) + ' — ' + fieldValue(v))
    .join(' · ');
}

function DataButton({ entry }: { entry: JournalEntry }) {
  const [show, setShow] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setShow(true)}>
        Данные JSON
      </Button>
      {show && (
        <Modal title="Запись журнала" onClose={() => setShow(false)}>
          <pre className="story-json">{JSON.stringify(entry, null, 2)}</pre>
        </Modal>
      )}
    </>
  );
}
function Letter({ step, view }: { step: Step; view: ProcessView }) {
  const { switchRole } = useSeat();
  const peer = DEMO_SEATS.find((seat) => seat.agency === step.peer);
  const e = step.event;
  const data = Object.entries(e.payload ?? {});
  const task = view.tasks.some((t) => t.request_id === e.event_id);
  return (
    <section className="flow-letter" aria-label="Выбранное сообщение" tabIndex={-1}>
      <div className="flow-letter-head">
        <MessageRoute sender={e.sender} recipient={e.recipient} />
      </div>
      <h3>
        {messageName(e.type).replace(/^./, (c) => c.toLocaleUpperCase('ru'))}
        {e.payload?.project_code && isProject(String(e.payload.project_code))
          ? ' · проект ' + e.payload.project_code
          : null}
      </h3>
      <div className="flow-time">
        <time dateTime={e.at}>{new Date(e.at).toLocaleTimeString('ru-RU')}</time>
        {e.sender === view.agency ? ' · Отправлено' : ' · Получено'}
      </div>
      <p className="story-brief">{brief(step)}</p>
      {step.rules.map((rule) => (
        <div className="flow-rule" key={rule.cursor}>
          <Link
            to={
              '/knowledge?rule=' + encodeURIComponent(rule.rule ?? '') + '&at=' + view.started_at.slice(0, 10)
            }
          >
            Правило {rule.rule} <Icon name="external" size={16} />
          </Link>
          <p>{rule.explanation?.replace(/\b(allowed|denied|unknown)\b/g, (code) => fieldValue(code))}</p>
        </div>
      ))}
      <div className="flow-actions">
        {task && (
          <Link
            className="btn btn--primary btn--sm"
            to={'/exchange?stage=map&panel=request&process=' + encodeURIComponent(view.process_id)}
            state={{ requestId: e.event_id }}
          >
            Ответить на запрос <Icon name="arrow" size={16} />
          </Link>
        )}
        {peer && peer.agency !== view.agency && (
          <Button size="sm" variant="secondary" onClick={() => switchRole(peer.login, e.cursor)}>
            <Icon name="refresh" size={16} />
            {e.sender === view.agency ? 'Открыть у получателя' : 'Открыть у отправителя'}
          </Button>
        )}
        <DataButton entry={e} />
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
    </section>
  );
}

type Channel = 'all' | 'messages' | 'in' | 'out' | 'system';
export function ExchangeLog({ view, entries }: { view: ProcessView; entries: JournalEntry[] }) {
  const location = useLocation();
  const [chosen, setChosen] = useState<string | null>(location.state?.delivery ?? null);
  const [filter, setChannel] = useState<Channel | null>(location.state?.channel ?? null);
  const [project, setProject] = useState('');
  const [peer, setPeer] = useState<string>(location.state?.peer ?? '');
  const [needle, setNeedle] = useState('');
  const [topic, setTopic] = useState<string>(location.state?.topic ?? '');
  const steps = useMemo(() => deliveries(entries, view.agency), [entries, view.agency]);
  const grouped = useMemo(() => {
    const linked = new Set(steps.flatMap((s) => s.rules.map((r) => r.cursor)));
    const byId = new Map(steps.map((s) => [s.event.cursor, s]));
    return entries
      .filter((e) => !linked.has(e.cursor) && (e.kind !== 'delivered' || byId.has(e.cursor)))
      .map((e) => {
        const step = byId.get(e.cursor);
        const eventText = describeEntry(e);
        const caption = step ? brief(step) : eventText.text;
        const direction = step ? (e.sender === view.agency ? 'out' : 'in') : 'system';
        const haystack = [
          agencyName(e.sender),
          agencyName(e.recipient),
          messageName(e.type),
          eventText.title,
          caption,
          e.rule,
          e.explanation,
          step?.rules.map((r) => r.rule + ' ' + r.explanation).join(' '),
          ...Object.values(e.payload ?? {}),
        ]
          .join(' ')
          .toLocaleLowerCase('ru');
        return { e, step, direction, caption, eventText, haystack };
      })
      .reverse();
  }, [entries, steps, view.agency]);
  const projects = [
    ...new Set(
      steps
        .flatMap(({ event: e }) => [e.payload?.project_code, e.payload?.other_project])
        .filter((v): v is string => typeof v === 'string' && isProject(v)),
    ),
  ].sort();
  const partners = participants(steps.filter((s) => concerns(s, project)));
  const hits = grouped.filter(
    (r) =>
      (!topic || r.e.type?.startsWith(topic + '.')) &&
      (!peer || peer === r.step?.peer) &&
      (!project || (r.step && concerns(r.step, project))) &&
      r.haystack.includes(needle.trim().toLocaleLowerCase('ru')),
  );
  const mixed = hits.some((r) => r.step) && hits.some((r) => !r.step);
  const channel = filter ?? (mixed && !needle && !chosen ? 'messages' : 'all');
  const matches = (key: Channel, direction: string) =>
    key === 'messages' ? direction !== 'system' : key === 'all' || direction === key;
  // Карта разделяет ответ и уведомление об отсутствии данных. Смена направления показывает
  // обратную часть той же темы, например запрос гарантии вместо полученного ответа.
  const matchesRow = (key: Channel, row: (typeof hits)[number]) =>
    matches(key, row.direction) &&
    (!topic ||
      !location.state?.eventType ||
      key !== location.state.channel ||
      row.e.type === location.state.eventType);
  const rows = hits.filter((r) => matchesRow(channel, r));
  const selected = rows.find((r) => r.e.cursor === chosen) ?? rows[0];
  const remembered = selected?.e.cursor === chosen;
  const listRef = useRef<HTMLDivElement>(null);
  function choose(cursor: string) {
    setChannel(channel);
    setChosen(cursor);
    if (window.matchMedia('(max-width: 720px)').matches) {
      requestAnimationFrame(() => {
        const detail = listRef.current?.nextElementSibling;
        if (detail instanceof HTMLElement) {
          detail.focus({ preventScroll: true });
          detail.scrollIntoView({ block: 'start' });
        }
      });
    }
  }
  useEffect(() => {
    if (!remembered || !listRef.current) return;
    const list = listRef.current;
    const item = list.querySelector<HTMLElement>('[aria-pressed=true]');
    if (
      item &&
      (item.offsetTop < list.scrollTop ||
        item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
    ) {
      list.scrollTop = item.offsetTop;
    }
  }, [remembered, chosen]);
  function reset() {
    setPeer('');
    setProject('');
    setNeedle('');
    setTopic('');
    setChannel('all');
    setChosen(null);
  }
  if (!entries.length)
    return (
      <Card>
        <CardHead
          title="Журнал обмена"
          subtitle={
            view.busy
              ? 'Первые сообщения появятся здесь автоматически.'
              : 'Личных сообщений в этом согласовании пока нет. Посмотреть связи можно в разделе «Схема обмена».'
          }
        />
      </Card>
    );
  return (
    <Card className="story-log">
      <CardHead title="Журнал обмена" subtitle={agencyName(view.agency) + ' · Сначала новые записи'} />
      <div className="story-tools">
        <input
          className="input"
          type="search"
          aria-label="Поиск по журналу"
          placeholder="Сообщение, документ или правило"
          value={needle}
          onChange={(e) => {
            setNeedle(e.target.value);
            if (channel === 'messages') setChannel(null);
            setChosen(null);
          }}
        />
        {projects.length > 0 && (
          <select
            aria-label="Проект в журнале"
            value={project}
            onChange={(e) => {
              const code = e.target.value;
              setProject(code);
              if (!steps.some((s) => s.peer === peer && concerns(s, code))) setPeer('');
              setChosen(null);
              if (channel === 'system' || channel === 'messages') setChannel('all');
            }}
          >
            <option value="">Все проекты</option>
            {projects.map((code) => (
              <option key={code} value={code}>
                Проект {code}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Участник обмена"
          value={peer}
          onChange={(e) => {
            setTopic('');
            setChannel('all');
            setPeer(e.target.value);
            setChosen(null);
          }}
        >
          <option value="">Все участники</option>
          {partners.map(([code, total]) => (
            <option key={code} value={code}>
              {agencyName(code)} · {total}
            </option>
          ))}
        </select>
        {topic && (
          <Button size="sm" variant="secondary" onClick={() => setTopic('')} aria-label="Убрать фильтр темы">
            {location.state?.label} ×
          </Button>
        )}
        {(topic || project || peer || needle || (filter && channel !== 'all' && channel !== 'messages')) && (
          <Button variant="ghost" size="sm" onClick={reset}>
            Сбросить
          </Button>
        )}
      </div>
      <nav className="story-channels" aria-label="Тип записи">
        {(
          [
            ['all', 'Все'],
            ['messages', 'Переписка'],
            ['in', 'Получено'],
            ['out', 'Отправлено'],
            ['system', 'Другие события'],
          ] as const
        ).map(([key, title]) => {
          if (key === 'messages' && !mixed && channel !== key) return null;
          const n = hits.filter((r) => matchesRow(key, r)).length;
          if (key === 'system' && !n && channel !== key) return null;
          return (
            <button
              type="button"
              key={key}
              aria-pressed={key === channel}
              disabled={!n}
              onClick={() => {
                setChannel(key);
                setChosen(null);
              }}
            >
              {title} <b>{n}</b>
            </button>
          );
        })}
      </nav>
      {selected ? (
        <div className="story-body">
          <div className="story-list" ref={listRef} aria-label="Записи журнала">
            {rows.map(({ e, step, direction, eventText, caption }) => {
              const code = e.payload?.project_code;
              return (
                <button
                  type="button"
                  key={e.cursor}
                  aria-pressed={selected.e.cursor === e.cursor}
                  className={'story-row ' + direction}
                  onClick={() => choose(e.cursor)}
                >
                  <span className="story-dir">
                    <Icon name={step ? 'arrow' : 'document'} size={16} />
                  </span>
                  <span>
                    <span className="story-top">
                      <span>{step ? agencyName(e.sender) + ' → ' + agencyName(e.recipient) : 'Событие'}</span>
                      <time dateTime={e.at}>{new Date(e.at).toLocaleTimeString('ru-RU')}</time>
                    </span>
                    <b>
                      {step ? messageName(e.type) : eventText.title}
                      {code
                        ? ' · ' + (isProject(String(code)) ? 'проект ' : '') + subjectName(String(code))
                        : ''}
                    </b>
                    {view.tasks.some((task) => task.request_id === e.event_id) && (
                      <small>Нужен ваш ответ</small>
                    )}
                    {caption && <span className="story-summary">{caption}</span>}
                    {step && step.rules.length > 0 && (
                      <small>{step.rules.map((r) => 'правило ' + r.rule).join(' · ')}</small>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          {selected.step ? (
            <Letter view={view} step={selected.step} />
          ) : (
            <section className="flow-letter" tabIndex={-1}>
              <span className="flow-time">{formatDateTime(selected.e.at)}</span>
              <h3>{selected.eventText.title}</h3>
              <p>{selected.caption}</p>
              {selected.e.rule && (
                <Link
                  className="text-link"
                  to={
                    '/knowledge?rule=' +
                    encodeURIComponent(selected.e.rule) +
                    '&at=' +
                    view.started_at.slice(0, 10)
                  }
                >
                  Правило {selected.e.rule}
                </Link>
              )}
              <DataButton entry={selected.e} />
            </section>
          )}
        </div>
      ) : (
        <p className="story-empty">
          По этим условиям записей нет.{' '}
          <button className="text-link" onClick={reset}>
            Показать весь журнал
          </button>
        </p>
      )}
    </Card>
  );
}

export function Conclusions({ view }: { view: ProcessView }) {
  const groups = Object.entries(view.conclusions);
  const [chosen, pick] = useState('');
  if (!groups.length) return <Card>У вашего ведомства пока нет выводов по этому плану.</Card>;
  const active = groups.some(([code]) => code === chosen) ? chosen : '';
  return (
    <Card className="outcomes">
      <CardHead
        title="Результаты проверок"
        subtitle="Действующие выводы вашего ведомства по каждой заявке. Нажмите на номер правила, чтобы увидеть условия."
      />
      <label className="conclusion-pick">
        Показать выводы
        <select className="input" value={active} onChange={(e) => pick(e.target.value)}>
          <option value="">Все заявки и условия</option>
          {groups.map(([code]) => (
            <option key={code} value={code}>
              {isProject(code) ? 'Проект ' + code : subjectName(code)}
            </option>
          ))}
        </select>
      </label>
      <div className="table-scroll">
        <table className="data-table result-grid">
          <thead>
            <tr>
              <th>Проект или условие</th>
              <th>Что проверяли</th>
              <th>Вывод</th>
              <th>Правило</th>
            </tr>
          </thead>
          <tbody>
            {groups
              .filter(([code]) => !active || active === code)
              .map(([code, fields]) =>
                Object.entries(fields).map(([key, row], i) => (
                  <tr key={code + '-' + key} className={i === 0 ? 'new-subject' : ''}>
                    {i === 0 && (
                      <th scope="rowgroup" rowSpan={Object.keys(fields).length}>
                        {isProject(code) ? 'Проект ' + code : subjectName(code)}
                      </th>
                    )}
                    <td>{fieldLabel(key)}</td>
                    <td className={row.value === 'denied' ? 'attention' : ''}>
                      <b>{conclusionText(key, row.value)}</b>
                    </td>
                    <td>
                      <Link
                        to={
                          '/knowledge?rule=' +
                          encodeURIComponent(row.rule) +
                          '&at=' +
                          view.started_at.slice(0, 10)
                        }
                      >
                        {row.rule} <Icon name="external" size={16} />
                      </Link>
                    </td>
                  </tr>
                )),
              )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
