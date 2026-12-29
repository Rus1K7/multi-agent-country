import { Link } from 'react-router-dom';
import type { ProcessView } from '../../api/exchangeClient';
import type { Step } from '../../lib/dispatches';
import { formatNumber, formatPct } from '../../lib/money';
import { pluralRu } from '../../lib/dates';
import { agencyName, dayText, isProject, messageName, STEPS } from '../../lib/exchange';
import { activeStage, planPath } from '../../lib/workspace';
import { useSeat } from '../../pages/SeatShell';
import { DeskIcon, deskOf } from '../DeskIdentity';
import { Icon } from '../ui';
import '../../map-messages.css';

type Props = {
  view: ProcessView;
  steps: Step[];
  selected?: string;
  clear: () => void;
};

type Dialog = {
  key: string;
  latest: Step;
  count: number;
  projects: Set<string>;
};

const labels: Record<string, string> = {
  'source.request': 'Цель расходов',
  'source.decision': 'Разрешение или отказ',
  'guarantee.response': 'Гарантия и документ',
  'admission.decision': 'Медицинский допуск',
  'readiness.decision': 'Готовность к запуску',
  'supply.decision': 'Срок поставки',
  'cash.decision': 'Деньги к сроку',
  'joint.decision': 'Совместный выбор',
  'dispute.statistics': 'Споры о поставках',
};

function caption(type: string) {
  return labels[type] ?? messageName(type).replace(/^./, (c) => c.toLocaleUpperCase('ru'));
}

function countTitle(n: number) {
  return n + ' ' + pluralRu(n, 'сообщение', 'сообщения', 'сообщений');
}

// Курсор последнего сообщения нужен для перехода в журнал. Повторный ответ остаётся в той же строке.
function conversations(steps: Step[]) {
  const groups = new Map<string, Dialog>();
  for (const step of steps) {
    const { sender, recipient, type, payload } = step.event;
    const key = [sender, recipient, type].join('/');
    const group = groups.get(key) ?? { key, latest: step, count: 0, projects: new Set<string>() };
    group.count++;
    group.latest = step;
    for (const code of [payload?.project_code, payload?.other_project]) {
      if (typeof code === 'string' && isProject(code)) group.projects.add(code);
    }
    groups.delete(key);
    groups.set(key, group);
  }
  return [...groups.values()].reverse();
}

// Решение показываем для одной доставки. В серии могло быть несколько разных ответов.
function summaryOf(group: Dialog) {
  const { type, payload: p } = group.latest.event;
  if (group.count === 1 && p) {
    const ok = p.decision === 'allowed';
    if (ok || p.decision === 'denied') {
      if (type === 'admission.decision')
        return 'Проект ' + p.project_code + (ok ? ' допущен' : ' не допущен');
      if (type === 'readiness.decision')
        return 'Проект ' + p.project_code + (ok ? ' готов к запуску' : ' не готов к запуску');
      if (type === 'joint.decision')
        return p.project_code + ' и ' + p.other_project + (ok ? ' можно' : ' нельзя') + ' выбрать вместе';
      if (type === 'fund.report') return ok ? 'Перевод из фонда разрешён' : 'Перевод из фонда запрещён';
      if (type === 'supply.decision')
        return p.project_code + (ok ? ' · поставка в срок' : ' · поставка опаздывает');
    }
    if (type === 'rate.report' && p.rate_pct != null) return 'Ключевая ставка · ' + formatPct(p.rate_pct);
    if (type === 'guarantee.request' && p.minimum != null)
      return p.project_code + ' · нужен охват от ' + formatNumber(p.minimum) + ' пациентов';
    if (type === 'supply.response' && typeof p.delivery_date === 'string')
      return p.project_code + ' · поставка ' + dayText(p.delivery_date);
  }
  return caption(type) + subject(group);
}

function subject(group: Dialog) {
  const { type, payload } = group.latest.event;
  const projects = [...group.projects];
  if (projects.length) return ' · ' + projects.join(type === 'joint.decision' ? ' + ' : ', ');
  if (type === 'cash.decision' && group.count === 1 && typeof payload?.date === 'string')
    return ' · ' + dayText(payload.date);
  return '';
}

function Conversation({ group, view }: { group: Dialog; view: ProcessView }) {
  const { event, peer } = group.latest;
  const title = caption(event.type);
  const summary = summaryOf(group);
  const channel = event.sender === view.agency ? 'out' : 'in';
  const route = agencyName(event.sender) + ' → ' + agencyName(event.recipient);
  return (
    <Link
      className="network-dialog"
      to={planPath(view.process_id, 'map', 'log')}
      state={{
        delivery: event.cursor,
        peer,
        channel,
        topic: event.type.split('.')[0],
        eventType: event.type,
        label: title,
      }}
      aria-label={route + '. ' + summary + '. ' + countTitle(group.count)}
    >
      <span className="network-route">
        <strong>{route}</strong>
        <span>{summary}</span>
      </span>
      <b>{group.count}</b>
      <Icon name="chevron" size={16} />
    </Link>
  );
}

// Ступени утверждения — действия людей. Не добавляем их в счётчик сообщений агентов.
const approvalStep: Record<string, string> = {
  kontrol: 'control',
  pravo: 'government',
  parlament: 'parliament',
  ministr: 'signature',
  kazna: 'financing',
};

