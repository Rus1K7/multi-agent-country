import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { formatDateTime } from '../lib/dates';
import { useApp } from '../state/AppContext';
import { CASES } from '../data/cases';
import { readToken } from '../api/session';
import type { ApiMode, Plan } from '../types';
import { ModeDialog, PlansDialog } from './dialogs';
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorBanner,
  FullPageLoader,
  Icon,
  Modal,
  ProgressStrip,
  Toast,
} from './ui';
import '../calculator.css';

const NAV_ITEMS = [
  { to: '/overview', label: 'Обзор' },
  { to: '/budget', label: 'Бюджет' },
  { to: '/obligations', label: 'Обязательства' },
  { to: '/applications', label: 'Заявки' },
  { to: '/result', label: 'Результат' },
  { to: '/history', label: 'История' },
];

function scenariosSummary(codes: string[]): string {
  if (codes.length === 0) return 'сценарии не выбраны';
  if (codes.length === 4 && ['S1', 'S2', 'S3', 'S4'].every((code) => codes.includes(code))) {
    return 'S1–S4';
  }
  return codes.join(', ');
}

export function useCalculatorPanel(fallback: string, panels: Record<string, string>) {
  const [params, setParams] = useSearchParams();
  const { key } = useLocation();
  // При переходе из ошибки выбираем раздел один раз. Ввод очищает ошибку, форма должна остаться открытой.
  const initialPanel = useMemo(() => fallback, [key]);
  const requested = params.get('part') ?? '';
  const panel = Object.hasOwn(panels, requested)
    ? requested
    : Object.hasOwn(panels, initialPanel)
      ? initialPanel
      : Object.keys(panels)[0];
  function open(key: string) {
    if (key === panel) return;
    const next = new URLSearchParams(params);
    next.set('part', key);
    setParams(next);
  }
  const tabs = (
    <nav aria-label="Разделы страницы" className="calc-panels">
      {Object.entries(panels).map(([key, title]) => (
        <button type="button" key={key} aria-pressed={key === panel} onClick={() => open(key)}>
          {title}
        </button>
      ))}
    </nav>
  );
  return { panel, open, tabs };
}

