import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { JournalEntry, ProcessView, RunSummary } from '../../api/exchangeClient';
import { agencyName, conclusionText, dayText, needText } from '../../lib/exchange';
import { deliveries, type Step } from '../../lib/dispatches';
import { formatNumber } from '../../lib/money';
import { DEMO_SEATS } from '../../lib/seats';
import { DeskIcon } from '../DeskIdentity';
import { useSeat } from '../../pages/SeatShell';
import { Icon, Card } from '../ui';
import { planPath } from '../../lib/workspace';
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
    meaning: 'Минздрав допустит проект B, если Миннауки подтвердит минимальный охват.',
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
      'Казначейство проверяет цель расходов. Если часть суммы платит регион, он подтверждает свою долю.',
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
    meaning: 'Если в проектах C и D участвуют одни и те же люди, выбрать оба проекта могут запретить.',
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
      'Денег должно хватить во всех четырёх сценариях. Минфин сравнивает худший результат каждого набора.',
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
  const { user } = useSeat();
  const run = view?.runs?.at(-1);
  const steps = view ? deliveries(entries, view.agency) : [];
  const topics = steps.filter((s) => s.event.type === 'source.request' && s.event.payload?.purpose);
  const purposes = new Map(topics.map((s) => [s.event.payload?.project_code, s.event.payload?.purpose]));
  const [selected, select] = useState<number | null>(null);

  const pending = branches.findIndex((b) => branchItems(b, run).needs.length);
  const personal = branches.findIndex((b) =>
    b.routes.some((l) => l.to === user.agency || l.from === user.agency),
  );
  const cashGap = run?.gap?.rule === 'alpha_cash';
  const focus = selected ?? (cashGap ? 3 : pending >= 0 ? pending : Math.max(0, personal));
  const branch = branches[focus];
  const { facts, needs } = branchItems(branch, run);
  const task = view?.tasks[0];
  return (
    <Card className="atlas-board">
      <header className="atlas-head">
        <h2>Проверки ведомств</h2>
      </header>
      <div className="atlas-branches" role="group" aria-label="Выберите проверку">
        {branches.map((b, i) => {
          const result = branchItems(b, run);
          const denied = result.facts.some((e) => e.decision === 'denied');
          const local = !!task && b.routes.some((l) => task.type.startsWith(l.topic + '.'));
          const deficit = cashGap && b.checks.includes('cash');
          const note = deficit ? 'Не хватает денег к сроку' : branchNote(result, local, i === personal);
          return (
            <button
              type="button"
              key={b.title}
              onClick={() => select(i)}
              aria-pressed={i === focus}
              aria-controls="atlas-explain"
            >
              <b>{b.title}</b>
              <span className={deficit || denied || local || result.needs.length ? 'attention' : ''}>
                {note}
              </span>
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
            <p className="attention">Ожидается ответ по заявке {needs.map(needText).join(', ')}</p>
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
            <Link className="text-link atlas-scenarios" to={planPath(view.process_id, 'result')}>
              {run.gap ? 'К расчёту' : 'Сравнить 4 сценария'} <Icon name="arrow" size={15} />
            </Link>
          )}
        </div>
        <div className="atlas-lanes">
          {branch.routes.map((l) => (
            <RouteRow lane={l} key={l.request} steps={steps} process={view?.process_id} />
          ))}
          <small>Число на стрелке открывает переписку. Пунктиром показаны связи без видимых сообщений.</small>
        </div>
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
    </Card>
  );
}
