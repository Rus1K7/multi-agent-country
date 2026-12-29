import type { ProcessView, RunSummary } from '../../api/exchangeClient';
import type { Step } from '../../lib/dispatches';
import { agencyName, dayText, messageName, needText } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';

// Возможные маршруты учебного плана. Стрелка становится активной только после доставки в этот кабинет.
export type Lane = { topic: string; from: string; to: string; request: string; answer?: string };
interface Branch {
  title: string;
  agents: string[];
  checks: string[];
  routes: Lane[];
  question: string;
  meaning: string;
}
export const branches: Branch[] = [
  {
    title: 'Охват пациентов',
    agents: ['HEALTH', 'SCIENCE'],
    question: 'Допуск проекта B',
    meaning:
      'Миннауки подтверждает охват при сбое. Минздрав сверяет его с минимумом и сообщает Минфину, можно ли рассматривать B.',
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
  },
  {
    title: 'Источники средств',
    agents: ['TREASURY'],
    question: 'На что можно тратить деньги?',
    meaning:
      'Минфин передаёт цель каждой заявки. Казначейство сверяет её с назначением средств, а для субсидии запрашивает долю региона.',
    checks: ['source', 'cofinancing'],
    routes: [
      {
        topic: 'source',
        from: 'FINANCE',
        to: 'TREASURY',
        request: 'Цель расходов',
        answer: 'Разрешение или отказ',
      },
      { topic: 'subsidy', from: 'TREASURY', to: 'FINANCE', request: 'Решение по субсидии' },
      {
        topic: 'cofinancing',
        from: 'TREASURY',
        to: 'SOUTH',
        request: 'Доля региона',
        answer: 'Подтверждение доли',
      },
      {
        topic: 'cofinancing',
        from: 'TREASURY',
        to: 'NORTH',
        request: 'Доля региона',
        answer: 'Подтверждение доли',
      },
    ],
  },
  {
    title: 'Готовность и поставки',
    agents: ['EDU', 'LABOUR'],
    question: 'Можно ли выбрать C и D вместе?',
    meaning:
      'Готовность к запуску проверяют отдельно для каждой заявки. Минтруд проверяет, не заявлена ли одна группа дважды.',
    checks: ['readiness', 'supply', 'joint_choice'],
    routes: [
      { topic: 'joint', from: 'LABOUR', to: 'FINANCE', request: 'Совместный выбор' },
      { topic: 'overlap', from: 'EDU', to: 'LABOUR', request: 'Сверка групп', answer: 'Пересечение групп' },
      { topic: 'readiness', from: 'EDU', to: 'FINANCE', request: 'Готовность к обучению' },
      { topic: 'readiness', from: 'LABOUR', to: 'FINANCE', request: 'Готовность к запуску' },
      { topic: 'supply', from: 'EDU', to: 'FINANCE', request: 'Срок поставки' },
      { topic: 'supply', from: 'EDU', to: 'NORTH', request: 'Запрос срока', answer: 'Дата поставки' },
      { topic: 'supply', from: 'EDU', to: 'SOUTH', request: 'Запрос срока', answer: 'Дата поставки' },
      { topic: 'dispute', from: 'COURTS', to: 'EDU', request: 'Статистика споров' },
    ],
  },
  {
    title: 'Деньги к сроку',
    agents: ['BANK', 'TREASURY'],
    question: 'Хватит ли денег к сроку?',
    meaning:
      'Минфин учитывает ставку, перевод из фонда и резерв на ЧС. Казначейство сверяет платежи с доступной суммой на каждую дату.',
    checks: ['rate', 'cash', 'fund', 'reserve', 'reserve_approval'],
    routes: [
      { topic: 'cash', from: 'TREASURY', to: 'FINANCE', request: 'Деньги к сроку' },
      { topic: 'rate', from: 'BANK', to: 'FINANCE', request: 'Ключевая ставка' },
      { topic: 'fund', from: 'FUND', to: 'FINANCE', request: 'Перевод из фонда' },
      { topic: 'emergency', from: 'EMERGENCY', to: 'FINANCE', request: 'Резерв на ЧС' },
    ],
  },
];

const shortNames: Record<string, string> = {
  COURTS: 'Суддеп',
  NORTH: 'Север',
  SOUTH: 'Юг',
  FUND: 'Фонд',
  BANK: 'ЦБ',
};
export const shortName = (code: string) => shortNames[code] ?? agencyName(code);

type Result = { title: string; detail: string; warning?: boolean };
type Evidence = RunSummary['evidence'][number];

function coverage(count: string | number, minimum?: string | number) {
  const label = 'Охват ' + formatNumber(count);
  if (minimum == null) return label + ' пациентов';
  const shortage = Number(minimum) - Number(count);
  return (
    label +
    ' при минимуме ' +
    formatNumber(minimum) +
    (shortage > 0 ? ' · не хватает ' + formatNumber(shortage) : ' пациентов')
  );
}