export function CalculatorExamples({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <CasePicker close={onClose} /> : null;
}

function CasePicker({ close }: { close: () => void }) {
  const { mode, loadCase, loadExample, isBusy } = useApp();
  const [chosen, setChosen] = useState('budget');
  const entry = CASES.find((row) => row.id === chosen)!;
  return (
    <Modal title="Учебные примеры" onClose={close}>
      <p className="dialog-text">
        {mode === 'examples'
          ? 'Выберите готовую задачу для эксперимента в этом браузере.'
          : 'На сервере будет создан черновик расчёта с готовыми данными.'}{' '}
        Свои черновики вы найдёте в разделе «Мои расчёты».
      </p>
      {mode === 'examples' ? (
        <>
          <select
            className="input"
            aria-label="Учебный пример"
            value={chosen}
            onChange={(event) => setChosen(event.target.value)}
          >
            {CASES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
          <p>{entry.description}</p>
          <p>
            <strong>Что должно получиться</strong>
            <br />
            {entry.expected}
          </p>
          <Button
            disabled={isBusy}
            onClick={() => {
              close();
              void loadCase(chosen);
            }}
          >
            Загрузить пример
          </Button>
        </>
      ) : (
        <div className="calc-pick">
          {(['budget', 'cash'] as const).map((id) => (
            <Button
              key={id}
              disabled={isBusy}
              onClick={() => {
                close();
                void loadExample(id);
              }}
            >
              {id === 'budget' ? 'Бюджет на год' : 'Календарь платежей'}
            </Button>
          ))}
        </div>
      )}
    </Modal>
  );
}

// «Назад» внутри HashRouter не вызывает beforeunload. Храним правки только в памяти этой вкладки,
// пока открыт тот же сеанс. Восстановление возможно только после загрузки той же версии из источника.
let interruptedEdit: { plan: Plan; scenario: string; mode: ApiMode; session: string | null } | null = null;

export function Layout() {
  const {
    ready,
    mode,
    currentPlan,
    runStage,
    isRunning,
    isSaving,
    isLoadingPlan,
    isBusy,
    activeScenario,
    setActiveScenario,
    updatePlan,
    showToast,
    dirty,
    stale,
    saveDraft,
    calculate,
    openModeDialog,
    caseHint,
    clearCaseHint,
  } = useApp();
  const selectedScenarios = currentPlan?.selectedScenarios ?? [];
  const [plansOpen, setPlansOpen] = useState(false);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const firstLoad = useRef(true);
  const location = useLocation();
  const navigate = useNavigate();
  const [returnTo] = useState<string>(() => {
    const path = location.state?.returnTo;
    return typeof path === 'string' && /^\/exchange(?:\?|$)/.test(path) ? path : '/exchange';
  });
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname, location.search]);
  useLayoutEffect(() => {
    if (!ready) return;
    if (firstLoad.current) {
      firstLoad.current = false;
      const previous = interruptedEdit;
      if (
        previous &&
        currentPlan &&
        previous.mode === mode &&
        previous.session === readToken() &&
        previous.plan.id === currentPlan.id &&
        previous.plan.revision === currentPlan.revision
      ) {
        updatePlan((draft) => Object.assign(draft, previous.plan));
        setActiveScenario(previous.scenario);
        showToast('Восстановлены несохранённые изменения.', 'info');
        return;
      }
    }
    interruptedEdit =
      dirty && currentPlan
        ? { plan: currentPlan, scenario: activeScenario, mode, session: readToken() }
        : null;
  }, [ready, dirty, currentPlan, activeScenario, mode]);

  function returnToDesk() {
    interruptedEdit = null;
    navigate(returnTo);
  }

  async function saveAndReturn() {
    if (await saveDraft()) returnToDesk();
    else setLeaving(false);
  }

  if (!ready) {
    return <FullPageLoader />;
  }

  const busyLabel = isRunning
    ? (runStage ?? 'Идёт расчёт…')
    : isSaving
      ? 'Сохраняем черновик…'
      : isLoadingPlan
        ? 'Загружаем данные…'
        : null;
  return (
    <div className="ng-work ng-calculator">
      <header className="calc-head">
        <div className="calc-mast">
          <div className="calc-width">
            <Link
              to={returnTo}
              className="calc-back"
              aria-disabled={isBusy}
              onClick={(event) => {
                if (isBusy || dirty) event.preventDefault();
                if (!isBusy && dirty) setLeaving(true);
              }}
            >
              <Icon name="arrow" size={16} /> В кабинет
            </Link>
            <strong>Калькулятор бюджета</strong>
            <button className="calc-mode" onClick={openModeDialog} title="Изменить режим работы">
              {mode === 'examples' ? 'Локально' : 'Сервер'} <Icon name="chevron" size={14} />
            </button>
          </div>
        </div>
        <div className="calc-width calc-route">
          <nav aria-label="Расчёт бюджета">
            {NAV_ITEMS.map((item, index) => (
              <NavLink key={item.to} to={item.to}>
                <span aria-hidden="true">{index + 1}</span>
                {item.label}
              </NavLink>
            ))}
          </nav>
          <select
            className="input"
            aria-label="Раздел калькулятора"
            value={location.pathname}
            onChange={(event) => navigate(event.target.value)}
          >
            {NAV_ITEMS.map((item, index) => (
              <option key={item.to} value={item.to}>
                {index + 1}. {item.label}
              </option>
            ))}
            {location.pathname === '/checks' && <option value="/checks">Проверки</option>}
          </select>
          <Button size="sm" variant="ghost" onClick={() => setExamplesOpen(true)}>
            <Icon name="layers" size={16} />
            Примеры
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setPlansOpen(true)}>
            <Icon name="document" size={16} />
            Мои расчёты
          </Button>
        </div>
      </header>
      {currentPlan && (
        <div className="calc-width calc-context">
          <div className="calc-name">
            <strong>{currentPlan.name}</strong>
            <small>
              Версия {currentPlan.revision} · {formatDateTime(currentPlan.updatedAt)} · {currentPlan.year} г.
              · {scenariosSummary(selectedScenarios)}
            </small>
          </div>
          {dirty ? (
            <Badge tone="warning">Не сохранено</Badge>
          ) : stale ? (
            <Badge tone="warning">Нужен пересчёт</Badge>
          ) : null}
          <div className="calc-actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void saveDraft()}
              disabled={!dirty || !!busyLabel}
            >
              {isSaving ? 'Сохраняем…' : 'Сохранить'}
            </Button>
            <Button size="sm" onClick={() => void calculate()} disabled={!!busyLabel}>
              {isRunning ? 'Расчёт…' : 'Рассчитать'} <Icon name="arrow" size={15} />
            </Button>
          </div>
        </div>
      )}

      <main className="main" id="main-content">
        {busyLabel ? <ProgressStrip label={busyLabel} /> : null}
        {caseHint ? (
          <div className="case-hint" role="note">
            <Icon name="info" size={17} />
            <span>{caseHint}</span>
            <button type="button" className="icon-btn" aria-label="Скрыть подсказку" onClick={clearCaseHint}>
              <Icon name="close" size={16} />
            </button>
          </div>
        ) : null}
        <ErrorBanner />
        <Outlet />
      </main>
      <footer className="calc-width calc-foot">
        <span>Инструменты</span>
        <Link to="/checks">Проверить расчёт на учебных данных</Link>
        <button type="button" className="text-link" onClick={openModeDialog}>
          Источник данных
        </button>
      </footer>
      <Toast />
      <ConfirmDialog />
      <ModeDialog />
      <PlansDialog open={plansOpen} onClose={() => setPlansOpen(false)} />
      <CalculatorExamples open={examplesOpen} onClose={() => setExamplesOpen(false)} />
      {leaving && (
        <Modal
          title="Сохранить изменения перед выходом?"
          size="lg"
          onClose={() => {
            if (!isBusy) setLeaving(false);
          }}
          footer={
            <>
              <Button variant="ghost" disabled={isBusy} onClick={() => setLeaving(false)}>
                Остаться
              </Button>
              <Button variant="secondary" disabled={isBusy} onClick={returnToDesk}>
                Выйти без сохранения
              </Button>
              <Button disabled={isBusy} onClick={() => void saveAndReturn()}>
                {isSaving ? 'Сохраняем…' : 'Сохранить и вернуться'}
              </Button>
            </>
          }
        >
          <p className="dialog-text calc-leave-note">
            Можно сохранить расчёт «{currentPlan?.name}»{' '}
            {mode === 'examples' ? 'в этом браузере' : 'на сервере калькулятора'}. План на согласовании
            останется без изменений.
          </p>
        </Modal>
      )}
    </div>
  );
}
