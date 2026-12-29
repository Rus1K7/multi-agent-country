import { stages, activeStage, planPath, seatPath, type Stage } from '../../lib/workspace';
import type { ProcessView, SessionUser } from '../../api/exchangeClient';
import { agencyName, choiceText, needText, signed } from '../../lib/exchange';
import { SeatDirectory } from '../SeatDirectory';
import { useSeat } from '../../pages/SeatShell';
import { DeskIcon, deskColor, deskOf } from '../DeskIdentity';
import { Link } from 'react-router-dom';
import { Button, Icon } from '../ui';

const approvers: Record<string, [string, string]> = {
  control: ['kontrol', 'Открыть Финконтроль'],
  government: ['pravo', 'Открыть Правительство'],
  parliament: ['parlament', 'Открыть Парламент'],
  signature: ['ministr', 'Открыть кабинет руководителя'],
  financing: ['kazna', 'Открыть Казначейство'],
};
export function Stages({
  archived,
  view,
  selected,
  open,
}: {
  view: ProcessView;
  selected: Stage;
  archived: boolean;
  open: (key: Stage) => void;
}) {
  const last = view.runs?.at(-1);
  const stopped = view.status === 'review' && !!last && last.result !== 'ok';
  const current = stages.findIndex(([key]) => key === activeStage(view));
  return (
    <nav className="plan-steps" aria-label="Этапы плана">
      {stages.map(([key, title, description], i) => (
        <button
          key={key}
          type="button"
          onClick={() => open(key)}
          aria-current={selected === key ? 'page' : undefined}
          className={
            archived
              ? 'archived'
              : stopped && i === current
                ? 'stopped'
                : i === current
                  ? 'now'
                  : i < current
                    ? 'passed'
                    : ''
          }
        >
          <span>
            {stopped && i === current && !archived ? (
              <Icon name="warning" size={14} />
            ) : !archived && i < current ? (
              <Icon name="check" size={15} />
            ) : (
              i + 1
            )}
          </span>
          <b>{title}</b>
          <small>
            {archived
              ? description
              : i === current && stopped
                ? 'Нужна правка'
                : i === current
                  ? 'Текущий этап'
                  : description}
          </small>
        </button>
      ))}
    </nav>
  );
}

