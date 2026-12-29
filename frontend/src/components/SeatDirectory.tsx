import { Link } from 'react-router-dom';
import { useSeats } from '../api/country';
import {useState} from 'react';
import { seatPath } from '../lib/workspace';
import { DeskIcon, deskColor } from './DeskIdentity';
import { Icon } from './ui';

const route = ['minfin', 'kontrol', 'pravo', 'parlament', 'ministr', 'kazna'];
export function SeatDirectory({
  active,
  selected,
  process,
  onSelect,
  sessions,
  disabled,
}: {
  active?: string;
  selected?: string;
  process?: string | null;
  onSelect: (login: string) => void;
  sessions?: Map<string, string>;
  disabled?: boolean;
}) {
  const seats=useSeats();
  const [q,setQ]=useState('');
  const filtered=seats.filter(s=>[s.title,s.login,s.alias].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
  const groups=[
    {title:'От плана до платежей',seats:filtered.filter(s=>route.includes(s.login))},
    {title:'Министерства',seats:filtered.filter(s=>!route.includes(s.login)&&s.kind==='ministry')},
    {title:'Органы и территории',seats:filtered.filter(s=>!route.includes(s.login)&&s.kind!=='ministry')},
  ].filter(g=>g.seats.length);
  return (
    <div className="seat-directory">
      <input type="search" className="input" placeholder="Поиск по названию или логину" aria-label="Найти кабинет" value={q} onChange={e=>setQ(e.target.value)} />
      {groups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          <div className="seat-grid">
            {group.seats.map(({ login, title, role }) => (
              <div key={login} style={deskColor(login)} className="seat-choice">
                <button
                  type="button"
                  disabled={active === login || disabled}
                  aria-pressed={selected === undefined ? undefined : selected === login}
                  onClick={() => onSelect(login)}
                >
                  <DeskIcon login={login} />
                  <span>
                    <b>
                      {title}
                      {active === login ? ' · вы здесь' : sessions?.has(login) ? ' ✓' : ''}
                    </b>
                    <small>{role}</small>
                  </span>
                </button>
                <Link
                  to={seatPath(login, process)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={title + ' в новой вкладке'}
                >
                  <Icon name="external" size={15} />
                </Link>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
