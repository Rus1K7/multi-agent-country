import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useOutletContext } from 'react-router-dom';
import { exchangeApi, type SessionUser } from '../api/exchangeClient';
import { readToken, writeToken } from '../api/session';
import { TextField } from '../components/fields';
import { Button, Card, CardHead, Icon } from '../components/ui';
import { messageOf } from '../lib/actions';
import { ApiError } from '../types';

/** Свой каталог есть у четырёх отраслей, Минфин видит согласованные паспорта. */
const CATALOG_SEATS = ['HEALTH', 'SCIENCE', 'EDU', 'LABOUR', 'FINANCE'];

interface Seat {
  user: SessionUser;
  /** Сессия закончилась: данные ведомства убираются с экрана. */
  leave: () => void;
}

export function useSeat(): Seat {
  return useOutletContext<Seat>();
}

/** Рабочее место ведомства: вход, шапка и разделы. Общее для обмена и базы знаний. */
export function SeatShell() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checking, setChecking] = useState(() => Boolean(readToken()));

  const [failure, setFailure] = useState<string | null>(null);

  const restore = useCallback(() => {
    if (!readToken()) return;
    exchangeApi
      .me()
      .then((next) => {
        setUser(next);
        setFailure(null);
      })
      .catch((error: unknown) => {
        // Сервер мог не ответить, но вход ещё действует: форма входа здесь сбила бы с толку.
        if (error instanceof ApiError && error.status === 401) {
          writeToken(null);
          setFailure(null);
        } else {
          setFailure(messageOf(error));
        }
      })
      .finally(() => setChecking(false));
  }, []);

  useEffect(restore, [restore]);

  useEffect(() => {
    const previous = document.title;
    document.title = `Нордгард — обмен агентов${user ? `, ${user.agency_name}` : ''}`;
    return () => {
      document.title = previous;
    };
  }, [user]);

  const leave = useCallback(() => {
    writeToken(null);
    setUser(null);
  }, []);

  function logout(): void {
    exchangeApi.logout().catch(() => undefined).finally(leave);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/exchange" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-word">НОРДГАРД</span>
            <span className="brand-divider" aria-hidden="true">/</span>
            <span className="brand-sub">{user ? user.agency_name : 'Обмен ведомств'}</span>
          </Link>
          <div className="topbar-meta">
            {user ? (
              <>
                <span>{user.name}</span>
                <button type="button" className="exchange-logout" onClick={logout}>
                  Выйти
                </button>
              </>
            ) : (
              <span>Учебные данные</span>
            )}
          </div>
        </div>
      </header>
      {user ? (
        <nav className="tabs" aria-label="Разделы ведомства">
          <div className="tabs-inner">
            <div className="tabs-links">
              <NavLink to="/exchange" className={({ isActive }) => `tab ${isActive ? 'is-active' : ''}`}>
                <Icon name="external" size={17} />
                <span>Обмен агентов</span>
              </NavLink>
              <NavLink to="/knowledge" className={({ isActive }) => `tab ${isActive ? 'is-active' : ''}`}>
                <Icon name="layers" size={17} />
                <span>База знаний</span>
              </NavLink>
              {CATALOG_SEATS.includes(user.agency) ? (
                <NavLink to="/indicators" className={({ isActive }) => `tab ${isActive ? 'is-active' : ''}`}>
                  <Icon name="document" size={17} />
                  <span>Показатели</span>
                </NavLink>
              ) : null}
            </div>
          </div>
        </nav>
      ) : null}
      <main className="main" id="main-content">
        {checking ? null : user ? (
          <Outlet context={{ user, leave } satisfies Seat} />
        ) : failure ? (
          <Card className="exchange-login">
            <CardHead title="Не удалось открыть рабочее место" subtitle="Вход сохранён, повторно вводить пароль не нужно." />
            <p className="field-error" role="alert">{failure}</p>
            <div className="card-footer-actions">
              <Button onClick={restore}>Повторить</Button>
            </div>
          </Card>
        ) : (
          <LoginForm
            onLogin={(token, next) => {
              writeToken(token);
              setUser(next);
            }}
          />
        )}
      </main>
    </div>
  );
}

function LoginForm({ onLogin }: { onLogin: (token: string, user: SessionUser) => void }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const reply = await exchangeApi.login(login.trim(), password);
      onLogin(reply.token, reply.user);
    } catch (reason) {
      setError(messageOf(reason));
      setBusy(false);
    }
  }

  return (
    <Card className="exchange-login">
      <CardHead
        title="Вход для ведомств"
        subtitle="Каждое ведомство видит только свою часть обмена. Чтобы показать два сеанса, войдите во второй вкладке от другого ведомства."
      />
      <form onSubmit={(event) => void submit(event)}>
        <TextField label="Логин" value={login} onValueChange={setLogin} disabled={busy} required />
        <div className="field">
          <label htmlFor="exchange-password" className="field-label">
            Пароль<span className="required" aria-hidden="true"> *</span>
          </label>
          <div className="input-wrap">
            <input
              id="exchange-password"
              type="password"
              className="input"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              disabled={busy}
            />
          </div>
        </div>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        <Button type="submit" disabled={busy || !login.trim() || !password}>
          {busy ? 'Входим…' : 'Войти'}
        </Button>
      </form>
      <p className="field-hint">
        Учебные логины: minfin, minzdrav, minnauki, minobr, mintrud, kazna, а также sud, sever, yug, fond, mchs и cb.
        План утверждают kontrol, pravo, parlament и ministr.
        Пароль задан в файле .env.example.
      </p>
      <Link to="/overview" className="text-link">Рабочее место Минфина первой версии</Link>
    </Card>
  );
}
