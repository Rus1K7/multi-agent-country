import type { ProcessView, Task } from '../api/exchangeClient';
import { needText } from './exchange';
import { DEMO_SEATS } from './seats';

export interface MapStatus {
  headline: string;
  next?: string;
  notes: Record<string, string>;
  done: string[];
  waiting: string[];
  requester?: string;
}

// У двух кабинетов Минфина один код ведомства. Подпись принадлежит только руководителю.
const decisions = [
  {
    step: 'control',
    login: 'kontrol',
    action: 'Сверить расчёт',
    result: 'Расчёт проверен',
    headline: 'Финконтроль проверяет расчёт',
  },
  {
    step: 'government',
    login: 'pravo',
    action: 'Согласовать план',
    result: 'План согласован',
    headline: 'Нужно решение Правительства',
  },
  {
    step: 'parliament',
    login: 'parlament',
    action: 'Утвердить пределы',
    result: 'Пределы утверждены',
    headline: 'Парламент утверждает пределы',
  },
  {
    step: 'signature',
    login: 'ministr',
    action: 'Подписать роспись',
    result: 'Роспись подписана',
    headline: 'Нужна подпись руководителя Минфина',
  },
  {
    step: 'financing',
    login: 'kazna',
    action: 'Открыть финансирование',
    result: 'Финансирование открыто',
    headline: 'Казначейство открывает финансирование',
  },
];

const completedByStatus: Record<string, string> = {
  government_approved: 'government',
  limits_approved: 'parliament',
  signed: 'signature',
  execution: 'financing',
};

const taskActions: Record<Task['type'], string> = {
  'capacity.request': 'Подтвердить рейсы',
  'guarantee.request': 'Подтвердить резерв',
  'source.request': 'Проверить источник',
  'overlap.request': 'Сверить группы',
  'supply.request': 'Подтвердить срок',
  'cofinancing.request': 'Подтвердить долю',
};

function login(agency: string) {
  return DEMO_SEATS.find((seat) => seat.agency === agency && seat.login !== 'ministr')?.login;
}

/** Учитываем только данные, открытые этому кабинету. Решения прежних расчётов не переносятся. */
export function mapStatus(view: ProcessView, revised: boolean): MapStatus {
  const { status, approval, agency } = view;
  const notes: Record<string, string> = {};
  const done: string[] = [];
  const state = (headline: string): MapStatus => ({ headline, notes, done, waiting: [] });
  const ask = (next: string, action: string, headline: string): MapStatus => {
    notes[next] = action;
    return { ...state(headline), next, waiting: [next] };
  };
  const current = approval?.decisions.filter((d) => d.current && d.run_id === approval.run_id);
  // После Правительства статус однозначен и у ведомств без доступа к протоколу.
  const passed = decisions.findIndex((d) => d.step === completedByStatus[status]);
  decisions.forEach(({ step, login, result }, index) => {
    const verdict = current?.find((d) => d.step === step)?.verdict;
    if (verdict === 'returned') notes[login] = 'Вернул на доработку';
    else if (index <= passed || verdict === 'approved') {
      done.push(login);
      notes[login] = result;
    }
  });

  // Подготовка новой версии не отменяет подписанную роспись до подписания замены.
  if (status === 'execution') return { ...state('Финансирование открыто'), next: 'kazna' };
  if (status === 'superseded' || (revised && status !== 'signed')) return state('История согласования');
  if (status === 'returned') return ask('minfin', 'Исправить план', 'План вернули на доработку');
  if (status === 'failed') return state('Согласование остановлено');
  if (view.busy || status === 'collecting') return state('Агенты обмениваются сообщениями');
  if (status === 'calculating') return state('Минфин сравнивает заявки');
  if (status === 'created') return state('План создан');

  const run = view.runs?.at(-1);
  const owner = login(agency);
  const health = view.conclusions.B?.health_admission;
  const admission =
    health?.value ??
    view.conclusions.B?.admission?.value ??
    run?.evidence.find((e) => e.kind === 'admission' && e.subject === 'B')?.decision;
  if (owner && view.answered?.length) notes[owner] = 'Ответ отправлен';
  if (admission === 'allowed') notes.minzdrav = 'Проект B допущен';
  if (admission === 'denied') notes.minzdrav = 'Проект B не допущен';

  const turn = passed >= 0 ? decisions[passed + 1] : decisions.find((d) => d.step === approval?.next?.step);
  if (approval?.next && ['DUMA','SENATE'].includes(approval.next.agency))
    return ask('org_'+approval.next.agency.toLowerCase(), 'Рассмотреть план', approval.next.agency==='DUMA'?'Ожидается решение Думы':'План передан в Совет Федерации');
  if (turn) return ask(turn.login, turn.action, turn.headline);

  const task = view.tasks[0];
  if (task && owner) {
    const requester = login(task.sender);
    if (requester) notes[requester] = task.type === 'guarantee.request' ? 'Ждёт гарантию' : 'Ждёт ответа';
    const title =
      status === 'review'
        ? 'Расчёт готов, запрос ещё открыт'
        : task.type === 'guarantee.request'
          ? `Нужна гарантия по проекту ${task.project_code}`
          : 'Ведомство ждёт вашего ответа';
    return { ...ask(owner, taskActions[task.type], title), requester };
  }

  if (status === 'waiting') {
    // В Минфине виден запрос допуска, в Минздраве — результат H02/H05.
    const pending =
      run?.next_action === 'wait_for_response' &&
      run.waiting_for.some((need) => need.kind === 'admission' && need.subject === 'B');
    const queried =
      agency === 'HEALTH' && health?.value === 'unknown' && ['H02', 'H05'].includes(health.rule);
    const awaiting = run?.next_action === 'wait_for_response' ? (run.waiting_for ?? []) : [];
    const others = awaiting.filter((n) => n.kind !== 'admission' || n.subject !== 'B');
    if (others.length) notes.minfin = 'Ждёт подтверждения';
    if (pending || queried) {
      notes.minzdrav = 'Ждёт гарантию';
      if (pending && !others.length) notes.minfin = 'Ждёт допуск B';
      return {
        ...ask(
          'minnauki',
          taskActions['guarantee.request'],
          'Минздрав ждёт гарантию от Миннауки по проекту B' +
            (others.length ? ' · ' + others.map(needText).join(', ') : ''),
        ),
        requester: 'minzdrav',
      };
    }
    if (others.length) return state('Минфин ждёт подтверждения · ' + others.map(needText).join(', '));
    if (run?.next_action === 'resolve_manually')
      return ask(
        'minfin',
        'Проверить условия',
        'Нужно уточнить условия плана' +
          (run.waiting_for.length ? ' · ' + run.waiting_for.map(needText).join(', ') : ''),
      );
    return state('Ждём подтверждений ведомств');
  }
  if (status === 'review') {
    if (run?.gap) return ask('minfin', 'Устранить дефицит', 'Отбор остановлен из-за дефицита');
    if (run?.result === 'no_feasible_plan')
      return ask('minfin', 'Проверить условия', 'Нет подходящих наборов проектов');
    if (run?.result === 'search_incomplete') return ask('minfin', 'Проверить расчёт', 'Поиск не завершён');
    return state('План на рассмотрении');
  }
  return state('Проверяем состояние плана');
}
