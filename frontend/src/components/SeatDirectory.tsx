import { Link } from 'react-router-dom';
import { DEMO_SEATS } from '../lib/seats';
import { seatPath } from '../lib/workspace';
import { DeskIcon, deskColor } from './DeskIdentity';
import { Icon } from './ui';

const route = ['minfin', 'kontrol', 'pravo', 'parlament', 'ministr', 'kazna'];
const groups = [
  { title: 'От плана до платежей', seats: route.map((id) => DEMO_SEATS.find((seat) => seat.login === id)!) },
  { title: 'Данные для отбора', seats: DEMO_SEATS.filter((seat) => !route.includes(seat.login)) },
];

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
  return (
    <div className="seat-directory">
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
