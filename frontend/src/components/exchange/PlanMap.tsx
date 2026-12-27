import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { JournalEntry, ProcessView, RunSummary } from '../../api/exchangeClient';
import { agencyName, choiceText, conclusionText, needText, signed, STATUSES } from '../../lib/exchange';
import { deliveries, type Step } from '../../lib/dispatches';
import { DEMO_SEATS } from '../../lib/seats';
import { useSeat } from '../../pages/SeatShell';
import { Icon, Card, CardHead } from '../ui';
import { ScenarioIntro } from './Scenarios';
import { ApprovalRoute } from './Approval';

// Схема обязанностей учебного плана. Статус и результаты ниже берём только из текущего кабинета.
type Lane = { topic: string; from: string; to: string; request: string; answer?: string };
interface Branch {
  title: string;
  question: string;
  checks: string[];
  routes: Lane[];
  meaning: string;
}
const branches: Branch[] = [
  {
    title: 'Здоровье',
    question: 'Есть ли резерв на случай сбоя?',
    checks: ['admission'],
    routes: [
      {
        topic: 'guarantee',
        from: 'HEALTH',
        to: 'SCIENCE',
        request: 'Запрос охвата',
        answer: 'Гарантия и документ',
      },
      { topic: 'admission', from: 'HEALTH', to: 'FINANCE', request: 'Решение о допуске' },
      { topic: 'acceptance', from: 'SCIENCE', to: 'FINANCE', request: 'Итог приёмки' },
    ],
    meaning:
      'В проекте B Минздрав сравнивает гарантию с минимумом. Если охват ниже порога, Минфин исключает B из выбора. Даже при допуске B нужно уложиться в бюджет.',
  },
  {
    title: 'Источники средств',
    question: 'Можно ли потратить деньги на эти заявки?',
    checks: ['source', 'cofinancing'],
    routes: [
      {
        topic: 'source',
        from: 'FINANCE',
        to: 'TREASURY',
        request: 'Цель расходов',
        answer: 'Разрешение или отказ',
      },
      {
        topic: 'cofinancing',
        from: 'TREASURY',
        to: 'SOUTH',
        request: 'Если есть субсидия',
        answer: 'Подтверждение доли',
      },
    ],
    meaning:
      'Казначейство сверяет цели расходов по каждой заявке. Для субсидий с долей региона нужно также подтверждение софинансирования.',
  },
  {
    title: 'Готовность и поставки',
    question: 'Хватит ли мест и ресурсов? Успеет ли поставщик?',
    checks: ['readiness', 'supply', 'joint_choice'],
    routes: [
      { topic: 'supply', from: 'EDU', to: 'NORTH', request: 'При риске задержки', answer: 'Дата поставки' },
      { topic: 'overlap', from: 'EDU', to: 'LABOUR', request: 'Общая группа', answer: 'Есть ли пересечение' },
      { topic: 'readiness', from: 'LABOUR', to: 'FINANCE', request: 'Готовность к запуску' },
      { topic: 'joint', from: 'LABOUR', to: 'FINANCE', request: 'Совместный выбор C и D' },
      { topic: 'supply', from: 'EDU', to: 'FINANCE', request: 'Срок поставки' },
    ],
    meaning:
      'Если группы участников пересекаются, совместный выбор C и D может быть запрещён. По отдельности проекты по-прежнему проверяют на готовность.',
  },
  {
    title: 'Устойчивость бюджета',
    question: 'Сколько можно потратить при разных условиях?',
    checks: ['rate', 'cash', 'fund', 'reserve', 'reserve_approval'],
    routes: [
      { topic: 'rate', from: 'BANK', to: 'FINANCE', request: 'Ставка' },
      { topic: 'fund', from: 'FUND', to: 'FINANCE', request: 'Перевод из фонда' },
      { topic: 'emergency', from: 'EMERGENCY', to: 'FINANCE', request: 'Резерв на ЧС' },
      { topic: 'cash', from: 'TREASURY', to: 'FINANCE', request: 'Деньги к сроку' },
    ],
    meaning:
      'Минфин проверяет лимиты, сроки платежей и резервы. Сценарии описывают четыре возможных состояния экономики. Один набор должен пройти проверки во всех четырёх.',
  },
];
function RouteRow({ lane, steps, process }: { lane: Lane; steps: Step[]; process?: string }) {
  const { switchRole, user } = useSeat();
  const role = (code: string) => {
    const login = DEMO_SEATS.find((seat) => seat.agency === code)?.login;
    return (
      <button
        type="button"
        className="lane-role"
        disabled={!login || user.login === login}
        onClick={() => switchRole(login)}
      >
        {agencyName(code)}
        {user.login !== login ? <Icon name="external" size={13} /> : <small>Вы здесь</small>}
      </button>
    );
  };
  function line(label: string, back = false) {
    const from = back ? lane.to : lane.from;
    const to = back ? lane.from : lane.to;
    const matching = steps.filter(
      (s) => s.event.sender === from && s.event.recipient === to && s.event.type.startsWith(lane.topic + '.'),
    );
    const last = matching.at(-1);
    const content = (
      <span className={back ? 'incoming' : 'outgoing'}>
        {back && <Icon name="arrow" size={16} />}
        {label}
        {last && <b>{matching.length}</b>}
        {!back && <Icon name="arrow" size={16} />}
      </span>
    );
    return last && process ? (
      <Link
        to={'/exchange?section=agencies&process=' + process}
        state={{
          delivery: last.event.cursor,
          peer: last.peer,
          topic: lane.topic,
          label: lane.request,
          channel: from === last.peer ? 'in' : 'out',
        }}
        title={'Открыть последнее сообщение. ' + agencyName(from) + ' → ' + agencyName(to)}
      >
        {content}
      </Link>
    ) : (
      content
    );
  }
  return (
    <div className="lane">
      {role(lane.from)}
      <div>
        {line(lane.request)}
        {lane.answer && line(lane.answer, true)}
      </div>
      {role(lane.to)}
    </div>
  );
}
function branchItems(b: Branch, run?: RunSummary) {
  return {
    facts: run?.evidence.filter((e) => b.checks.includes(e.kind)) ?? [],
    needs: run?.waiting_for.filter((e) => b.checks.includes(e.kind)) ?? [],
  };
}
function Fork({ merge = false, focus }: { merge?: boolean; focus: number }) {
  return (
    <svg className="atlas-fork" viewBox="0 0 100 200" preserveAspectRatio="none" aria-hidden="true">
      {branches.map((b, i) => {
        const y = 25 + i * 50;
        return (
          <path
            key={b.title}
            className={focus === i ? 'chosen' : ''}
            vectorEffect="non-scaling-stroke"
            d={merge ? 'M0 ' + y + ' C55 ' + y + ' 45 100 100 100' : 'M0 100 C55 100 45 ' + y + ' 100 ' + y}
          />
        );
      })}
    </svg>
  );
}
export function PlanMap({ view, entries }: { view: ProcessView | null; entries: JournalEntry[] }) {
  const { user, switchRole } = useSeat();
  const run = view?.runs?.at(-1);
  const steps = view ? deliveries(entries, view.agency) : [];
  const topics = steps.filter((s) => s.event.type === 'source.request' && s.event.payload?.purpose);
  const purposes = new Map(topics.map((s) => [s.event.payload?.project_code, s.event.payload?.purpose]));
  const [selected, select] = useState<number | null>(null);
  const pending = branches.findIndex((b) => branchItems(b, run).needs.length);
  const focus = selected ?? (pending >= 0 ? pending : 0);
  const branch = branches[focus];
  const { facts, needs } = branchItems(branch, run);
  const next = view?.approval?.next;
  const target = (stage: string) =>
    '/exchange?section=plans' + (view ? '&process=' + view.process_id + '&stage=' + stage : '');
  const task = '/exchange' + (view ? '?process=' + view.process_id : '');
  const current = view?.tasks.length
    ? 'Нужен ваш ответ'
    : view?.approval?.actions.length
      ? 'Нужно ваше решение'
      : next
        ? 'Сейчас решает ' + (next.step === 'signature' ? 'руководитель Минфина' : agencyName(next.agency))
        : view
          ? STATUSES[view.status]?.label
          : 'Учебный пример';
  return (
    <>
      <Card className="atlas-board">
        <CardHead
          title={current}
          subtitle="Выберите одну из четырёх проверок в центре схемы. Ниже видно, кто задаёт вопрос и как ответ влияет на выбор."
          actions={
            <Link className="text-link" to={task}>
              К моим задачам →
            </Link>
          }
        />
        <div className="atlas-diagram">
          <Link to={target('edit')} className="atlas-bookend">
            <small>1 · Подготовка</small>
            <b>Минфин</b>
            <span>Заявки и бюджет</span>
            {purposes.size > 0 && (
              <div className="atlas-projects">
                {[...purposes].map(([key, title]) => (
                  <span key={key}>
                    <strong>{key}</strong> {title}
                  </span>
                ))}
              </div>
            )}
            <em>Условия плана →</em>
          </Link>
          <Fork focus={focus} />
          <div className="atlas-branches">
            {branches.map((b, i) => {
              const result = branchItems(b, run);
              const denied = result.facts.find((e) => e.decision === 'denied');
              return (
                <button type="button" key={b.title} onClick={() => select(i)} aria-pressed={i === focus}>
                  <b>{b.title}</b>
                  <span className={denied || result.needs.length ? 'attention' : ''}>
                    {result.needs.length
                      ? 'Ждём ответ'
                      : denied
                        ? denied.kind === 'joint_choice'
                          ? denied.subject + ' вместе нельзя'
                          : 'Запрет · ' + denied.subject
                        : result.facts.length
                          ? 'Решений · ' + result.facts.length
                          : i === focus
                            ? 'Выбрано'
                            : 'Разобрать'}
                  </span>
                </button>
              );
            })}
          </div>
          <Fork merge focus={focus} />
          <Link to={target('result')} className="atlas-bookend">
            <small>3 · Расчёт</small>
            <b>{run?.chosen.length ? choiceText(run.chosen, run.volumes) : 'Выбор проектов'}</b>
            <span>
              {run?.effect != null
                ? (run.preliminary ? 'Пока ' : 'Худший эффект ') + signed(run.effect) + ' млн'
                : 'Сравнение в 4 сценариях'}
            </span>
            <em>{view ? 'Как выбирают →' : 'К планам →'}</em>
          </Link>
        </div>
        <div className="atlas-explain">
          <div>
            <span className="atlas-eyebrow">2 · Проверки ведомств / {branch.title}</span>
            <h3>{branch.question}</h3>
            <p>{branch.meaning}</p>
            {!!needs.length && (
              <p className="attention">Ждём подтверждения — {needs.map(needText).join(', ')}.</p>
            )}
            {facts.length > 0 && (
              <div className="atlas-facts">
                {facts.map((e) => (
                  <span key={e.kind + e.subject} className={e.decision === 'denied' ? 'attention' : ''}>
                    {needText(e)} · {conclusionText(e.kind, e.decision)}
                  </span>
                ))}
              </div>
            )}
            {view && (
              <Link className="text-link" to={'/exchange?section=agencies&process=' + view.process_id}>
                Журнал моего ведомства →
              </Link>
            )}
          </div>
          <div className="atlas-lanes">
            {branch.routes.map((l) => (
              <RouteRow lane={l} key={l.request} steps={steps} process={view?.process_id} />
            ))}
            <small>
              Схема учебного примера. Нажмите на ведомство для входа. Число на стрелке открывает доступную
              переписку.
            </small>
          </div>
        </div>
      </Card>
      {!view && (
        <Card>
          <ScenarioIntro />
        </Card>
      )}
      <Card className="atlas-bottom">
        <CardHead
          title="4 · Утверждение"
          subtitle="Каждое ведомство принимает решение по очереди. При возврате Минфин исправляет план и снова запускает проверку."
          actions={
            view ? (
              <Link to={target(view.status === 'execution' ? 'execute' : 'approve')} className="text-link">
                {view.status === 'execution' ? 'К исполнению' : 'К решениям'} →
              </Link>
            ) : undefined
          }
        />
        <ApprovalRoute approval={view?.approval} />
        <p>
          <b>5 · Исполнение.</b> После открытия финансирования ведомства сообщают, что сделали и сколько
          потратили. Если факт расходится с планом, система запрашивает объяснение.
        </p>
        {!view && user.login !== 'minfin' && (
          <button type="button" className="text-link" onClick={() => switchRole('minfin')}>
            Начать с Минфина →
          </button>
        )}
      </Card>
    </>
  );
}
