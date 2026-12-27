import { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { JournalEntry, ProcessView, RunSummary } from '../../api/exchangeClient';
import { agencyName, conclusionText, dayText, needText } from '../../lib/exchange';
import { deliveries, type Step } from '../../lib/dispatches';
import { DEMO_SEATS } from '../../lib/seats';
import { DeskIcon } from '../DeskIdentity';
import { useSeat } from '../../pages/SeatShell';
import { Icon, Card } from '../ui';
import { planPath, seatPath } from '../../lib/workspace';
import { branches, inspect, shortName, type Lane } from './atlasModel';
import '../../atlas.css';

const loginOf = (code: string) => DEMO_SEATS.find((seat) => seat.agency === code)?.login;

function Agency({ code, process }: { code: string; process?: string }) {
  const { user, switchRole } = useSeat();
  const login = loginOf(code);
  const title = agencyName(code);
  if (!login) return <span>{title}</span>;
  return (
    <div className="lane-role">
      {user.login === login ? (
        <span className="lane-here" title={title + ' · ваш кабинет'}>
          {shortName(code)} · вы
        </span>
      ) : (
        <button
          type="button"
          onClick={() => switchRole(login)}
          title={'Перейти в кабинет · ' + title}
          aria-label={'Кабинет в этой вкладке · ' + title}
        >
          {shortName(code)}
        </button>
      )}
      <Link
        to={seatPath(login, process)}
        target="_blank"
        rel="noopener noreferrer"
        title={title + ' в новой вкладке'}
        aria-label={title + ' в новой вкладке'}
      >
        <Icon name="external" size={16} />
      </Link>
    </div>
  );
}

function RouteRow({ lane, messages, process }: { lane: Lane; messages: Step[]; process?: string }) {
  function line(label: string, back = false) {
    const from = back ? lane.to : lane.from;
    const to = back ? lane.from : lane.to;
    const matching = messages.filter((s) => s.event.sender === from);
    const last = matching.at(-1);
    const caption = last?.event.type.endsWith('.unknown') ? 'Нет подтверждения' : label;
    const content = (
      <span className={back ? 'incoming' : 'outgoing'}>
        {back && <Icon name="arrow" size={16} />}
        {caption}
        {last && <b>{matching.length}</b>}
        {!back && <Icon name="arrow" size={16} />}
      </span>
    );
    return last && process ? (
      <Link
        to={planPath(process, 'map', 'log')}
        state={{
          delivery: last.event.cursor,
          peer: last.peer,
          topic: lane.topic,
          label: lane.request,
          channel: from === last.peer ? 'in' : 'out',
        }}
        aria-label={
          agencyName(from) +
          ' → ' +
          agencyName(to) +
          '. ' +
          caption +
          '. Сообщений в журнале ' +
          matching.length
        }
        title={'Открыть последнее сообщение. ' + agencyName(from) + ' → ' + agencyName(to)}
      >
        {content}
      </Link>
    ) : (
      content
    );
  }
  const hypotheticalPair = !messages.length && lane.answer;
  return (
    <div className="lane">
      <Agency code={lane.from} process={process} />
      <div className="lane-letters">
        {hypotheticalPair ? (
          <span className="outgoing both" title={lane.request + ' / ' + lane.answer}>
            <Icon name="arrow" size={16} />
            {lane.request}
            <Icon name="arrow" size={16} />
          </span>
        ) : (
          <>
            {line(lane.request)}
            {lane.answer && line(lane.answer, true)}
          </>
        )}
      </div>
      <Agency code={lane.to} process={process} />
    </div>
  );
}

function factText(fact: RunSummary['evidence'][number]) {
  const { kind, decision, subject } = fact;
  const allowed = decision === 'allowed';
  if (allowed || decision === 'denied') {
    switch (kind) {
      case 'admission':
        return 'Минздрав ' + (allowed ? 'допустил' : 'отклонил') + ' проект ' + subject;
      case 'source':
        return 'Проект ' + subject + ' · источник ' + (allowed ? 'разрешён' : 'не разрешён');
      case 'readiness':
        return 'Проект ' + subject + (allowed ? ' готов' : ' не готов') + ' к запуску';
      case 'supply':
        return 'Проект ' + subject + ' · срок поставки ' + (allowed ? 'подходит' : 'не подходит');
      case 'joint_choice':
        return subject.split('+').join(' и ') + (allowed ? ' можно' : ' нельзя') + ' выбрать вместе';
      case 'fund':
        return 'Перевод из фонда ' + (allowed ? 'разрешён' : 'не разрешён');
      case 'cash':
        if (subject.startsWith('CASH-'))
          return 'К ' + dayText(subject.slice(5)) + (allowed ? ' денег хватает' : ' денег не хватает');
    }
  }
  if (kind === 'rate' && decision === 'known') return 'Ключевая ставка подтверждена';
  if (kind === 'reserve' && decision === 'history') return 'Резерв рассчитан по истории потерь';
  return needText(fact) + ' · ' + conclusionText(kind, decision);
}

export function PlanMap({ view, entries }: { view: ProcessView | null; entries: JournalEntry[] }) {
  const { user } = useSeat();
  const process = view?.process_id;
  const run = view?.runs?.at(-1);
  const steps = view ? deliveries(entries, view.agency) : [];
  const checks = branches.map((b) => inspect(b, view, steps));
  const [selected, select] = useState<{ process?: string; index: number }>();
  const panel = useRef<HTMLDivElement>(null);
  const overview = useRef<HTMLDivElement>(null);
  const pending =
    checks.find((c) => c.task) ?? checks.find((c) => c.gap) ?? checks.find((c) => c.needs.length);
  const personal =
    checks.find((c) => c.answered) ??
    checks.find((c) => c.messageCount) ??
    checks.find((c) => c.branch.routes.some((r) => r.to === user.agency || r.from === user.agency));
  const active =
    selected && selected.process === process ? checks[selected.index] : (pending ?? personal ?? checks[0]);
  const { branch, facts, task, answered, routes } = active;
  const purposes = new Map(
    steps
      .filter((s) => s.event.type === 'source.request' && s.event.payload?.purpose)
      .map((s) => [s.event.payload!.project_code, s.event.payload!.purpose]),
  );
  const visible = routes.filter((r) => r.messages.length);
  const possible = routes.filter((r) => !r.messages.length);
  const requestLink =
    view &&
    (task || answered) &&
    !['returned', 'failed', 'superseded'].includes(view.status) &&
    !(view.plan_revision && view.plan_revision > view.revision);
  function show(index: number) {
    select({ process, index });
    if (window.matchMedia('(max-width: 1039px)').matches) panel.current?.focus();
  }
  function draw(group: typeof routes) {
    return group.map(({ lane, messages }) => (
      <RouteRow
        key={[lane.topic, lane.from, lane.to].join('-')}
        lane={lane}
        messages={messages}
        process={process}
      />
    ));
  }
  return (
    <Card className="atlas-board">
      <header className="atlas-head">
        <h2>Проверки агентов</h2>
        <p>Ведомства проверяют один план параллельно. Выберите проверку, чтобы увидеть сообщения.</p>
      </header>
      <div className="atlas-layout">
        <div className="atlas-overview" ref={overview} tabIndex={-1}>
          <div className="atlas-branches" role="group" aria-label="Выберите проверку">
            {checks.map((item, index) => (
              <button
                type="button"
                key={item.branch.title}
                onClick={() => show(index)}
                aria-pressed={active === item}
                aria-controls="atlas-explain"
              >
                <span className="atlas-agent">
                  <strong>{item.branch.title}</strong>
                  <span>
                    {item.branch.agents.map((code) => (
                      <span key={code}>
                        <DeskIcon login={loginOf(code)!} />
                        {shortName(code)}
                      </span>
                    ))}
                  </span>
                </span>
                <span className="atlas-verdict">
                  <strong className={item.result.warning ? 'attention' : ''}>{item.result.title}</strong>
                  <span>{item.result.detail}</span>
                </span>
                <Icon name="chevron" size={16} />
              </button>
            ))}
          </div>
          {purposes.size > 0 && (
            <div className="atlas-projects">
              {[...purposes].map(([key, title]) => (
                <span key={key}>
                  <b>{key}</b> {title}
                </span>
              ))}
            </div>
          )}
          {run && (
            <Link className="text-link atlas-scenarios" to={planPath(process ?? null, 'result')}>
              {run.gap ? 'К расчёту' : 'Как проверки повлияли на выбор проектов'}{' '}
              <Icon name="arrow" size={16} />
            </Link>
          )}
        </div>
        <div
          id="atlas-explain"
          className="atlas-explain"
          ref={panel}
          tabIndex={-1}
          aria-labelledby="atlas-topic"
        >
          <button type="button" className="atlas-back" onClick={() => overview.current?.focus()}>
            Ко всем проверкам
          </button>
          <h3 id="atlas-topic">{branch.question}</h3>
          <p>{branch.meaning}</p>
          {requestLink && (
            <Link className="text-link atlas-reply" to={planPath(view.process_id, 'map', 'request')}>
              {task ? 'Перейти к ответу' : 'Посмотреть свой ответ'} <Icon name="arrow" size={16} />
            </Link>
          )}
          <div className="atlas-lanes">
            {!!visible.length && (
              <>
                <h4>
                  Ваши сообщения <span>· стрелка с числом открывает журнал</span>
                </h4>
                {draw(visible)}
              </>
            )}
            {!!possible.length && (
              <>
                <h4>
                  Возможные связи <span>· переписка здесь не видна</span>
                </h4>
                {draw(possible)}
              </>
            )}
          </div>
          <p className="atlas-help">
            Нажмите на ведомство, чтобы сменить кабинет. <Icon name="external" size={16} /> — в новой вкладке
          </p>
          {!!facts.length && (
            <div className="atlas-facts">
              {facts.map((e) => (
                <span key={e.kind + e.subject} className={e.decision === 'denied' ? 'attention' : ''}>
                  {factText(e)} <small>{e.decided_by}</small>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
