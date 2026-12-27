import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Outlet, useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { exchangeApi, type SessionUser } from '../api/exchangeClient';
import { readToken, writeToken } from '../api/session';
import { Button, Icon, Modal } from '../components/ui';
import { Panorama, Wordmark } from '../components/Identity';
import { messageOf } from '../lib/actions';
import { DEMO_SEATS } from '../lib/seats';
import { ApiError } from '../types';

const CATALOG_SEATS = ['HEALTH', 'SCIENCE', 'EDU', 'LABOUR', 'FINANCE'];
const ROLES = DEMO_SEATS.map(({ login, title }) => [login, title]);
interface SwitchTarget {
  login: string;
  delivery?: string;
}
interface Seat {
  user: SessionUser;
  leave: () => void;
  switchRole: (login?: string, delivery?: string) => void;
}
export function useSeat(): Seat {
  return useOutletContext<Seat>();
}
interface Account {
  token: string;
  user: SessionUser;
}

const navigation = [
  ['tasks', 'Мои задачи', 'grid'],
  ['atlas', 'Карта плана', 'flag'],
  ['plans', 'Бюджетные планы', 'wallet'],
  ['agencies', 'Ведомства', 'layers'],
  ['knowledge', 'База знаний', 'document'],
] as const;

export function SeatShell() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checking, setChecking] = useState(() => Boolean(readToken()));
  const [failure, setFailure] = useState<string | null>(null);
  const [switching, setSwitching] = useState<SwitchTarget | null>(null);
  const navigate = useNavigate();
  const loc = useLocation();
  const params = new URLSearchParams(loc.search);
  const process = params.get('process') ?? params.get('focus');
  const current =
    loc.pathname === '/knowledge'
      ? 'knowledge'
      : loc.pathname === '/indicators'
        ? 'indicators'
        : loc.pathname === '/protocol'
          ? 'plans'
          : params.get('section') || 'tasks';
  // Только кабинеты, в которые вошли в этой вкладке. Пароли не сохраняются.
  const sessions = useRef(new Map<string, string>());
  const last = useRef<string | null>(process);
  if (loc.pathname === '/exchange') last.current = process;
  const leave = useCallback(() => {
    const active = readToken();
    writeToken(null);
    const tokens = new Set(sessions.current.values());
    if (active) tokens.add(active);
    sessions.current.clear();
    tokens.forEach((token) => {
      void exchangeApi.logout(token).catch(() => undefined);
    });
    last.current = null;
    setUser(null);
    setSwitching(null);
  }, []);

  const restore = useCallback(() => {
    const token = readToken();
    if (!token) return;
    setChecking(true);
    exchangeApi
      .me(token)
      .then((next) => {
        if (token !== readToken()) return;
        sessions.current.set(next.login, token);
        setUser(next);
        setFailure(null);
      })
      .catch((reason) => {
        if (reason instanceof ApiError && reason.status === 401) leave();
        else setFailure(messageOf(reason));
      })
      .finally(() => setChecking(false));
  }, [leave]);

  useEffect(restore, [restore]);
  useEffect(() => {
    document.title = user ? user.agency_name + ' · Нордгард' : 'Вход · Нордгард';
  }, [user]);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [loc.pathname, loc.search]);

  function enter(account: Account) {
    sessions.current.set(account.user.login, account.token);
    writeToken(account.token);
    if (user && process && switching?.delivery && switching.login === account.user.login) {
      // Храним только указатель. Запись должна прийти из журнала нового кабинета.
      navigate('/exchange?section=agencies&process=' + encodeURIComponent(process), {
        replace: true,
        state: { delivery: switching.delivery },
      });
    } else if (user)
      navigate('/exchange' + (last.current ? '?focus=' + encodeURIComponent(last.current) : ''), {
        replace: true,
      });
    setUser(account.user);
    setSwitching(null);
  }
  function url(section: string) {
    if (section === 'knowledge') return '/knowledge';
    const q = new URLSearchParams();
    if (section !== 'tasks') q.set('section', section);
    if (last.current) q.set(params.has('focus') ? 'focus' : 'process', last.current);
    return '/exchange' + (q.size ? '?' + q : '');
  }

  if (!user)
    return (
      <main className="ng-login">
        <div className="ng-poster">
          <Wordmark />
          <div className="ng-welcome">
            <h1>Бюджет Нордгарда</h1>
            <p>
              Подготовьте план, запросите сведения у ведомств и проследите, как их решения меняют выбор
              проектов.
            </p>
          </div>
          <Panorama />
        </div>
        <div className="ng-signin">
          {checking ? (
            <p role="status">Открываем кабинет…</p>
          ) : failure ? (
            <div>
              <p role="alert">{failure}</p>
              <Button onClick={restore}>Повторить</Button>
            </div>
          ) : (
            <LoginForm onLogin={enter} />
          )}
        </div>
      </main>
    );

  return (
    <div className="ng-work">
      <aside className="ng-side">
        <Link to={url('tasks')} className="ng-home">
          <Wordmark />
        </Link>
        <nav aria-label="Основные разделы">
          {navigation.map(([key, label, icon]) => (
            <Link key={key} to={url(key)} aria-current={current === key ? 'page' : undefined}>
              <Icon name={icon} size={19} />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="ng-tools">
          {CATALOG_SEATS.includes(user.agency) && (
            <Link aria-current={current === 'indicators' ? 'page' : undefined} to="/indicators">
              <Icon name="chart" />
              Показатели
            </Link>
          )}
          {user.actions.includes('start_process') && (
            <Link to="/overview">
              <Icon name="external" />
              Калькулятор бюджета
            </Link>
          )}
        </div>
        <div className="ng-account">
          <span className="ng-stamp">{user.agency_name.slice(0, 2).toUpperCase()}</span>
          <span>
            <b>{user.agency_name}</b>
            <small>{user.login}</small>
          </span>
        </div>
      </aside>
      <div className="ng-central">
        <header className="ng-bar">
          <span className="ng-crumb">
            <Icon name="flag" size={16} />
            Учебный режим<span>/</span>
            <strong>{user.agency_name}</strong>
          </span>
          <Button size="sm" variant="secondary" onClick={() => setSwitching({ login: '' })}>
            <Icon name="refresh" size={15} />
            Сменить роль
          </Button>
          <button
            type="button"
            className="ng-exit"
            onClick={() => {
              leave();
              navigate('/exchange', { replace: true });
            }}
          >
            Выйти
          </button>
        </header>
        <main className="main" key={user.login} id="main-content">
          <Outlet
            context={
              {
                user,
                leave,
                switchRole: (login = '', delivery) => setSwitching({ login, delivery }),
              } satisfies Seat
            }
          />
        </main>
      </div>
      {switching !== null && (
        <Modal title="Сменить роль" size="sm" onClose={() => setSwitching(null)}>
          <LoginForm
            initial={switching.login}
            onLogin={enter}
            sessions={sessions.current}
            active={user.login}
          />
        </Modal>
      )}
    </div>
  );
}

function LoginForm({
  onLogin,
  initial = '',
  sessions,
  active,
}: {
  initial?: string;
  onLogin: (account: Account) => void;
  sessions?: Map<string, string>;
  active?: string;
}) {
  const [login, setLogin] = useState(initial);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = login.trim();
  const known = sessions?.get(name);
  function choose(value: string) {
    setLogin(value);
    setError(null);
    setPassword('');
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !name || (!known && !password)) return;
    setBusy(true);
    setError(null);
    try {
      if (known) {
        const user = await exchangeApi.me(known);
        onLogin({ user, token: known });
      } else onLogin(await exchangeApi.login(name, password));
    } catch (reason) {
      if (known && reason instanceof ApiError && reason.status === 401) sessions?.delete(name);
      setError(messageOf(reason));
      setBusy(false);
    }
  }
  return (
    <div className="ng-auth">
      {!sessions && (
        <>
          <span className="ng-kicker">Учебный режим</span>
          <h2>Вход для ведомств</h2>
        </>
      )}
      <p>
        {sessions
          ? 'При первом входе в кабинет нужен пароль. Затем переключайтесь в этой вкладке. «Выйти» завершит все её сеансы.'
          : 'Начните с Минфина, чтобы создать план. Для ответа на запрос выберите своё ведомство.'}
      </p>
      <form onSubmit={submit}>
        <div className="ng-presets">
          {ROLES.filter(([id], i) => id !== active && (i < 3 || sessions?.has(id))).map(([id, title]) => (
            <button
              type="button"
              key={id}
              disabled={busy}
              onClick={() => choose(id)}
              aria-pressed={name === id}
            >
              {title}
              {sessions?.has(id) && <Icon name="check" size={14} />}
            </button>
          ))}
        </div>
        <label className="ng-label">
          Логин
          <input
            className="input"
            list="ng-logins"
            placeholder="Например, minfin"
            value={login}
            autoComplete="username"
            required
            disabled={busy}
            onChange={(e) => choose(e.target.value)}
          />
        </label>
        <datalist id="ng-logins">
          {ROLES.map(([id, label]) => (
            <option value={id} key={id}>
              {label}
            </option>
          ))}
        </datalist>
        {!known && (
          <label className="ng-label">
            Пароль
            <input
              className="input"
              placeholder="Пароль учебного стенда"
              type="password"
              value={password}
              autoComplete="current-password"
              required
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        )}
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || !name || (!known && !password) || active === name}>
          {busy ? 'Входим…' : known ? 'Открыть кабинет' : 'Войти'}
          <Icon name="arrow" />
        </Button>
      </form>
      <label className="ng-directory">
        Все ведомства
        <select
          className="input"
          value={ROLES.some(([id]) => id === name) ? name : ''}
          onChange={(event) => choose(event.target.value)}
          disabled={busy}
        >
          <option value="">Выберите кабинет</option>
          {ROLES.map(([id, title]) => (
            <option key={id} disabled={active === id} value={id}>
              {title} · {id}
            </option>
          ))}
        </select>
      </label>
      {!sessions && (
        <Link to="/overview" aria-label="Рабочее место Минфина первой версии" className="ng-legacy-link">
          <Icon name="external" size={16} />
          Калькулятор бюджета и локальные примеры
        </Link>
      )}
    </div>
  );
}
