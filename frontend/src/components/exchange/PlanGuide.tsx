import { Fragment } from 'react';
import type { ProcessView, SessionUser } from '../../api/exchangeClient';
import { agencyName, choiceText, describeGap, needText, signed } from '../../lib/exchange';
import { DEMO_SEATS } from '../../lib/seats';
import { useSeat } from '../../pages/SeatShell';
import { DeskIcon, deskColor, deskOf } from '../DeskIdentity';
import { Link } from 'react-router-dom';
import { Button, Icon } from '../ui';

const approvers: Record<string, [string, string]> = {
  control: ['kontrol', 'Перейти к проверке'],
  government: ['pravo', 'Открыть Правительство'],
  parliament: ['parlament', 'Открыть Парламент'],
  signature: ['ministr', 'Перейти к подписи'],
  financing: ['kazna', 'Открыть Казначейство'],
};
const stages = [
  ['edit', 'Подготовка'],
  ['map', 'Согласование'],
  ['result', 'Расчёт'],
  ['approve', 'Утверждение'],
  ['execute', 'Исполнение'],
];
export function activeStage(view: ProcessView) {
  if (view.status === 'superseded' || view.status === 'returned') return 'edit';
  if (view.status === 'execution') return 'execute';
  if (view.approval?.next || ['government_approved', 'limits_approved', 'signed'].includes(view.status))
    return 'approve';
  if (view.status === 'review') return 'result';
  return 'map';
}
export function Stages({
  view,
  selected,
  open,
}: {
  view: ProcessView;
  selected: string;
  open: (key: string) => void;
}) {
  const current = stages.findIndex(([key]) => key === activeStage(view));
  return (
    <nav className="ng-stages" aria-label="Этапы плана">
      {stages.map(([key, title], i) => (
        <Fragment key={key}>
          <button
            type="button"
            aria-current={selected === key ? 'page' : !selected && i === current ? 'step' : undefined}
            className={i === current ? 'now' : i < current ? 'passed' : ''}
            onClick={() => open(key)}
          >
            <span>{i < current ? <Icon name="check" size={14} /> : i + 1}</span>
            {title}
          </button>
          {i < stages.length - 1 && <i aria-hidden="true" />}
        </Fragment>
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
            ? 'Минфин отправит четыре заявки на проверку. Агенты обменяются сведениями автоматически. Когда понадобится ваш ответ, здесь появится кнопка перехода в нужный кабинет.'
            : science
              ? 'Минфин должен запустить согласование. Когда Минздрав запросит гарантию, здесь появится форма ответа. Обновлять страницу не нужно.'
              : 'Когда наступит очередь вашего ведомства, здесь появятся доступные действия. Можно открыть кабинет Минфина и пройти учебный пример.'}
        </p>
        {finance ? (
          <div className="desk-start">
            <Button onClick={start} disabled={disabled}>
              Начать согласование <Icon name="arrow" />
            </Button>
            <Link to="/exchange?section=plans">Сначала изменить условия</Link>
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
  view,
  user,
  open,
}: {
  view: ProcessView;
  user: SessionUser;
  open: (stage: string) => void;
}) {
  const { switchRole } = useSeat();
  const last = view.runs?.at(-1);
  const next = view.approval?.next;
  const finance = user.actions.includes('start_process');
  const answered = !!view.answered?.length;
  const isPending =
    view.status === 'waiting' &&
    last?.waiting_for.some((task) => task.kind === 'admission' && task.subject === 'B');
  if (view.tasks.length || view.approval?.actions.length) return null;
  let recipient = '';
  let title = '',
    text = '',
    action = null;
  if (view.status === 'returned' || view.status === 'superseded') {
    title = view.status === 'returned' ? 'План вернули на доработку' : 'Эта версия уже заменена';
    text = view.reason || 'Результаты этой версии сохранены в истории.';
    if (finance) action = <Button onClick={() => open('edit')}>Открыть условия</Button>;
    else if (view.status === 'returned') {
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
    text = 'Новые сообщения появятся на карте автоматически.';
  } else if (isPending && finance) {
    recipient = 'minnauki';
    title = 'Минздрав ждёт гарантию по проекту B';
    text =
      'В Миннауки укажите охват 9 000 и документ RES-7 для учебного примера. После ответа Минфин пересчитает план.';
    action = (
      <Button onClick={() => switchRole('minnauki')}>
        Открыть Миннауки <Icon name="arrow" />
      </Button>
    );
  } else if (last?.gap) {
    title = 'Условия плана требуют проверки';
    text = describeGap(last.gap);
    if (finance) action = <Button onClick={() => open('edit')}>Проверить условия</Button>;
  } else if (view.status === 'waiting') {
    title = answered ? 'Ваш ответ принят' : 'Ведомства собирают подтверждения';
    text = last?.waiting_for.length
      ? 'Осталось подтвердить — ' + last.waiting_for.map(needText).join(', ') + '.'
      : 'Сейчас от вас не требуется действий. Переписку можно посмотреть в разделе «Ведомства» → «Мой журнал».';
  } else if (view.status === 'execution') {
    title = 'Финансирование открыто';
    text = 'Отчёты и фактические показатели собраны в разделе исполнения.';
    action = <Button onClick={() => open('execute')}>К исполнению</Button>;
  } else if (next) {
    const instructions: Record<string, string> = {
      control: 'Сверьте расчёт и примите решение',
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
        : 'Ведомства закончили проверку. Теперь нужно получить решение.';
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
    const target = approvers[next.step];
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
    text = finance
      ? 'Сравните расчёты и основания выбора.'
      : 'Результат плана доступен Минфину. В вашем кабинете остались сообщения и решения по вашей части.';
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
        {recipient && <strong>Следующий кабинет · {deskOf(recipient)?.title}</strong>}
        <h2>{title}</h2>
        <p>{text}</p>
      </div>
      {action}
    </section>
  );
}

export function AgencyIndex({ user }: { user: SessionUser }) {
  const { switchRole } = useSeat();
  return (
    <section className="card">
      <h2 className="card-title">Ведомства и полномочия</h2>
      <p>Выберите кабинет для учебного показа. Доступ к данным проверяется при входе.</p>
      <div className="ng-agencies">
        {DEMO_SEATS.map(({ login, title, role }) => (
          <button
            key={login}
            style={deskColor(login)}
            type="button"
            disabled={user.login === login}
            onClick={() => switchRole(login)}
          >
            <DeskIcon login={login} />
            <span>
              <b>
                {title}
                {user.login === login && ' · вы здесь'}
              </b>
              <small>{role}</small>
            </span>
            <Icon name={user.login === login ? 'check' : 'chevron'} size={16} />
          </button>
        ))}
      </div>
    </section>
  );
}
