import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { JournalEntry, ProcessView, RunSummary } from '../../api/exchangeClient';
import { agencyName, choiceText, conclusionText, dayText, needText, signed } from '../../lib/exchange';
import { deliveries, type Step } from '../../lib/dispatches';
import { formatNumber } from '../../lib/money';
import { DEMO_SEATS } from '../../lib/seats';
import { DeskIcon } from '../DeskIdentity';
import { useSeat } from '../../pages/SeatShell';
import { Icon, Card, CardHead, Button } from '../ui';
import { ScenarioIntro } from './Scenarios';
import { activeStage, NextAction } from './PlanGuide';
import { ApprovalRoute } from './Approval';
import '../../atlas.css';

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
    question: 'Сколько пациентов получат помощь при сбое?',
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
      'Миннауки сообщает, скольким пациентам гарантирована помощь. Если их меньше минимума, Минздрав отклоняет B. При допуске Минфин сравнивает B с другими заявками.',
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
      { topic: 'dispute', from: 'COURTS', to: 'EDU', request: 'Статистика споров' },
      { topic: 'readiness', from: 'EDU', to: 'FINANCE', request: 'Готовность к обучению' },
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
      'Минфин проверяет один и тот же набор проектов в четырёх сценариях экономики. Денег и резервов должно хватить в каждом из них. Выигрывает набор с лучшим результатом в худшем случае.',
  },
];

const shortNames: Record<string, string> = {
  TREASURY: 'Казна',
  COURTS: 'Суддеп',
  NORTH: 'Север',
  SOUTH: 'Юг',
  FUND: 'Фонд',
  BANK: 'ЦБ',
};

