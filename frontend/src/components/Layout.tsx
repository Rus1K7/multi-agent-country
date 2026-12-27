import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { formatDateTime } from '../lib/dates';
import { useApp } from '../state/AppContext';
import { Wordmark } from './Identity';
import { ExamplesSelect } from './ExamplesSelect';
import { ExamplesDialog, ModeDialog, PlansDialog } from './dialogs';
import { Badge, Button, ConfirmDialog, ErrorBanner, FullPageLoader, Icon, ProgressStrip, Toast } from './ui';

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
    ? (runStage ?? 'Идёт расчёт…')
    : isSaving
      ? 'Сохраняем черновик…'
      : isLoadingPlan
        ? 'Загружаем данные…'
        : null;
  const year = currentPlan?.year ?? '2027';

  return (
    <div className="ng-work ng-calculator">
      <aside className="ng-side">
        <Link to="/overview" className="ng-home">
          <Wordmark />
        </Link>
        <span className="ng-sidebar-label">Калькулятор бюджета</span>
        <nav aria-label="Расчёт бюджета">
          {NAV_ITEMS.map((item) => (
            <NavLink to={item.to} key={item.to}>
              <Icon name={item.icon} />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="ng-tools">
          <Link to="/checks">
            <Icon name="check" />
            Проверки ТЗ
          </Link>
          {dirty || isRunning || isSaving ? (
            <a
              href="#/exchange"
              target="_blank"
              rel="noreferrer"
              title="Открыть в новой вкладке, сохранив текущую работу"
            >
              <Icon name="external" />К согласованиям
            </a>
          ) : (
            <Link to="/exchange">
              <Icon name="arrow" />К согласованиям
            </Link>
          )}
        </div>
      </aside>
      <div className="ng-central">
        <header className="ng-bar">
          <div className="ng-crumb">
            <Icon name="wallet" size={17} />
            Расчёт бюджета <span>/</span>
            <strong>{year} г. · млн</strong>
          </div>
          <ExamplesSelect />
          <Button variant="ghost" size="sm" onClick={() => setExamplesOpen(true)}>
            <Icon name="layers" size={16} />
            Примеры
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setPlansOpen(true)}>
            <Icon name="document" size={16} />
            Планы
          </Button>
        </header>
        <div className="plan-meta">
          <div className="plan-meta-inner">
            <div className="plan-meta-main">
              {currentPlan ? (
                <>
                  <span className="plan-name">{currentPlan.name}</span>
                  <span className="plan-meta-sep" aria-hidden="true">
                    ·
                  </span>
                  <span>версия {currentPlan.revision}</span>
                  <span className="plan-meta-sep" aria-hidden="true">
                    ·
                  </span>
                  <span>от {formatDateTime(currentPlan.updatedAt)}</span>
                  <span className="plan-meta-sep" aria-hidden="true">
                    ·
                  </span>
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
            <span>Нордгард · Калькулятор бюджета</span>
            <span className="footer-links">
              <Link to="/checks">Проверки ТЗ</Link>
              <Link to="/history">История расчётов</Link>
            </span>
          </div>
        </footer>
      </div>
      <Toast />
      <ConfirmDialog />
      <ModeDialog />
      <PlansDialog open={plansOpen} onClose={() => setPlansOpen(false)} />
      <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)} />
    </div>
  );
}
