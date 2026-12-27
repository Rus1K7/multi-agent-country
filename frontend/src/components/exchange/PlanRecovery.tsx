import type { CashRow, ProcessView, RunSummary, SessionUser } from '../../api/exchangeClient';
import { dayText, describeGap, SOURCES } from '../../lib/exchange';
import { formatNumber } from '../../lib/money';
import { useSeat } from '../../pages/SeatShell';
import { Button, Card, Icon } from '../ui';
import { useNavigate } from 'react-router-dom';
import { planPath } from '../../lib/workspace';
import '../../plan-flow.css';

type Gap = NonNullable<RunSummary['gap']>;
function gapTarget(gap: Gap) {
  if (gap.rule === 'alpha_debt') return { title: 'Проверить заём', editor: 'loan' };
  if (gap.rule === 'alpha_resource') return { title: 'Проверить заявки', editor: 'projects' };
  if (gap.rule === 'alpha_budget' && !gap.codes?.length)
    return { title: 'Проверить расходы', editor: 'policy' };
  const code = gap.codes?.length === 1 ? gap.codes[0] : undefined;
  return { title: code ? 'Исправить ' + code : 'Проверить обязательства', editor: 'obligations', code };
}

export function GapAction({
  gap,
  view,
  user,
  shortfall,
}: {
  gap: Gap;
  view: ProcessView;
  user: SessionUser;
  shortfall?: CashRow;
}) {
  const navigate = useNavigate();
  const { switchRole } = useSeat();
  const target = gapTarget(gap);
  const cash = gap.rule === 'alpha_cash';
  const date = gap.date && dayText(gap.date);
  const source = gap.source && SOURCES[gap.source];
  const title =
    cash && date
      ? 'К ' + date + ' не хватает ' + formatNumber(gap.amount) + ' млн'
      : 'Отбор проектов остановлен';
  const text =
    cash && shortfall?.need != null
      ? 'К оплате ' +
        formatNumber(shortfall.need) +
        ' млн, доступно ' +
        formatNumber(shortfall.total) +
        ' млн.'
      : describeGap(gap);
  const waiting = view.runs
    ?.at(-1)
    ?.waiting_for.some((task) => task.kind === 'admission' && task.subject === 'B');
  function correct() {
    const q = new URLSearchParams({ process: view.process_id, stage: 'edit', edit: target.editor });
    if (target.code) q.set('obligation', target.code);
    navigate('/exchange?' + q);
  }
  return (
    <section className="plan-stop" aria-label="Что мешает утверждению">
      <Icon name="warning" size={23} />
      <div>
        <h2>{title}</h2>
        <p>
          {text} {waiting ? 'Гарантия по проекту B не покроет этот дефицит.' : ''}
        </p>
        {cash && <small>{[gap.codes?.join(', '), source].filter(Boolean).join(' · ')}</small>}
      </div>
      {user.actions.includes('start_process') ? (
        <Button onClick={correct}>
          {target.title}
          <Icon name="arrow" size={16} />
        </Button>
      ) : (
        <Button onClick={() => switchRole('minfin')}>
          Открыть Минфин <Icon name="arrow" size={16} />
        </Button>
      )}
    </section>
  );
}

export function ShortfallSchedule({ rows, source }: { rows?: CashRow[]; source?: string | null }) {
  const payments = rows?.filter((r) => r.source === source && r.need != null);
  if (!payments?.length) return null;
  return (
    <Card className="gap-calendar">
      <h2>Платежи по договорам</h2>
      <div className="gap-lines">
        {payments.map((row) => (
          <section key={row.date}>
            <h3>К {dayText(row.date)}</h3>
            <dl>
              <div>
                <dt>К оплате</dt>
                <dd>{formatNumber(row.need)} млн</dd>
              </div>
              <div>
                <dt>Доступно</dt>
                <dd>{formatNumber(row.total)} млн</dd>
              </div>
              <div className={Number(row.left) < 0 ? 'deficit' : ''}>
                <dt>{Number(row.left) < 0 ? 'Не хватает' : 'Остаток'}</dt>
                <dd>{formatNumber(Math.abs(Number(row.left)))} млн</dd>
              </div>
            </dl>
          </section>
        ))}
      </div>
    </Card>
  );
}

export function RevisionAction({
  view,
  latest,
  revision,
  finance,
  disabled,
  onStart,
  onDraft,
}: {
  view: ProcessView;
  latest?: string;
  revision: number;
  finance: boolean;
  disabled: boolean;
  onStart: () => void;
  onDraft: () => void;
}) {
  const { switchRole } = useSeat();
  const navigate = useNavigate();
  return (
    <section className="ng-action revision-action" role="status">
      <div>
        <h2>
          {latest
            ? 'Открыта старая версия ' + view.revision
            : finance
              ? 'Версия ' + revision + ' сохранена'
              : 'Версия ' + revision + ' пока недоступна в этом кабинете'}
        </h2>
        <p>
          {latest
            ? 'Новые запросы и решения находятся в версии ' + revision + '.'
            : finance
              ? 'Отправьте её ведомствам для нового расчёта.'
              : 'Здесь остались результаты версии ' + view.revision + '.'}
        </p>
      </div>
      {latest ? (
        <Button onClick={() => navigate(planPath(latest))}>
          Открыть версию {revision}
          <Icon name="arrow" />
        </Button>
      ) : finance ? (
        <div className="revision-actions">
          <Button variant="secondary" onClick={onDraft}>
            К черновику
          </Button>
          <Button disabled={disabled} onClick={onStart}>
            Отправить версию {revision}
          </Button>
        </div>
      ) : (
        <Button onClick={() => switchRole('minfin')}>
          Открыть Минфин
          <Icon name="arrow" />
        </Button>
      )}
    </section>
  );
}