function RouteRow({ lane, steps, process }: { lane: Lane; steps: Step[]; process?: string }) {
  const { switchRole, user } = useSeat();
  const role = (code: string) => {
    const login = DEMO_SEATS.find((seat) => seat.agency === code)?.login;
    return (
      <button
        type="button"
        className="lane-role"
        title={user.login === login ? 'Ваш кабинет' : 'Открыть кабинет · ' + agencyName(code)}
        disabled={!login || user.login === login}
        onClick={() => switchRole(login)}
      >
        {login && user.login !== login && <DeskIcon login={login} />}
        <span className="lane-full">{agencyName(code)}</span>
        <span className="lane-short">{shortNames[code] ?? agencyName(code)}</span>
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
        to={'/exchange?section=agencies&process=' + process}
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

function branchNote({ facts, needs }: ReturnType<typeof branchItems>, local: boolean, participant: boolean) {
  if (local) return 'Нужен ваш ответ';
  if (needs.length) return 'Ждём ответ';
  const denied = facts.find((e) => e.decision === 'denied');
  if (denied)
    return denied.kind === 'joint_choice' ? denied.subject + ' вместе нельзя' : 'Отказ по ' + denied.subject;
  if (facts.length === 1 && facts[0].kind === 'admission' && facts[0].decision === 'allowed')
    return facts[0].subject + ' допущен';
  if (facts.length && facts.every((e) => e.kind === 'source' && e.decision === 'allowed'))
    return 'Все цели разрешены';
  const cash = facts.filter((e) => e.kind === 'cash');
  if (cash.length && cash.every((e) => e.decision === 'allowed')) return 'Денег к срокам хватает';
  if (facts.length) return 'Решений · ' + facts.length;
  return participant ? 'Ваше ведомство' : 'Участники и связи';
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

// Цифры доступны только участникам соответствующего обмена.
// Миннауки видит свой ответ, а решение о допуске приходит в Минфин.
function Coverage({ steps }: { steps: Step[] }) {
  const payload = (type: string) =>
    steps.filter(({ event }) => event.type === type && event.payload?.project_code === 'B').at(-1)?.event
      .payload;
  const admission = payload('admission.decision');
  const request = payload('guarantee.request');
  const response = payload('guarantee.response');
  const minimum = admission?.minimum ?? request?.minimum;
  const guaranteed = admission?.guaranteed ?? response?.guaranteed;
  if (minimum == null || guaranteed == null) return null;
  const difference = Number(guaranteed) - Number(minimum);
  return (
    <div className={'atlas-coverage' + (difference < 0 ? ' shortfall' : '')}>
      <b>
        {formatNumber(guaranteed)} при минимуме {formatNumber(minimum)}
      </b>
      <span>
        {difference < 0
          ? 'Не хватает ' +
            formatNumber(-difference) +
            (new Intl.PluralRules('ru').select(-difference) === 'one' ? ' пациента' : ' пациентов')
          : 'Минимум соблюдён'}
      </span>
    </div>
  );
}

export function PlanMap({ view, entries }: { view: ProcessView | null; entries: JournalEntry[] }) {
  const { user, switchRole } = useSeat();
  const navigate = useNavigate();
  const run = view?.runs?.at(-1);
  const steps = view ? deliveries(entries, view.agency) : [];
  const topics = steps.filter((s) => s.event.type === 'source.request' && s.event.payload?.purpose);
  const purposes = new Map(topics.map((s) => [s.event.payload?.project_code, s.event.payload?.purpose]));
  const [selected, select] = useState<number | null>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const pending = branches.findIndex((b) => branchItems(b, run).needs.length);
  const personal = branches.findIndex((b) =>
    b.routes.some((l) => l.to === user.agency || l.from === user.agency),
  );
  const focus = selected ?? (pending >= 0 ? pending : Math.max(0, personal));
  const branch = branches[focus];
  const { facts, needs } = branchItems(branch, run);
  const target = (stage: string) =>
    '/exchange?section=plans' + (view ? '&process=' + view.process_id + '&stage=' + stage : '');
  const open = (stage: string) => navigate(target(stage));
  const next = view?.approval?.next;
  const journey = [
    ['edit', 'Подготовка', 'Заявки и бюджет'],
    ['map', 'Проверки', '4 направления'],
    [
      'result',
      'Расчёт',
      run?.chosen.length
        ? (run.preliminary ? 'Пока ' : 'Выбор ') +
          choiceText(run.chosen, run.volumes) +
          (run.effect != null ? ' · ' + signed(run.effect) + ' млн' : '')
        : '4 сценария',
    ],
    [
      'approve',
      'Утверждение',
      next ? (next.step === 'signature' ? 'Руководитель Минфина' : agencyName(next.agency)) : '5 решений',
    ],
    ['execute', 'Исполнение', 'Платежи и отчёты'],
  ];
  const current =
    view && view.status !== 'failed' ? journey.findIndex(([stage]) => stage === activeStage(view)) : -1;
  const task = view?.tasks[0];
  const action = view?.approval?.actions.length;
  return (
    <>
      {view ? (
        task || action ? (
          <section className="ng-action">
            <div>
              <h2>
                {task
                  ? agencyName(task.sender) + ' ждёт ваш ответ по проекту ' + task.project_code
                  : 'Сейчас решение за вами'}
              </h2>
              <p>
                {task
                  ? 'Откройте запрос и отправьте сведения от своего ведомства.'
                  : 'Проверьте расчёт, чтобы одобрить план или вернуть его с комментарием.'}
              </p>
            </div>
            <Button
              onClick={() => (task ? navigate('/exchange?process=' + view.process_id) : open('approve'))}
            >
              {task ? 'Ответить на запрос' : 'Принять решение'} <Icon name="arrow" />
            </Button>
          </section>
        ) : (
          <NextAction view={view} user={user} open={open} />
        )
      ) : (
        <section className="ng-action">
          <div>
            <h2>Как проходит учебный план</h2>
            <p>
              Откройте проверку, чтобы увидеть участников. После запуска появятся сообщения вашего ведомства.
            </p>
          </div>
          {user.actions.includes('start_process') ? (
            <Button onClick={() => navigate('/exchange')}>
              К созданию плана <Icon name="arrow" />
            </Button>
          ) : (
            <Button onClick={() => switchRole('minfin')}>
              Начать с Минфина <Icon name="arrow" />
            </Button>
          )}
        </section>
      )}
      <Card className="atlas-board">
        <nav className="atlas-journey" aria-label="Маршрут плана">
          {journey.map(([stage, title, subtitle], i) => (
            <button
              type="button"
              key={stage}
              className={stage === 'edit' || stage === 'result' ? 'atlas-bookend' : ''}
              aria-current={current === i ? 'step' : undefined}
              data-passed={i < current}
              onClick={() => {
                if (!view && stage !== 'map' && stage !== 'edit') {
                  document
                    .getElementById(stage === 'result' ? 'atlas-scenarios' : 'atlas-approval')
                    ?.scrollIntoView({ block: 'center' });
                  return;
                }
                if (stage !== 'map') return open(stage);
                selectedButton.current?.focus({ preventScroll: true });
                selectedButton.current?.scrollIntoView({ block: 'center' });
              }}
            >
              <span>{i < current ? <Icon name="check" size={16} /> : i + 1}</span>
              <b>{title}</b>
              <small>{subtitle}</small>
            </button>
          ))}
        </nav>
        {purposes.size > 0 && (
          <div className="atlas-projects">
            {[...purposes].map(([key, title]) => (
              <span key={key}>
                <b>{key}</b> {title}
              </span>
            ))}
          </div>
        )}
      </Card>
      <Card className="atlas-board">
        <header className="atlas-head">
          <h2>Проверки ведомств</h2>
          {view && (
            <Link className="text-link" to={'/exchange?section=agencies&process=' + view.process_id}>
              Журнал моего ведомства <Icon name="arrow" size={16} />
            </Link>
          )}
        </header>
        <div className="atlas-branches" role="group" aria-label="Выберите проверку">
          {branches.map((b, i) => {
            const result = branchItems(b, run);
            const denied = result.facts.some((e) => e.decision === 'denied');
            const local = !!task && b.routes.some((l) => task.type.startsWith(l.topic + '.'));
            const note = branchNote(result, local, i === personal);
            return (
              <button
                type="button"
                key={b.title}
                ref={i === focus ? selectedButton : null}
                onClick={() => select(i)}
                aria-pressed={i === focus}
                aria-controls="atlas-explain"
              >
                <b>{b.title}</b>
                <span className={denied || local || result.needs.length ? 'attention' : ''}>{note}</span>
              </button>
            );
          })}
        </div>
        <div className="atlas-explain" id="atlas-explain">
          <div>
            <h3>{branch.question}</h3>
            <p>{branch.meaning}</p>
            {focus === 0 && <Coverage steps={steps} />}
            {needs.length > 0 && (
              <p className="attention">Ждём подтверждения — {needs.map(needText).join(', ')}.</p>
            )}
            {facts.length > 0 && (
              <div className="atlas-facts">
                {facts.map((e) => (
                  <span key={e.kind + e.subject} className={e.decision === 'denied' ? 'attention' : ''}>
                    {factText(e)}
                  </span>
                ))}
              </div>
            )}
            {view && run && (
              <Link className="text-link atlas-scenarios" to={target('result')}>
                Сравнить 4 сценария <Icon name="arrow" size={15} />
              </Link>
            )}
          </div>
          <div className="atlas-lanes">
            {branch.routes.map((l) => (
              <RouteRow lane={l} key={l.request} steps={steps} process={view?.process_id} />
            ))}
            <small>
              Нажмите на ведомство, чтобы сменить кабинет.{' '}
              {view &&
                'Число на стрелке открывает сообщения. Пунктиром показаны связи без записей в вашем журнале.'}
            </small>
          </div>
        </div>
      </Card>
      {!view && (
        <Card id="atlas-scenarios">
          <ScenarioIntro />
        </Card>
      )}
      <Card className="atlas-bottom" id="atlas-approval">
        <CardHead
          title="Утверждение плана"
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
          <b>Исполнение.</b> После открытия финансирования ведомства сообщают, что сделали и сколько
          потратили. Если факт расходится с планом, система запрашивает объяснение.
        </p>
      </Card>
    </>
  );
}