function roleInfo(view: ProcessView, login: string) {
  const stage = approvalStep[login];
  const approval = view.approval;
  if (stage && approval) {
    const decision = approval.decisions.find(
      (d) => d.current && d.run_id === approval.run_id && d.step === stage,
    );
    const title = STEPS.find((s) => s.code === stage)?.title;
    if (decision && title) {
      return decision.verdict === 'returned' ? 'План возвращён на доработку' : title + ' · выполнено';
    }
    if (approval.next?.step === stage && title) return 'Сейчас · ' + title;
  }
  const run = view.runs?.at(-1);
  if (!view.busy && run && (login === 'minzdrav' || login === 'minnauki')) {
    if (
      view.status === 'waiting' &&
      run.next_action === 'wait_for_response' &&
      run.waiting_for.some((n) => n.kind === 'admission' && n.subject === 'B')
    )
      return 'Для допуска проекта B нужно подтвердить охват пациентов';
    const admission = run.evidence.find((e) => e.kind === 'admission' && e.subject === 'B');
    if (admission?.decision === 'allowed') return 'Минздрав допустил проект B';
    if (admission?.decision === 'denied') return 'Минздрав не допустил проект B';
  }
  if (
    login === 'mintrud' &&
    run?.evidence.some(
      (e) =>
        e.kind === 'joint_choice' && e.subject === 'C+D' && e.decision === 'denied' && e.decided_by === 'L01',
    )
  )
    return 'Минтруд запретил совмещать C и D из-за общей группы участников';
  return deskOf(login)?.role;
}

export function MapMessages({ view, steps, selected, clear }: Props) {
  const { user, switchRole } = useSeat();
  const role = selected ? deskOf(selected) : undefined;
  const own = role?.login === user.login;
  // Подпись руководителя и переписка агента Минфина относятся к одной agency, но это разные роли.
  const visible = steps.filter(({ event, peer }) => {
    if (user.agency !== view.agency || (event.sender !== view.agency && event.recipient !== view.agency))
      return false;
    if (!selected || own) return true;
    return role && role.login !== 'ministr' && (peer === role.agency || role.agency === view.agency);
  });
  const dialogs = conversations(visible);
  const system = dialogs.filter((d) => d.latest.peer === 'SYSTEM');
  const agents = dialogs.filter((d) => d.latest.peer !== 'SYSTEM');
  const agentCount = agents.reduce((n, d) => n + d.count, 0);
  // Приёмка и гарантия — разные сообщения. Сотрудник Минфина видит только свою часть.
  const run = view.runs?.at(-1);
  const waitingForCoverage =
    role?.login === 'minnauki' &&
    view.agency === 'FINANCE' &&
    !view.busy &&
    view.status === 'waiting' &&
    run?.next_action === 'wait_for_response' &&
    run.waiting_for.some((n) => n.kind === 'admission' && n.subject === 'B');
  const summary = roleInfo(view, role?.login ?? user.login);
  const list = (items: Dialog[]) =>
    items.map((group) => <Conversation group={group} view={view} key={group.key} />);
  return (
    <section className="network-messages" aria-label="Диалоги на карте">
      <header className="network-inbox-head">
        {role ? (
          <>
            <div className="network-inbox-title" aria-live="polite">
              <h3>
                <DeskIcon login={role.login} />
                {role.title}
              </h3>
              {own ? (
                <Link className="network-action" to={planPath(view.process_id, activeStage(view))}>
                  К текущему этапу
                </Link>
              ) : (
                <button className="network-action" type="button" onClick={() => switchRole(role.login)}>
                  Открыть кабинет
                </button>
              )}
            </div>
            <div className="network-inbox-meta">
              <button type="button" onClick={clear}>
                <Icon name="arrow" size={16} />
                Все диалоги
              </button>
              {agentCount > 0 && <span>{countTitle(agentCount)}</span>}
            </div>
          </>
        ) : (
          <div className="network-inbox-title">
            <h3>Сообщения агентов</h3>
            <Link to={planPath(view.process_id, 'map', 'log')}>
              Журнал <Icon name="chevron" size={16} />
            </Link>
          </div>
        )}
      </header>
      <div className="network-inbox-list" key={view.process_id + '/' + (selected ?? 'all')}>
        {waitingForCoverage && agents.length > 0 && (
          <p className="network-inbox-note">
            Гарантию по B получает Минздрав. В журнал Минфина поступит решение о допуске.
          </p>
        )}
        {agents.length === 0 && (
          <div className="network-inbox-empty">
            {summary && <strong>{summary}</strong>}
            <p>
              {role && !own
                ? 'Переписки с этим участником в вашем журнале нет.'
                : 'Сообщений между ведомствами в этом кабинете пока нет.'}
            </p>
            {view.approval && approvalStep[role?.login ?? user.login] && (
              <Link to={planPath(view.process_id, 'approve')}>
                Ход утверждения <Icon name="arrow" size={16} />
              </Link>
            )}
          </div>
        )}
        {list(agents)}
        {system.length > 0 && (
          <>
            <h4>Системные события</h4>
            {list(system)}
          </>
        )}
      </div>
    </section>
  );
}
