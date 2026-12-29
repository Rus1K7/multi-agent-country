import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, Link, Outlet, useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { exchangeApi, type SessionUser } from '../api/exchangeClient';
import { readToken, writeToken } from '../api/session';
import { Button, Icon, Modal } from '../components/ui';
import { City, DeskIcon, deskColor, deskOf } from '../components/DeskIdentity';
import { Panorama, Wordmark } from '../components/Identity';
import { messageOf } from '../lib/actions';
import { useSeats } from '../api/country';
import { SeatDirectory } from '../components/SeatDirectory';
import { planPath, seatPath } from '../lib/workspace';
import { ApiError } from '../types';


interface SwitchTarget {
  login: string;
  delivery?: string;
  path?: string;
}
interface Seat {
  user: SessionUser;
  leave: () => void;
  switchRole: (login?: string, delivery?: string, path?: string) => void;
}
export function useSeat(): Seat {
  return useOutletContext<Seat>();
}
interface Account {
  token: string;
  user: SessionUser;
}

const architecturePath = '/state?tab=architecture';

export function ArchitectureView({ standalone = false }: { standalone?: boolean }) {
  return (
    <iframe
      className={standalone ? 'ng-c4 ng-c4-public' : 'ng-c4'}
      title="Архитектура C4"
      src="/architecture.html"
      allowFullScreen
    />
  );
}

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
  const registry = useSeats();
  const requested = registry.find(s=>s.login===params.get('seat'))?.login ?? deskOf(params.get('seat')??'')?.login;
  const lastPath = useRef('/exchange');
  if (loc.pathname === '/exchange') lastPath.current = loc.pathname + loc.search;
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
    lastPath.current = '/exchange';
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
    if (!user || !requested) return;
    const q = new URLSearchParams(loc.search);
    q.delete('seat');
    const path = loc.pathname + (q.size ? '?' + q : '');
    if (user.login !== requested) setSwitching({ login: requested, path });
    navigate(path, { replace: true });
  }, [loc.pathname, loc.search, requested, user, navigate]);
  const showArchitecture = loc.pathname === '/state' && params.get('tab') === 'architecture';
  useEffect(() => {
    document.title = showArchitecture ? 'Архитектура C4 · Нордгард' : user
      ? (deskOf(user.login)?.title ?? user.agency_name) + ' · Нордгард'
      : 'Вход · Нордгард';
  }, [user, showArchitecture]);
  // При выборе узла меняется правая панель, сама карта остаётся на месте.
  const pageQuery = new URLSearchParams(loc.search);
  pageQuery.delete('agent');
  const pageKey = pageQuery.toString();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [loc.pathname, pageKey]);

  function enter(account: Account) {
    sessions.current.set(account.user.login, account.token);
    writeToken(account.token);
    if (account.user.actions.some(a=>['state','priority','chamber'].includes(a)) && !switching?.delivery && !switching?.path && loc.pathname!=='/state' && !(account.user.agency==='TRANSPORT' && process)) {
      navigate('/state', {replace:true});
    } else if (user && loc.pathname==='/state' && !switching?.path) {
      navigate('/state',{replace:true});
    } else if (!user && requested && requested !== account.user.login) {
      navigate('/exchange', { replace: true });
    } else if (user && process && switching?.delivery && switching.login === account.user.login) {
      // Храним только указатель. Запись должна прийти из журнала нового кабинета.
      navigate(planPath(process, 'map', 'log'), {
        replace: true,
        state: { delivery: switching.delivery },
      });
    } else if (user && switching?.path && switching.login === account.user.login) {
      navigate(switching.path, { replace: true });
    } else if (user)
      navigate('/exchange' + (last.current ? '?focus=' + encodeURIComponent(last.current) : ''), {
        replace: true,
      });
    setUser(account.user);
    setSwitching(null);
  }
  if (user && loc.pathname==='/exchange' && (user.actions.includes('chamber') || user.actions.includes('priority') || (user.actions.includes('state') && user.agency!=='TRANSPORT'))) return <Navigate to="/state" replace />;
  // Схемы общедоступны. Для них не нужны права ведомства.
  if (!user && showArchitecture && !checking) {
    return <main><ArchitectureView standalone /></main>;
  }
  if (!user)
    return (
      <main className="ng-login">
        <div className="ng-poster">
          <Wordmark />
          <div className="ng-welcome">
            <h1>Бюджет Нордгарда</h1>
            <p>
              Какие проекты получат деньги? Соберите ответы ведомств, сравните четыре сценария и утвердите
              бюджет.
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
            <LoginForm key={requested} initial={requested} onLogin={enter} />
          )}
        </div>
      </main>
    );

  const identity = deskOf(user.login) ?? registry.find(s=>s.login===user.login);
  const ownKind=registry.find(s=>s.login===user.login)?.kind;
  const extended=user.actions.some(a=>['state','priority','chamber'].includes(a));
  const inPlan = loc.pathname === '/exchange';
  const returnTo = lastPath.current;
  const items = [
    {to:'/state',title:'Государство',hint:'Структура, связи и кабинет ведомства',icon:'grid'},
    {
      to: '/knowledge',
      title: 'Правила',
      hint: 'По каким условиям ведомства принимают решения',
      icon: 'document',
    },
    ...(ownKind==='ministry' || user.actions.includes('start_process')
      ? [
          {
            to: extended || user.login==='mchs' ? '/state?tab=goals' : '/indicators',
            title: 'Показатели',
            hint: 'Какие данные отслеживает ваше ведомство',
            icon: 'chart',
          } as const,
        ]
      : []),
    {
      to: planPath(last.current, 'map', 'directory'),
      title: 'Кто за что отвечает',
      hint: 'Все ведомства и переход между кабинетами',
      icon: 'layers',
    },
    ...(user.actions.includes('edit_facts') || user.actions.includes('start_process')
      ? [
          {
            to: planPath(last.current, 'edit', 'risks'),
            title: 'Риски',
            hint: 'Добавить риск или изменить его оценку',
            icon: 'flag',
          } as const,
        ]
      : []),
    ...(user.actions.includes('start_process')
      ? [
          {
            to: '/overview',
            title: 'Калькулятор бюджета',
            hint: 'Отдельный расчёт без участия ведомств',
            icon: 'external',
          } as const,
        ]
      : []),
  ] as const;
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
            <Link to={returnTo} className="desk-logo" aria-label="Нордгард">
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
              {inPlan && <Link className="desk-return" to="/state">Государство</Link>}
              {!inPlan && (!extended || user.agency==='TRANSPORT') && (
                <Link className="desk-return" to={returnTo}>
                  ← К плану
                </Link>
              )}
              <button
                type="button"
                aria-haspopup="dialog"
                className="desk-menu"
                onClick={() => setMenu(true)}
              >
                <Icon name="grid" size={16} />
                Меню
              </button>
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
      </header>
      <main className="main desk-content" key={user.login} id="main-content">
        {!inPlan && (!extended || user.agency==="TRANSPORT") && (
          <Link className="mobile-return" to={returnTo}>
            ← К плану
          </Link>
        )}
        <Outlet
          context={
            {
              user,
              leave,
              switchRole: (login = '', delivery, path) => setSwitching({ login, delivery, path }),
            } satisfies Seat
          }
        />
      </main>
      {menu && (
        <Modal title="Меню" size="sm" onClose={() => setMenu(false)}>
          <nav className="desk-all" aria-label="Все разделы">
            {!inPlan && (!extended || user.agency==="TRANSPORT") && (
              <Link to={returnTo} onClick={() => setMenu(false)}>
                ← Вернуться к плану
              </Link>
            )}
            {items.map((item) => (
              <Link key={item.to} to={item.to} state={{ returnTo }} onClick={() => setMenu(false)}>
                <Icon name={item.icon} size={20} />
                <span>
                  <b>{item.title}</b>
                  <small>{item.hint}</small>
                </span>
                <Icon name="chevron" size={16} />
              </Link>
            ))}
            <Link to={architecturePath} onClick={() => setMenu(false)}>
              <Icon name="layers" size={20} />
              <span>
                <b>Архитектура C4</b>
                <small>Устройство системы и взаимодействие агентов</small>
              </span>
              <Icon name="external" size={16} />
            </Link>
            <button type="button" onClick={signOut}>
              Выйти
            </button>
          </nav>
        </Modal>
      )}
      {switching !== null && (
        <Modal title="Сменить роль" size={switching.login ? 'sm' : 'xl'} onClose={() => setSwitching(null)}>
          <LoginForm
            path={switching.path}
            process={last.current}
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
  process,
  path,
  onLogin,
  initial = '',
  sessions,
  active,
  delivery,
}: {
  process?: string | null;
  path?: string;
  delivery?: boolean;
  initial?: string;
  onLogin: (account: Account) => void;
  sessions?: Map<string, string>;
  active?: string;
}) {
  const [login, setLogin] = useState(initial || (sessions ? '' : 'minfin'));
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
  const allSeats=useSeats();
  const chosen = deskOf(name) ?? allSeats.find(s=>s.login===name);
  const direct = !!initial && name === initial;
  const directory = sessions && !initial;
  const form = useRef<HTMLFormElement>(null);
  function chooseFromList(id: string) {
    choose(id);
    if (window.matchMedia('(max-width:980px)').matches) {
      requestAnimationFrame(() => {
        const control = form.current?.querySelector<HTMLElement>('input[type=password],button[type=submit]');
        control?.focus();
        form.current?.scrollIntoView({ block: 'center' });
      });
    }
  }
  return (
    <div className={directory ? 'seat-chooser' : undefined}>
      {directory && (
        <SeatDirectory
          active={active}
          selected={name}
          process={process}
          disabled={busy}
          onSelect={chooseFromList}
          sessions={sessions}
        />
      )}
      <div className="ng-auth" style={deskColor(name || 'minfin')}>
        {!sessions && (
          <>
            <h2>Вход для ведомств</h2>
            {!direct && <p>Начните в Минфине или выберите другое ведомство</p>}
          </>
        )}
        {directory && <h3>{chosen?.title || 'Выберите кабинет'}</h3>}
        <form ref={form} onSubmit={submit}>
          {direct && chosen ? (
            <section className="desk-pass">
              {active && (
                <span>
                  {delivery ? 'Открыть то же сообщение из кабинета' : 'Текущий кабинет'} ·{' '}
                  {deskOf(active)?.title || active}
                </span>
              )}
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
              {allSeats.map(({ login: id, title }) => (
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
              {known ? 'Кабинет уже открыт в этой вкладке.' : 'Пароль нужен один раз для каждого кабинета.'}{' '}
              Выход завершит сеансы в этой вкладке.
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
        {sessions && initial && chosen && (
          <Link
            className="seat-external"
            to={
              path && initial === name
                ? path + (path.includes('?') ? '&' : '?') + 'seat=' + encodeURIComponent(name)
                : seatPath(name, process)
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            Открыть в новой вкладке <Icon name="external" size={15} />
          </Link>
        )}
        {!sessions && (
          <nav className="ng-public-links" aria-label="Дополнительные разделы">
            <Link to={architecturePath} className="ng-legacy-link ng-c4-link">
              <Icon name="layers" size={16} />
              Архитектура C4
            </Link>
            <Link to="/overview" className="ng-legacy-link">
              <Icon name="external" size={16} />
              Калькулятор бюджета без согласования
            </Link>
          </nav>
        )}
      </div>
    </div>
  );
}
