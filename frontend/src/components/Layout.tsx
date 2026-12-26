import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { formatDateTime } from '../lib/dates';
import { useApp } from '../state/AppContext';
import { ExamplesSelect } from './ExamplesSelect';
import { ExamplesDialog, ModeDialog, PlansDialog } from './dialogs';
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorBanner,
  FullPageLoader,
  Icon,
  ProgressStrip,
  Toast,
} from './ui';

const NAV_ITEMS = [
  { to: '/overview', label: 'Обзор', icon: 'grid' as const },
  { to: '/budget', label: 'Бюджет', icon: 'wallet' as const },
  { to: '/obligations', label: 'Обязательства', icon: 'calendar' as const },
  { to: '/applications', label: 'Заявки', icon: 'document' as const },
  { to: '/result', label: 'Результат', icon: 'chart' as const },
  { to: '/history', label: 'История', icon: 'history' as const },
];

function scenariosSummary(codes: string[]): string {
  if (codes.length === 0) return 'сценарии не выбраны';
  if (codes.length === 4 && ['S1', 'S2', 'S3', 'S4'].every((code) => codes.includes(code))) {
    return 'S1–S4';
  }
  return codes.join(', ');
}

export function Layout() {
  const {
    ready,
    mode,
    currentPlan,
    runStage,
    isRunning,
    isSaving,
    isLoadingPlan,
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

  if (!ready) {
    return <FullPageLoader />;
  }

  const busyLabel = isRunning
    ? runStage ?? 'Идёт расчёт…'
    : isSaving
      ? 'Сохраняем черновик…'
      : isLoadingPlan
        ? 'Загружаем данные…'
        : null;
  const year = currentPlan?.year ?? '2027';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/overview" className="brand" aria-label="Нордгард — на обзор">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-word">НОРДГАРД</span>
            <span className="brand-divider" aria-hidden="true">/</span>
            <span className="brand-sub">Минфин</span>
          </Link>
          <div className="topbar-meta" aria-label="Параметры рабочего места">
            <span>{year} г.</span>
            <span className="meta-slash">/</span>
            <span>Учебные данные</span>
            <span className="meta-slash">/</span>
            <span>млн денежных единиц</span>
          </div>
        </div>
      </header>

      <nav className="tabs" aria-label="Разделы рабочего места">
        <div className="tabs-inner">
          <div className="tabs-links">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `tab ${isActive ? 'is-active' : ''}`}
              >
                <Icon name={item.icon} size={17} />
                <span>{item.label}</span>
              </NavLink>
            ))}
          </div>
          <div className="tabs-tools">
            {/* Новая вкладка: несохранённый черновик остаётся на месте, вход у обмена свой. */}
            <a href="#/exchange" target="_blank" rel="noreferrer" className="btn btn--ghost btn--sm">
              <Icon name="external" size={16} />
              Обмен агентов
            </a>
            <ExamplesSelect />
            <Button variant="ghost" size="sm" onClick={() => setExamplesOpen(true)}>
              <Icon name="layers" size={16} />
              Примеры
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPlansOpen(true)}>
              <Icon name="document" size={16} />
              Планы
            </Button>
          </div>
        </div>
      </nav>

      <div className="plan-meta">
        <div className="plan-meta-inner">
          <div className="plan-meta-main">
            {currentPlan ? (
              <>
                <span className="plan-name">{currentPlan.name}</span>
                <span className="plan-meta-sep" aria-hidden="true">·</span>
                <span>версия {currentPlan.revision}</span>
                <span className="plan-meta-sep" aria-hidden="true">·</span>
                <span>от {formatDateTime(currentPlan.updatedAt)}</span>
                <span className="plan-meta-sep" aria-hidden="true">·</span>
                <span>в расчёте: {scenariosSummary(selectedScenarios)}</span>
                {dirty ? <Badge tone="warning">не сохранено</Badge> : null}
                {stale ? <Badge tone="warning">нужен пересчёт</Badge> : null}
              </>
            ) : (
              <span className="plan-name">План не выбран</span>
            )}
          </div>
          <div className="plan-meta-actions">
            <button
              type="button"
              className="mode-pill"
              onClick={openModeDialog}
              title="Изменить режим работы"
            >
              <span className="mode-dot" aria-hidden="true" />
              Режим: {mode === 'examples' ? 'локальные примеры' : 'сервер'}
            </button>
            {currentPlan ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void saveDraft()}
                  disabled={!dirty || isSaving || isRunning}
                >
                  {isSaving ? 'Сохраняем…' : 'Сохранить'}
                </Button>
                <Button
                  size="sm"
                  onClick={() => void calculate()}
                  disabled={isRunning || isSaving || isLoadingPlan}
                >
                  {isRunning ? 'Расчёт…' : 'Рассчитать'}
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => setExamplesOpen(true)}>
                Загрузить пример
              </Button>
            )}
          </div>
        </div>
      </div>

      <main className="main" id="main-content">
        {busyLabel ? <ProgressStrip label={busyLabel} /> : null}
        {caseHint ? (
          <div className="case-hint" role="note">
            <Icon name="info" size={17} />
            <span>{caseHint}</span>
            <button
              type="button"
              className="icon-btn"
              aria-label="Скрыть подсказку"
              onClick={clearCaseHint}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        ) : null}
        <ErrorBanner />
        <Outlet />
      </main>

      <footer className="footer">
        <div className="footer-inner">
          <span>Нордгард · рабочее место Минфина · учебный прототип</span>
          <span className="footer-links">
            <Link to="/checks">Проверки ТЗ</Link>
            <Link to="/history">История расчётов</Link>
          </span>
        </div>
      </footer>

      <Toast />
      <ConfirmDialog />
      <ModeDialog />
      <PlansDialog open={plansOpen} onClose={() => setPlansOpen(false)} />
      <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
    </div>
  );
}
