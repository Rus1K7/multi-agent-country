import { useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { JournalEntry, ProcessView } from '../../api/exchangeClient';
import { deliveries } from '../../lib/dispatches';
import { mapStatus } from '../../lib/agentStatus';
import { planPath, seatPath } from '../../lib/workspace';
import { useSeat } from '../../pages/SeatShell';
import { DeskIcon, deskOf, deskColor } from '../DeskIdentity';
import { Button, Icon } from '../ui';
import { connections, positions } from './networkLayout';
import { shortName } from './atlasModel';
import { MapMessages } from './MapMessages';
import '../../network.css';

const approvals = ['kontrol', 'pravo', 'parlament', 'ministr'];
const role: Record<string, string> = {
  minfin: 'Отбор проектов',
  minzdrav: 'Охват пациентов',
  minnauki: 'Гарантия охвата',
  mintrud: 'Занятость и группы',
  minobr: 'Готовность и сроки',
  sud: 'Споры о поставках',
  sever: 'Сроки поставок',
  cb: 'Ключевая ставка',
  fond: 'Капитал фонда',
  kazna: 'Источники и платежи',
  yug: 'Доля региона',
  mchs: 'Резерв на ЧС',
  kontrol: 'Сверка расчёта',
  pravo: 'Согласование',
  parlament: 'Утверждение лимитов',
  ministr: 'Подпись росписи',
};
const subjects: Record<string, string> = {
  guarantee: 'Гарантия охвата',
  admission: 'Допуск проекта',
  source: 'Источники средств',
  overlap: 'Сверка групп',
  joint: 'Общая группа',
  acceptance: 'Итог приёмки',
  readiness: 'Готовность',
  rate: 'Ключевая ставка',
  fund: 'Капитал фонда',
  supply: 'Срок поставки',
  dispute: 'Сводка споров',
  cash: 'Деньги к сроку',
  emergency: 'Потери и резерв',
  subsidy: 'Субсидия',
  cofinancing: 'Доля региона',
};
function title(login: string) {
  const seat = deskOf(login)!;
  return login === 'ministr'
    ? 'Глава Минфина'
    : login === 'sud'
      ? 'Суддеп'
      : login === 'fond'
        ? 'Инвестфонд'
        : shortName(seat.agency);
}
type Props = { view: ProcessView; entries: JournalEntry[]; revised: boolean };
export function AgentNetwork({ view, entries, revised }: Props) {
  const { user, switchRole } = useSeat();
  const [params, setParams] = useSearchParams();
  const selected = deskOf(params.get('agent') ?? '')?.login;
  const detail = useRef<HTMLElement>(null);

  const status = mapStatus(view, revised);
  const process = view.process_id;
  const steps = useMemo(() => deliveries(entries, view.agency), [entries, view.agency]);
  const hub = 'minfin';
  const traffic = steps.filter((s) => s.peer !== 'SYSTEM');
  const outgoing = traffic.filter((s) => s.event.sender === view.agency).length;
  const personal = view.agency === 'FINANCE';
  const pick = (login?: string) => {
    const query = new URLSearchParams(params);
    query.set('stage', 'map');
    query.set('panel', 'network');
    if (login) query.set('agent', login);
    else query.delete('agent');
    setParams(query, { replace: true, preventScrollReset: true });
    if (window.matchMedia('(max-width: 1099px)').matches) {
      requestAnimationFrame(() => {
        const panel = detail.current;
        panel?.focus({ preventScroll: true });
        panel?.scrollIntoView({ block: 'start' });
      });
    }
  };
  const nodes = positions.map(([login, x, y]) => {
    const peer = deskOf(login)!.agency;
    const messages = traffic.filter((s) => s.peer === peer);
    const sent = messages.filter((s) => s.event.sender === view.agency).length;
    const topics = [...new Set(messages.map((step) => step.event.type.split('.')[0]))];
    return {
      login,
      x,
      y,
      topic: topics.length === 1 ? subjects[topics[0]] : undefined,
      sent,
      received: messages.length - sent,
    };
  });
  const links = connections.map((link) => {
    const { a, b } = link;
    const from = deskOf(a)!.agency === view.agency;
    const peer = from ? b : a;
    const stats = from || deskOf(b)!.agency === view.agency ? nodes.find((n) => n.login === peer) : undefined;
    const active = !!stats && (stats.received > 0 || stats.sent > 0);
    const pending =
      !!status.requester &&
      [a, b].includes(status.requester) &&
      !!status.next &&
      [a, b].includes(status.next);
    return {
      ...link,
      peer,
      forward: from ? stats?.sent : stats?.received,
      reverse: from ? stats?.received : stats?.sent,
      active,
      pending,
    };
  });
  const next = status.next && deskOf(status.next);
  const myTurn = next && next.login === user.login;
  const manual = view.runs?.at(-1)?.waiting_for.some((task) => task.kind === 'reserve_approval');
  const destination = view.tasks.length
    ? planPath(process, 'map', 'request')
    : view.status === 'execution'
      ? planPath(process, 'execute', 'payments')
      : view.approval?.next
        ? planPath(process, 'approve')
        : planPath(process, 'edit') + (manual ? '&edit=policy' : '');
  function node(login: string, topic?: string) {
    const seat = deskOf(login)!;
    const mine = user.login === login;
    const current = selected === login;
    const done = status.done.includes(login);
    const waiting = status.waiting.includes(login);
    const label = status.notes[login] ?? (login === 'minfin' ? role.minfin : (topic ?? role[login]));
    const figures = nodes.find((n) => n.login === login);
    const state = waiting ? 'needed' : status.requester === login ? 'requester' : done ? 'done' : '';
    return (
      <div
        key={login}
        data-agent={login}
        data-state={state}
        className={
          'net-seat' +
          (login === hub ? ' net-hub' : '') +
          (current ? ' inspected' : '') +
          (mine ? ' mine' : '')
        }
        style={deskColor(login)}
      >
        <button
          type="button"
          className="net-select"
          aria-controls="network-messages"
          aria-pressed={current}
          aria-label={seat.title + ' · ' + label}
          onClick={() => pick(current ? undefined : login)}
        >
          <DeskIcon login={login} />
          <span className="net-identity">
            <b>
              {title(login)}
              {mine && <span className="net-you"> · вы</span>}
            </b>
            <small>
              {done ? <Icon name="check" size={14} /> : waiting ? <Icon name="clock" size={14} /> : null}
              {label}
            </small>
            {figures && !!(figures.sent || figures.received) && (
              <span className="net-mobile-count">
                {figures.received > 0 && <span>Получено {figures.received}</span>}
                {figures.sent > 0 && <span>Отправлено {figures.sent}</span>}
              </span>
            )}
          </span>
          {login === hub && personal && (
            <span className="net-totals">
              {traffic.length - outgoing} получено · {outgoing} отправлено
            </span>
          )}
        </button>
        <Link
          to={seatPath(login, process)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={seat.title + ' в новой вкладке'}
        >
          <Icon name="external" size={16} />
        </Link>
      </div>
    );
  }
  return (
    <section className="network" aria-label="Общая карта агентов">
      <header className="net-head">
        <div role="status" className="net-headline">
          <Icon
            name={status.waiting.length ? 'clock' : view.status === 'execution' ? 'check' : 'layers'}
            size={20}
          />
          <h2>{status.headline}</h2>
        </div>
        {next && !myTurn && (
          <div className="handoff-links" style={deskColor(next.login)}>
            <Button size="sm" onClick={() => switchRole(next.login)}>
              {next.login === 'ministr' ? 'Открыть кабинет руководителя' : 'Открыть ' + next.title}{' '}
              <Icon name="arrow" size={16} />
            </Button>
            <Link
              to={seatPath(next.login, process)}
              target="_blank"
              rel="noopener noreferrer"
              className="seat-external"
              aria-label={next.title + ' в новой вкладке'}
            >
              В новой вкладке <Icon name="external" size={16} />
            </Link>
          </div>
        )}
        {myTurn && (
          <Link className="btn btn--primary btn--sm" to={destination}>
            {view.tasks.length
              ? 'Ответить на запрос'
              : view.status === 'execution'
                ? 'К платежам'
                : view.approval?.next
                  ? 'Принять решение'
                  : 'К условиям плана'}{' '}
            <Icon name="arrow" size={16} />
          </Link>
        )}
        {!next &&
          !view.busy &&
          !revised &&
          !!view.answered?.length &&
          user.login !== 'minfin' &&
          view.status === 'review' && (
            <Button onClick={() => switchRole('minfin')} size="sm">
              К результату Минфина <Icon name="arrow" size={16} />
            </Button>
          )}
        {!next && !view.answered?.length && view.runs?.length ? (
          <Link className="text-link" to={planPath(process, 'result')}>
            К расчёту <Icon name="arrow" size={16} />
          </Link>
        ) : null}
      </header>
      <div className="net-body">
        <div className="net-board" id="network-board">
          <div className="net-key">
            <span>
              <i />
              Сообщения {view.agency === 'FINANCE' ? 'Минфина' : 'вашего ведомства'}
            </span>
            <span>
              <i />
              Возможная связь
            </span>
            {links.some((l) => l.pending && !l.active) && (
              <span className="expects">
                <i />
                Ждут ответа
              </span>
            )}
          </div>
          <div className="net-field">
            <svg className="net-wires" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true">
              {links.map(({ a, b, path, active, pending }) => (
                <path
                  key={a + b}
                  vectorEffect="non-scaling-stroke"
                  d={path}
                  className={
                    (active ? 'real' : pending ? 'awaiting' : 'possible') +
                    (selected === a || selected === b ? ' traced' : '')
                  }
                />
              ))}
            </svg>
            {nodes.map(({ login, x, y, topic }) => (
              <div key={login} className="net-branch" style={{ left: x / 10 + '%', top: y / 6 + '%' }}>
                {node(login, topic)}
              </div>
            ))}
            {links.map(
              ({ a, b, peer, forward, reverse, x, y, upDown, active }) =>
                active && (
                  <button
                    type="button"
                    className={'net-count' + (upDown ? ' vertical' : '')}
                    aria-controls="network-messages"
                    key={a + b}
                    style={{ left: x / 10 + '%', top: y / 6 + '%' }}
                    aria-pressed={selected === peer}
                    aria-label={[
                      forward ? title(a) + ' → ' + title(b) + ' · ' + forward : '',
                      reverse ? title(b) + ' → ' + title(a) + ' · ' + reverse : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    onClick={() => pick(selected === peer ? undefined : peer)}
                  >
                    {!!forward && (
                      <span>
                        {forward}
                        <Icon name="arrow" size={16} />
                      </span>
                    )}
                    {!!reverse && (
                      <span className="reverse">
                        {reverse}
                        <Icon name="arrow" size={16} />
                      </span>
                    )}
                  </button>
                ),
            )}
          </div>
          <div className="net-route-title">Утверждение плана</div>
          <div className="net-route">{approvals.map((login) => node(login))}</div>
        </div>
        <aside ref={detail} id="network-messages" aria-label="Связи на карте" tabIndex={-1}>
          <MapMessages view={view} steps={steps} selected={selected} clear={() => pick()} />
        </aside>
      </div>
    </section>
  );
}
