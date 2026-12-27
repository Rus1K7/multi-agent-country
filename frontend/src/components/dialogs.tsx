import { useEffect, useState } from 'react';
import { getCase, CASES, CASE_GROUPS } from '../data/cases';
import { formatDateTime } from '../lib/dates';
import { exchangeApi, type SessionUser } from '../api/exchangeClient';
import { getServerBaseUrl, setServerBaseUrl } from '../api/serverClient';
import { readToken, writeToken } from '../api/session';
import { messageOf } from '../lib/actions';
import { useApp } from '../state/AppContext';
import type { ApiMode, PlanSummary } from '../types';
import { TextField } from './fields';
import { Badge, Button, Icon, InfoNote, Modal } from './ui';

export function ModeDialog() {
  const { modeDialogOpen } = useApp();
  if (!modeDialogOpen) return null;
  return <ModeDialogContent />;
}

function ModeDialogContent() {
  const {
    mode,
    setMode,
    closeModeDialog,
    updateServerUrl,
    resetDemo,
    isLoadingPlan,
    ready,
  } = useApp();
  const [selectedMode, setSelectedMode] = useState<ApiMode>(mode);
  const [serverUrl, setServerUrl] = useState(() => getServerBaseUrl());
  const [saving, setSaving] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [login, setLogin] = useState('minfin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const signedIn = user?.agency === 'FINANCE';

  // Во вкладке мог остаться вход, в том числе другого ведомства.
  useEffect(() => {
    if (!readToken()) return;
    let active = true;
    exchangeApi.me().then((next) => { if (active) setUser(next); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  async function apply(): Promise<void> {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      if (selectedMode === 'server') {
        setServerBaseUrl(serverUrl);
        if (!signedIn) {
          const reply = await exchangeApi.login(login.trim(), password);
          if (reply.user.agency !== 'FINANCE') {
            setError('Это рабочее место Минфина. Другие ведомства работают в разделе «Обмен агентов».');
            return;
          }
          writeToken(reply.token);
          setUser(reply.user);
        }
        await updateServerUrl(serverUrl);
      }
      if (selectedMode !== mode) {
        await setMode(selectedMode);
      }
      closeModeDialog();
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Режим работы"
      kicker="Интерфейс Минфина"
      size="lg"
      onClose={closeModeDialog}
      footer={
        <>
          <Button variant="ghost" onClick={closeModeDialog}>
            Отмена
          </Button>
          <Button
            onClick={() => void apply()}
            disabled={saving || isLoadingPlan || !ready || (selectedMode === 'server' && !signedIn && (!login.trim() || !password))}
          >
            {saving || isLoadingPlan ? 'Применяем…' : 'Применить'}
          </Button>
        </>
      }
    >
      <p className="dialog-text">
        Режим определяет, откуда интерфейс получает планы, расчёты и историю. Активный режим
        всегда указан рядом с заголовком.
      </p>
      <div className="mode-options" role="radiogroup" aria-label="Режим работы">
        <label className={`mode-option ${selectedMode === 'examples' ? 'is-selected' : ''}`}>
          <input
            type="radio"
            name="app-mode"
            value="examples"
            checked={selectedMode === 'examples'}
            onChange={() => setSelectedMode('examples')}
          />
          <span className="mode-option-icon">
            <Icon name="layers" size={22} />
          </span>
          <span>
            <strong>Локальные примеры</strong>
            <span>
              {CASES.length} контрольных примеров ТЗ встроены в приложение. Работает без
              сервера; демонстрационный расчёт выполняется в браузере.
            </span>
          </span>
        </label>
        <label className={`mode-option ${selectedMode === 'server' ? 'is-selected' : ''}`}>
          <input
            type="radio"
            name="app-mode"
            value="server"
            checked={selectedMode === 'server'}
            onChange={() => setSelectedMode('server')}
          />
          <span className="mode-option-icon">
            <Icon name="external" size={22} />
          </span>
          <span>
            <strong>Сервер FastAPI</strong>
            <span>
              Все планы, запуски, проверки и факты приходят по API. Ответы примеров в этом
              режиме не подменяют ответ сервера.
            </span>
          </span>
        </label>
      </div>
      {selectedMode === 'server' ? (
        <div className="server-config">
          <label className="field-label" htmlFor="server-url">
            Адрес API
          </label>
          <div className="server-url-row">
            <div className="input-wrap">
              <input
                id="server-url"
                className="input"
                value={serverUrl}
                onChange={(event) => setServerUrl(event.target.value)}
                placeholder="http://localhost:8000"
              />
            </div>
          </div>
          <p className="field-hint">
            Путь /api добавляется автоматически. Сервер должен реализовывать контракт из
            docs/API.md и разрешать CORS для этого адреса.
          </p>
          {signedIn ? (
            <p className="field-hint">Вход выполнен: {user.name}.</p>
          ) : (
            <div className="form-grid form-grid--2">
              <TextField label="Логин Минфина" value={login} onValueChange={setLogin} disabled={saving} required />
              <div className="field">
                <label htmlFor="mode-password" className="field-label">
                  Пароль<span className="required" aria-hidden="true"> *</span>
                </label>
                <div className="input-wrap">
                  <input
                    id="mode-password"
                    type="password"
                    className="input"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="current-password"
                    disabled={saving}
                  />
                </div>
              </div>
            </div>
          )}
          {signedIn ? null : <p className="field-hint">Учебный пароль задан в файле .env.example.</p>}
          {error ? <p className="field-error" role="alert">{error}</p> : null}
        </div>
      ) : null}
      {selectedMode === 'examples' ? (
        <div className="mode-reset">
          <InfoNote tone="info" title="Учебные данные">
            Черновики, копии и история запусков хранятся только в этом браузере. Сброс удалит
            их без возможности восстановления.
          </InfoNote>
          <Button variant="secondary" size="sm" onClick={() => void resetDemo()}>
            Сбросить учебные данные
          </Button>
        </div>
      ) : null}
    </Modal>
  );
}

export function PlansDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return <PlansDialogContent onClose={onClose} />;
}

function PlansDialogContent({ onClose }: { onClose: () => void }) {
  const { api, currentPlan, openPlan, mode } = useApp();
  const [plans, setPlans] = useState<PlanSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .listPlans()
      .then((list) => {
        if (active) setPlans(list);
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : 'Не удалось загрузить список планов.');
        }
      });
    return () => {
      active = false;
    };
  }, [api]);

  async function selectPlan(planId: string): Promise<void> {
    setOpeningId(planId);
    try {
      await openPlan(planId);
      onClose();
    } finally {
      setOpeningId(null);
    }
  }

  return (
    <Modal
      title="Сохранённые планы"
      kicker={mode === 'examples' ? 'Локальное рабочее место' : 'Сервер FastAPI'}
      size="lg"
      onClose={onClose}
      footer={
        <Button variant="ghost" onClick={onClose}>
          Закрыть
        </Button>
      }
    >
      {error ? <InfoNote tone="danger">{error}</InfoNote> : null}
      {!plans && !error ? (
        <div className="loading-inline">
          <span className="spinner spinner--small" aria-hidden="true" />
          Загружаем планы…
        </div>
      ) : null}
      {plans && plans.length === 0 ? (
        <p className="dialog-text">
          Сохранённых планов пока нет. Создайте черновик или откройте учебный пример.
        </p>
      ) : null}
      {plans && plans.length > 0 ? (
        <ul className="plan-list">
          {plans.map((plan) => {
            const isCurrent = currentPlan?.id === plan.id;
            const caseId = plan.id.startsWith('case:') ? plan.id.slice(5) : null;
            const caseDefinition = caseId ? getCase(caseId) : null;
            return (
              <li key={plan.id} className={`plan-list-item ${isCurrent ? 'is-current' : ''}`}>
                <div className="plan-list-main">
                  <div className="plan-list-title">
                    {plan.name}
                    {isCurrent ? <Badge tone="success">текущий</Badge> : null}
                    {plan.kind === 'cash' ? <Badge tone="gold">касса</Badge> : null}
                    {caseId ? <Badge tone="info">{caseId}</Badge> : null}
                  </div>
                  <div className="plan-list-meta">
                    {plan.year} г. · версия {plan.revision} · {formatDateTime(plan.updatedAt)}
                    {caseDefinition ? ` · ${caseDefinition.label}` : ''}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isCurrent || openingId === plan.id || !plan.id}
                  onClick={() => void selectPlan(plan.id)}
                >
                  {isCurrent ? 'Открыт' : openingId === plan.id ? 'Открываем…' : 'Открыть'}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Modal>
  );
}

export function ExamplesDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return <ExamplesDialogContent onClose={onClose} />;
}

function ExamplesDialogContent({ onClose }: { onClose: () => void }) {
  const { mode, loadCase, loadExample, isLoadingPlan } = useApp();
  const [loadingId, setLoadingId] = useState<string | null>(null);

  async function chooseCase(caseId: string): Promise<void> {
    if (loadingId) return;
    setLoadingId(caseId);
    try {
      await loadCase(caseId);
      onClose();
    } finally {
      setLoadingId(null);
    }
  }

  async function chooseExample(example: 'budget' | 'cash'): Promise<void> {
    if (loadingId) return;
    setLoadingId(example);
    try {
      await loadExample(example);
      onClose();
    } finally {
      setLoadingId(null);
    }
  }

  return (
    <Modal
      title={mode === 'examples' ? 'Учебные примеры' : 'Учебные примеры с сервера'}
      kicker="Контрольные данные ТЗ"
      size="xl"
      onClose={onClose}
      footer={
        <Button variant="ghost" onClick={onClose}>
          Закрыть
        </Button>
      }
    >
      {mode === 'server' ? (
        <>
          <p className="dialog-text">
            В режиме сервера приложение запросит создание плана из примера через
            POST /api/plans. Готовые ответы локальных кейсов не используются.
          </p>
          <div className="server-example-grid">
            <Button
              variant="secondary"
              onClick={() => void chooseExample('budget')}
              disabled={Boolean(loadingId) || isLoadingPlan}
            >
              {loadingId === 'budget' ? 'Загружаем…' : 'Пример budget'}
            </Button>
            <Button
              variant="secondary"
              onClick={() => void chooseExample('cash')}
              disabled={Boolean(loadingId) || isLoadingPlan}
            >
              {loadingId === 'cash' ? 'Загружаем…' : 'Пример cash'}
            </Button>
          </div>
          <InfoNote tone="warning" title="Нужен FastAPI">
            Сервер не входит в комплект фронтенда. Адрес API можно изменить в режиме работы.
          </InfoNote>
        </>
      ) : (
        <div className="examples-list">
          {CASE_GROUPS.map((group) => {
            const cases = CASES.filter((entry) => entry.group === group);
            if (cases.length === 0) return null;
            return (
              <section key={group} className="examples-group">
                <h3 className="examples-group-title">{group}</h3>
                <div className="examples-grid">
                  {cases.map((entry) => (
                    <article
                      key={entry.id}
                      className={`example-card ${entry.id === 'missing_value' ? 'example-card--warning' : ''}`}
                    >
                      <div className="example-card-head">
                        <Badge tone="info">{entry.id}</Badge>
                        <span className="example-card-title">{entry.title}</span>
                      </div>
                      <p>{entry.description}</p>
                      <p className="example-expected">
                        <strong>Ожидаемый результат:</strong> {entry.expected}
                      </p>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void chooseCase(entry.id)}
                        disabled={Boolean(loadingId) || isLoadingPlan}
                      >
                        {loadingId === entry.id ? 'Загружаем…' : 'Загрузить пример'}
                      </Button>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