export function Welcome({
  user,
  start,
  disabled,
}: {
  user: SessionUser;
  start: () => void;
  disabled: boolean;
}) {
  const { switchRole } = useSeat();
  const finance = user.actions.includes('start_process');
  const science = user.agency === 'SCIENCE';
  const review = ['GOVERNMENT', 'CONTROL', 'PARLIAMENT'].includes(user.agency) || user.login === 'ministr';
  return (
    <div className="ng-welcome-plan">
      <div>
        <h3 className="ng-kicker">Согласований пока нет</h3>
        <h2>
          {finance
            ? 'Начните с учебного плана'
            : review
              ? 'Ждём план на проверку'
              : 'Пока нет входящих запросов'}
        </h2>
        <p>
          {finance
            ? 'Минфин отправит четыре заявки ведомствам и сравнит допустимые варианты.'
            : science
              ? 'После запуска плана Минздрав запросит гарантию для пациентов.'
              : 'Первый план создаёт Минфин.'}
        </p>
        {finance ? (
          <div className="desk-start">
            <Button onClick={start} disabled={disabled}>
              Начать согласование <Icon name="arrow" />
            </Button>
            <Link to="/exchange?section=plans&new=1">Создать свой план</Link>
          </div>
        ) : (
          <Button onClick={() => switchRole('minfin')}>
            Перейти к Минфину <Icon name="arrow" />
          </Button>
        )}
      </div>
      <div className="ng-example">
        <strong>Как проходит первый пример</strong>
        <ol>
          {[
            ['minfin', 'Вы запускаете согласование'],
            ['minzdrav', 'Агент запрашивает гарантию для проекта B'],
            ['minnauki', 'Вы указываете охват и документ'],
            ['minfin', 'Вы сравниваете результаты и переходите к проверке'],
          ].map(([login, what], i) => (
            <li key={i}>
              <DeskIcon login={login} />
              <div>
                <b>{deskOf(login)?.title}</b>
                <small>{what}</small>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** Подсказка про Миннауки описывает учебный сценарий, а не содержимое закрытой переписки. */
export function NextAction({
  stage,
  view,
  user,
  open,
}: {
  view: ProcessView;
  user: SessionUser;
  open: (stage: Stage) => void;
  stage: Stage;
}) {
  const { switchRole } = useSeat();
  const last = view.runs?.at(-1);
  const next = view.approval?.next;
  const finance = user.actions.includes('start_process');
  const answered = !!view.answered?.length;
  const isPending =
    view.status === 'waiting' &&
    last?.next_action === 'wait_for_response' &&
    last.waiting_for.some((task) => task.kind === 'admission' && task.subject === 'B');
  if (view.status === 'waiting' && view.tasks.length && stage === 'approve')
    return (
      <section className="ng-action">
        <div>
          <h2>До утверждения нужен ваш ответ</h2>
          <p>Откройте запрос от ведомства «{agencyName(view.tasks[0].sender)}» на этапе обмена.</p>
        </div>
        <Button onClick={() => open('map')}>
          Ответить на запрос <Icon name="arrow" />
        </Button>
      </section>
    );
  if (view.tasks.length && view.status === 'review' && !finance && !last)
    return (
      <section className="ng-action">
        <div>
          <h2>Минфин уже получил расчёт</h2>
          <p>Проверьте результат перед ответом на запрос.</p>
        </div>
        <Button onClick={() => switchRole('minfin')}>
          К расчёту Минфина <Icon name="arrow" />
        </Button>
      </section>
    );
  if (view.tasks.length || view.approval?.actions.length) return null;
  let recipient = '';
  let title = '',
    text = '',
    action = null;
  if (view.status === 'returned' || view.status === 'superseded') {
    title = view.status === 'returned' ? 'План вернули на доработку' : 'Эта версия уже заменена';
    text = view.reason || 'Результаты этой версии сохранены в истории.';
    if (finance) {
      if (stage !== 'edit')
        action = (
          <Button onClick={() => open('edit')}>
            Исправить план
            <Icon name="arrow" />
          </Button>
        );
    } else {
      recipient = 'minfin';
      action = (
        <Button onClick={() => switchRole('minfin')}>
          Перейти к Минфину <Icon name="arrow" />
        </Button>
      );
    }
  } else if (view.status === 'failed') {
    title = 'Согласование остановлено';
    text = view.reason || 'Посмотрите последние записи журнала.';
  } else if (view.busy || ['collecting', 'calculating'].includes(view.status)) {
    title = 'Ведомства проверяют план';
    text = 'Ведомства обмениваются сообщениями.';
  } else if (isPending && finance) {
    recipient = 'minnauki';
    title =
      stage === 'approve'
        ? 'До утверждения нужен ответ Миннауки по проекту B'
        : 'Агент Минздрава ждёт гарантию по проекту B';
    text = 'Укажите в Миннауки охват пациентов и код документа.';
    action = (
      <Button onClick={() => switchRole('minnauki')}>
        Открыть Миннауки <Icon name="arrow" />
      </Button>
    );
  } else if (view.status === 'review' && last && last.result !== 'ok') {
    const incomplete = last.result === 'search_incomplete';
    title = incomplete ? 'Поиск остановлен до завершения' : 'Ни один набор не прошёл проверку';
    text = incomplete
      ? 'Для делимых заявок можно увеличить шаг объёма.'
      : 'Утверждение недоступно. Проверьте ограничения и измените условия плана.';
    if (finance)
      action = (
        <Button onClick={() => open('edit')}>
          Проверить заявки <Icon name="arrow" />
        </Button>
      );
  } else if (view.status === 'waiting' && finance && last?.next_action === 'resolve_manually') {
    title = 'Нужны дополнительные сведения';
    text = last.waiting_for.map(needText).join(', ');
    const reserve = last.waiting_for.some((t) => t.kind === 'reserve_approval');
    action = (
      <Link
        className="btn btn--primary"
        to={planPath(view.process_id, 'edit') + '&edit=' + (reserve ? 'policy' : 'projects')}
      >
        {reserve ? 'Фонд и резерв' : 'Проверить условия'} <Icon name="arrow" />
      </Link>
    );
  } else if (view.status === 'waiting') {
    title = answered ? 'Ваш ответ принят' : 'Ведомства собирают подтверждения';
    text = last?.waiting_for.length
      ? 'Осталось подтвердить — ' + last.waiting_for.map(needText).join(', ') + '.'
      : 'Сейчас от вас не требуется действий.';
  } else if (view.status === 'execution') {
    title = 'Финансирование открыто';
    text = 'Отчёты и фактические показатели собраны в разделе исполнения.';
    action = <Button onClick={() => open('execute')}>К исполнению</Button>;
  } else if (next) {
    const instructions: Record<string, string> = {
      control: 'Финконтроль сверяет расчёт перед утверждением',
      government: 'Согласуйте план или верните его на доработку',
      parliament: 'Проверьте пределы финансирования',
      signature: 'Проверьте и подпишите роспись',
      financing: 'Откройте финансирование по росписи',
    };
    title = instructions[next.step] ?? agencyName(next.agency);
    const before = view.runs?.at(-2);
    const was = before && choiceText(before.chosen, before.volumes);
    const now = last && (choiceText(last.chosen, last.volumes) || 'без проектов');
    const change = !was
      ? 'Выбор — ' + now
      : was === now
        ? 'Выбор остался прежним — ' + now
        : 'Вместо ' + was + ' выбраны ' + now;
    text =
      last?.effect != null
        ? change + '. В худшем сценарии эффект составит ' + signed(last.effect) + ' млн.'
        : '';
    const pending = before?.waiting_for.find((t) => t.kind === 'admission');
    const result = last?.evidence.find((e) => e.kind === 'admission' && e.subject === pending?.subject);
    if (pending && result && ['allowed', 'denied'].includes(result.decision)) {
      text =
        'Минздрав ' +
        (result.decision === 'allowed' ? 'допустил' : 'не допустил') +
        ' проект ' +
        result.subject +
        '. ' +
        text;
    }
    const target = ['DUMA','SENATE'].includes(next.agency)
      ? ['org_'+next.agency.toLowerCase(), 'Открыть · '+agencyName(next.agency)]
      : approvers[next.step];
    if (target) {
      recipient = target[0];
      action = (
        <Button onClick={() => switchRole(target[0])}>
          {target[1]} <Icon name="arrow" />
        </Button>
      );
    }
  } else {
    title = answered ? 'Ваш ответ принят' : 'Проверка по вашему ведомству завершена';
    text = finance ? 'Сравните расчёты и основания выбора.' : '';
  }
  if (!action && !finance && user.login !== 'minfin' && answered) {
    recipient = 'minfin';
    action = (
      <Button onClick={() => switchRole('minfin')}>
        К результату Минфина <Icon name="arrow" />
      </Button>
    );
  }
  return (
    <section
      className={'ng-action' + (recipient ? ' desk-handoff' : '')}
      style={recipient ? deskColor(recipient) : undefined}
    >
      {recipient && <DeskIcon login={recipient} />}
      <div className="desk-instruction">
        {recipient && <strong>Дальше · {deskOf(recipient)?.title ?? agencyName(next?.agency)}</strong>}
        <h2>{title}</h2>
        {text && <p>{text}</p>}
        {finance && view.status === 'review' && last?.result === 'no_feasible_plan' && (
          <Link className="choice-link" to={planPath(view.process_id, 'result', 'variants')}>
            Причины отказа по наборам <Icon name="arrow" size={14} />
          </Link>
        )}
        {finance && next && last && (
          <Link className="choice-link" to={planPath(view.process_id, 'result', 'variants')}>
            {last.chosen.length
              ? 'Почему выбран набор ' + choiceText(last.chosen, last.volumes)
              : 'Почему проекты не прошли отбор'}
            <Icon name="arrow" size={14} />
          </Link>
        )}
      </div>
      {recipient ? (
        <div className="handoff-links">
          {action}
          <Link
            to={seatPath(recipient, view.process_id)}
            target="_blank"
            rel="noopener noreferrer"
            className="seat-external"
            aria-label={deskOf(recipient)?.title + ' в новой вкладке'}
          >
            В новой вкладке <Icon name="external" size={14} />
          </Link>
        </div>
      ) : (
        action
      )}
    </section>
  );
}

export function AgencyIndex({ user, process }: { user: SessionUser; process: string | null }) {
  const { switchRole } = useSeat();
  return (
    <section className="card">
      <h2 className="card-title">Ведомства и полномочия</h2>
      <SeatDirectory active={user.login} process={process} onSelect={(login) => switchRole(login)} />
    </section>
  );
}
