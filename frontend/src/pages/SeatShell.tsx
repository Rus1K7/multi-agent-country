import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Outlet, useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { exchangeApi, type SessionUser } from '../api/exchangeClient';
import { readToken, writeToken } from '../api/session';
import { Button, Icon, Modal } from '../components/ui';
import { City, DeskIcon, deskColor, deskOf } from '../components/DeskIdentity';
import { Panorama, Wordmark } from '../components/Identity';
import { messageOf } from '../lib/actions';
import { DEMO_SEATS } from '../lib/seats';
import { ApiError } from '../types';

const CATALOG_SEATS = ['HEALTH', 'SCIENCE', 'EDU', 'LABOUR', 'FINANCE'];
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
  const [menu, setMenu] = useState(false);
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
    document.title = user
      ? (deskOf(user.login)?.title ?? user.agency_name) + ' · Нордгард'
      : 'Вход · Нордгард';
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

  const identity = deskOf(user.login);
  const links = navigation.map(([key, label, icon]) => (
    <Link
      key={key}
      to={url(key)}
      aria-current={current === key ? 'page' : undefined}
      onClick={() => setMenu(false)}
    >
      <Icon name={icon} size={18} />
      {label}
    </Link>
  ));
  const tools = (
    <>
      {CATALOG_SEATS.includes(user.agency) && (
        <Link
          aria-current={current === 'indicators' ? 'page' : undefined}
          to="/indicators"
          onClick={() => setMenu(false)}
        >
          <Icon name="chart" size={18} />
          Показатели
        </Link>
      )}
      {user.actions.includes('start_process') && (
        <Link to="/overview" className="desk-sandbox" title="Отдельный расчёт без согласования с ведомствами">
          Калькулятор бюджета
          <Icon name="external" size={16} />
        </Link>
      )}
    </>
  );
  function signOut() {
    setMenu(false);
    leave();
    navigate('/exchange', { replace: true });
  }
  return (
    <div className="ng-work desk" style={deskColor(user.login)}>
      <header className="desk-header">
        <div className="desk-strip">
          <div className="desk-content">
            <City />
            <Link to={url('tasks')} className="desk-logo" aria-label="Нордгард">
              <Wordmark />
            </Link>
            <div className="ng-account">
              <DeskIcon login={user.login} />
              <div>
                <b>{identity?.title ?? user.agency_name}</b>
                <small>
                  {user.login} <span>· {identity?.role ?? user.agency_name}</span>
                </small>
              </div>
            </div>
            <div className="desk-controls">
              {user.login !== 'minfin' && sessions.current.has('minfin') && (
                <button className="desk-back" type="button" onClick={() => setSwitching({ login: 'minfin' })}>
                  В Минфин
                </button>
              )}
              <button type="button" className="desk-switch" onClick={() => setSwitching({ login: '' })}>
                <Icon name="refresh" size={16} />
                Сменить роль
              </button>
              <button type="button" className="desk-signout" onClick={signOut}>
                Выйти
              </button>
            </div>
          </div>
        </div>
        <nav className="desk-nav desk-content" aria-label="Основные разделы">
          {links}
          {tools}
          <button type="button" aria-haspopup="dialog" className="desk-menu" onClick={() => setMenu(true)}>
            Меню
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <path d="M1 4h16M1 9h16M1 14h16" stroke="currentColor" strokeWidth="1.7" />
            </svg>
          </button>
        </nav>
      </header>
      <main className="main desk-content" key={user.login} id="main-content">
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
      {menu && (
        <Modal title="Меню" size="sm" onClose={() => setMenu(false)}>
          <nav aria-label="Все разделы" className="desk-all">
            {links}
            {tools}
            <button type="button" onClick={signOut}>
              Выйти
            </button>
          </nav>
        </Modal>
      )}
      {switching !== null && (
        <Modal title="Сменить роль" size="sm" onClose={() => setSwitching(null)}>
          <LoginForm
            initial={switching.login}
            onLogin={enter}
            sessions={sessions.current}
            active={user.login}
            delivery={!!switching.delivery}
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
  delivery,
}: {
  delivery?: boolean;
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
  const chosen = deskOf(name);
  const direct = !!initial && name === initial;
  const frequent = DEMO_SEATS.filter(
    ({ login }) =>
      login !== active &&
      (!sessions || !sessions.has(login)) &&
      ['minfin', 'minnauki', 'minzdrav', 'kontrol'].includes(login),
  );
  const recent = DEMO_SEATS.filter(({ login }) => login !== active && sessions?.has(login));
  const presets = [...recent, ...frequent].slice(0, 4);
  return (
    <div className="ng-auth" style={deskColor(name || 'minfin')}>
      {!sessions && (
        <>
          <span className="ng-kicker">Учебный режим</span>
          <h2>Вход для ведомств</h2>
          <p>Начните в Минфине, чтобы создать план. Для ответа на запрос войдите в своё ведомство.</p>
        </>
      )}
      <form onSubmit={submit}>
        {!direct && (
          <div className="desk-presets">
            {presets.map(({ login: id, title }) => (
              <button
                type="button"
                key={id}
                disabled={busy}
                style={deskColor(id)}
                onClick={() => choose(id)}
                aria-pressed={name === id}
              >
                <DeskIcon login={id} />
                <span>{title}</span>
                {sessions?.has(id) && <Icon name="check" size={15} />}
              </button>
            ))}
          </div>
        )}
        {direct && chosen ? (
          <section className="desk-pass">
            <span>
              {delivery ? 'Открыть то же сообщение из кабинета' : 'Текущий кабинет'} ·{' '}
              {deskOf(active ?? '')?.title || active}
            </span>
            <div>
              <DeskIcon login={name} />
              <div>
                <b>{chosen.title}</b>
                <small>{chosen.role}</small>
              </div>
            </div>
          </section>
        ) : (
          <select
            className="input desk-directory"
            aria-label="Все ведомства"
            value={chosen ? name : ''}
            onChange={(event) => choose(event.target.value)}
            disabled={busy}
          >
            <option value="">Все кабинеты</option>
            {DEMO_SEATS.map(({ login: id, title }) => (
              <option key={id} disabled={active === id} value={id}>
                {title} · {id}
                {sessions?.has(id) ? ' ✓' : ''}
              </option>
            ))}
          </select>
        )}
        <div className="desk-fields">
          <label className="ng-label">
            Логин
            <input
              className="input"
              placeholder="Например, minfin"
              value={login}
              autoComplete="username"
              required
              disabled={busy}
              onChange={(e) => choose(e.target.value)}
            />
          </label>
          {!known && (
            <label className="ng-label">
              Пароль
              <input
                className="input"
                placeholder="Пароль стенда"
                type="password"
                value={password}
                autoComplete="current-password"
                required
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          )}
        </div>
        {sessions && (
          <p className="desk-session">
            {known
              ? 'Вы уже вошли в этот кабинет. Повторно вводить пароль не нужно.'
              : 'Введите пароль один раз, чтобы переключаться между кабинетами в этой вкладке.'}{' '}
            Выход завершит все сеансы.
          </p>
        )}
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || !name || (!known && !password) || active === name}>
          {busy ? 'Входим…' : known ? 'Открыть кабинет' : 'Войти'} <Icon name="arrow" />
        </Button>
      </form>
      {!sessions && (
        <Link to="/overview" aria-label="Рабочее место Минфина первой версии" className="ng-legacy-link">
          <Icon name="external" size={16} />
          Калькулятор бюджета без согласования
        </Link>
      )}
    </div>
  );
}