function observed(facts: Evidence[], steps: Step[], branch: Branch): Result {
  const local = steps.at(-1)?.event;
  const admission = facts.find((e) => e.kind === 'admission');
  const deny = facts.find((e) => e.decision === 'denied');
  const joint = facts.find((e) => e.kind === 'joint_choice');
  const last = (type: string, subject?: string) =>
    steps
      .filter(({ event: e }) => e.type === type && (!subject || e.payload?.project_code === subject))
      .at(-1)?.event.payload;

  if (admission) {
    const data = last('admission.decision', admission.subject);
    const allowed = admission.decision === 'allowed';
    return {
      title: 'Минздрав ' + (allowed ? 'допустил' : 'отклонил') + ' проект ' + admission.subject,
      detail:
        data?.guaranteed != null && data.minimum != null
          ? coverage(data.guaranteed, data.minimum)
          : 'Решение по правилу ' + admission.decided_by,
      warning: !allowed,
    };
  }
  if (joint?.decision === 'denied' && joint.decided_by === 'L01') {
    const group = joint.paths
      .flat()
      .find((node) => node.startsWith('group:'))
      ?.slice(6);
    return {
      title: 'Минтруд запретил совмещать ' + joint.subject.split('+').join(' и '),
      detail: 'Одна группа' + (group ? ' ' + group : '') + ' в двух заявках. Людей нельзя учесть дважды.',
      warning: true,
    };
  }
  if (deny)
    return {
      title: 'Отказ · ' + needText(deny),
      detail: 'Основание — правило ' + deny.decided_by,
      warning: true,
    };
  const sources = facts.filter((e) => e.kind === 'source' && e.decision === 'allowed');
  if (sources.length)
    return {
      title: 'Казначейство разрешило расходы',
      detail: 'По заявкам ' + sources.map((f) => f.subject).join(', '),
    };
  const cash = facts.filter((e) => e.kind === 'cash');
  if (cash.length && cash.every((e) => e.decision === 'allowed'))
    return {
      title: 'Казначейство сверило платежи',
      detail: 'Денег хватает на все даты платежей',
    };
  if (joint?.decision === 'allowed')
    return {
      title: joint.subject.split('+').join(' и ') + ' можно выбрать вместе',
      detail: 'Минтруд не выявил пересечения групп',
    };
  if (facts.length)
    return { title: 'Решений по проверке · ' + facts.length, detail: facts.map(needText).join(', ') };
  if (local) {
    const detail = last('admission.decision') ?? last('guarantee.response');
    if (detail?.guaranteed != null) {
      const minimum = detail.minimum ?? last('guarantee.request', String(detail.project_code))?.minimum;
      return {
        title: detail.decision
          ? 'Минздрав ' +
            (detail.decision === 'allowed' ? 'допустил' : 'отклонил') +
            ' проект ' +
            detail.project_code
          : 'Миннауки подтвердило охват',
        detail: coverage(detail.guaranteed, minimum),
        warning: detail.decision === 'denied',
      };
    }
    const group = last('joint.decision');
    if (group?.rule_code === 'L01')
      return {
        title: group.project_code + ' и ' + group.other_project + ' вместе нельзя',
        detail: 'Группа ' + group.group_code + ' общая для двух заявок',
        warning: true,
      };
    return {
      title: shortName(local.sender) + ' → ' + shortName(local.recipient),
      detail:
        messageName(local.type) + (local.payload?.project_code ? ' · ' + local.payload.project_code : ''),
    };
  }
  return { title: branch.question, detail: 'В этом кабинете видна только схема' };
}

export function inspect(branch: Branch, view: ProcessView | null, deliveries: Step[]) {
  const run = view?.runs?.at(-1);
  const routes = branch.routes.map((lane) => {
    const messages = deliveries.filter(
      ({ event: e }) =>
        e.type.startsWith(lane.topic + '.') &&
        ((e.sender === lane.from && e.recipient === lane.to) ||
          (lane.answer && e.sender === lane.to && e.recipient === lane.from)),
    );
    return { lane, messages };
  });
  const related = new Set(routes.flatMap((route) => route.messages));
  const steps = deliveries.filter((step) => related.has(step));
  const facts = run?.evidence.filter((e) => branch.checks.includes(e.kind)) ?? [];
  const needs = run?.waiting_for.filter((e) => branch.checks.includes(e.kind)) ?? [];
  const belongs = (task: { type: string }) => branch.routes.some((l) => task.type.startsWith(l.topic + '.'));
  const task = view?.tasks.find(belongs);
  const answered = view?.answered?.some(belongs);
  const gap = branch.checks.includes('cash') && run?.gap?.rule === 'alpha_cash' ? run.gap : null;
  let result: Result;
  if (task)
    result = {
      title: 'Нужен ваш ответ · ' + task.project_code,
      detail: agencyName(task.sender) + ' → ' + agencyName(view?.agency) + ' · ' + messageName(task.type),
      warning: true,
    };
  else if (gap)
    result = {
      title: 'Не хватает ' + formatNumber(gap.amount) + ' млн' + (gap.date ? ' к ' + dayText(gap.date) : ''),
      detail: 'Платежи превышают доступную сумму',
      warning: true,
    };
  else if (needs.length)
    result =
      needs[0].kind === 'admission'
        ? {
            title: 'Минздрав ждёт гарантию по проекту ' + needs[0].subject,
            detail: 'Нужен ответ Миннауки об охвате пациентов',
            warning: true,
          }
        : { title: 'Ждём подтверждение', detail: needs.map(needText).join(', '), warning: true };
  else result = observed(facts, steps, branch);
  return { branch, routes, messageCount: steps.length, facts, needs, task, answered, gap, result };
}
