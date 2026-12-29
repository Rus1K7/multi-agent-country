import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { statusLabel } from '../lib/engine';
import { runStatusTone } from '../lib/runs';
import type { ResultStatus } from '../types';
import { useApp } from '../state/AppContext';

type IconName =
  | 'grid'
  | 'wallet'
  | 'calendar'
  | 'document'
  | 'chart'
  | 'history'
  | 'info'
  | 'plus'
  | 'copy'
  | 'check'
  | 'close'
  | 'warning'
  | 'lock'
  | 'arrow'
  | 'chevron'
  | 'refresh'
  | 'trash'
  | 'edit'
  | 'clock'
  | 'flag'
  | 'download'
  | 'layers'
  | 'external';

const ICON_PATHS: Record<IconName, ReactNode> = {
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  wallet: (
    <>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H19a1 1 0 0 1 1 1v13H6.5A2.5 2.5 0 0 1 4 16.5z" />
      <path d="M4 7.5h14.5V5H6.5A2.5 2.5 0 0 0 4 7.5z" />
      <path d="M15 12h5" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </>
  ),
  document: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v5h4M9 13h6M9 17h6" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </>
  ),
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5M12 7v6l4 2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </>
  ),
  check: <path d="m5 12 4.5 4.5L19 7" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  warning: (
    <>
      <path d="M12 3 2.5 20h19z" />
      <path d="M12 9v5M12 17h.01" />
    </>
  ),
  lock: (
    <>
      <rect x="4" y="10" width="16" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
    </>
  ),
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-14.9-3M4 4v5h5" />
      <path d="M4 13a8 8 0 0 0 14.9 3M20 20v-5h-5" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
    </>
  ),
  edit: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="m14 6 4 4" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6l4 2" />
    </>
  ),
  flag: (
    <>
      <path d="M5 21V4M5 5h11l-2 4 2 4H5" />
    </>
  ),
  download: (
    <>
      <path d="M12 3v12M7 10l5 5 5-5M4 20h16" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3 9 5-9 5-9-5z" />
      <path d="m3 13 9 5 9-5M3 17l9 5 9-5" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6M20 4l-9 9" />
      <path d="M10 5H5v14h14v-5" />
    </>
  ),
};

export function Icon({
  name,
  size = 18,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...rest
}: ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark';
  size?: 'sm' | 'md' | 'lg';
}) {
  return (
    <button
      type={type}
      className={`btn btn--${variant} btn--${size} ${className}`.trim()}
      {...rest}
    />
  );
}

export function Card({
  children,
  className = '',
  as: Tag = 'section',
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
  as?: 'section' | 'div' | 'article' | 'aside';
}) {
  return (
    <Tag id={id} className={`card ${className}`.trim()}>
      {children}
    </Tag>
  );
}

export function CardHead({
  title,
  subtitle,
  actions,
  kicker,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  kicker?: ReactNode;
}) {
  return (
    <div className="card-head">
      <div>
        {kicker ? <div className="kicker">{kicker}</div> : null}
        <h2 className="card-title">{title}</h2>
        {subtitle ? <p className="card-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="card-actions">{actions}</div> : null}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        {eyebrow ? <div className="page-eyebrow">{eyebrow}</div> : null}
        <h1 className="page-title">{title}</h1>
        {description ? <p className="page-description">{description}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'gold';
  className?: string;
}) {
  return <span className={`badge badge--${tone} ${className}`.trim()}>{children}</span>;
}

export function StatusBadge({ status }: { status: ResultStatus }) {
  return (
    <Badge tone={runStatusTone(status)}>
      {statusLabel(status)}
    </Badge>
  );
}

export function ErrorBanner() {
  const {
    globalError,
    dismissError,
    calculate,
    saveDraft,
    reloadCurrentPlan,
    reloadWorkspace,
  } = useApp();
  if (!globalError) return null;
  const retry = globalError.retry;
  const is409 = globalError.status === 409;
  const firstErrors = globalError.errors?.slice(0, 3) ?? [];
  return (
    <div className="alert alert--danger error-banner" role="alert">
      <div className="alert-icon">
        <Icon name="warning" size={20} />
      </div>
      <div className="error-banner-body">
        <div className="error-banner-title">
          {is409
            ? 'Версия плана устарела'
            : globalError.kind === 'network'
              ? 'Нет связи с сервером'
              : globalError.status === 422
                ? 'Проверьте заполнение полей'
                : 'Не удалось выполнить действие'}
        </div>
        <p>{globalError.message}</p>
        {firstErrors.length > 0 ? (
          <ul className="error-banner-list">
            {firstErrors.map((entry) => (
              <li key={entry.path}>{entry.message}</li>
            ))}
          </ul>
        ) : null}
        <div className="error-banner-actions">
          {is409 ? (
            <Button variant="secondary" size="sm" onClick={() => void reloadCurrentPlan()}>
              Загрузить актуальную версию
            </Button>
          ) : null}
          {!is409 && retry === 'calculate' ? (
            <Button variant="secondary" size="sm" onClick={() => void calculate()}>
              Повторить расчёт
            </Button>
          ) : null}
          {!is409 && retry === 'save' ? (
            <Button variant="secondary" size="sm" onClick={() => void saveDraft()}>
              Повторить сохранение
            </Button>
          ) : null}
          {!is409 && retry === 'workspace' ? (
            <Button variant="secondary" size="sm" onClick={() => void reloadWorkspace()}>
              Повторить загрузку
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={dismissError}>
            Закрыть
          </Button>
        </div>
      </div>
    </div>
  );
}

export function Toast() {
  const { toast } = useApp();
  if (!toast) return null;
  return (
    <div className={`toast toast--${toast.tone}`} role="status" aria-live="polite">
      <span className="toast-icon">
        <Icon name={toast.tone === 'success' ? 'check' : toast.tone === 'danger' ? 'warning' : 'info'} size={18} />
      </span>
      <span>{toast.message}</span>
    </div>
  );
}

export function MoneyBreakdown({
  rows,
  total,
  totalLabel = 'Итого',
  footnote,
  label = 'Расшифровка',
  defaultOpen = false,
}: {
  rows: Array<{ label: string; value?: string; note?: string }>;
  total?: string;
  totalLabel?: string;
  footnote?: string;
  label?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="breakdown">
      <button type="button" className="text-link" onClick={() => setOpen(true)}>{label} ↗</button>
      {open && <Modal title={label} onClose={() => setOpen(false)}>
      <div className="breakdown-body">
        {rows.map((row) => (
          <div className="breakdown-row" key={row.label}>
            <span>
              {row.label}
              {row.note ? <small>{row.note}</small> : null}
            </span>
            <strong>{row.value ?? '—'}</strong>
          </div>
        ))}
        {total !== undefined ? (
          <div className="breakdown-row breakdown-row--total">
            <span>{totalLabel}</span>
            <strong>{total}</strong>
          </div>
        ) : null}
        {footnote ? <p className="breakdown-note">{footnote}</p> : null}
      </div>
      </Modal>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actions,
  icon = 'layers',
}: {
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Icon name={icon} size={28} />
      </div>
      <h2 className="empty-title">{title}</h2>
      <p className="empty-description">{description}</p>
      {actions ? <div className="empty-actions">{actions}</div> : null}
    </div>
  );
}

export function InfoNote({
  children,
  tone = 'info',
  title,
}: {
  children: ReactNode;
  tone?: 'info' | 'warning' | 'success' | 'danger';
  title?: string;
}) {
  return (
    <div className={`note note--${tone}`}>
      <div className="note-icon">
        <Icon
          name={tone === 'warning' || tone === 'danger' ? 'warning' : 'info'}
          size={18}
        />
      </div>
      <div>
        {title ? <strong>{title}</strong> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}

export function Modal({
  title,
  children,
  footer,
  onClose,
  size = 'md',
  kicker,
}: {
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  kicker?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`dialog dialog--${size}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <div>
            {kicker ? <div className="kicker">{kicker}</div> : null}
            <h2 id={titleId} className="dialog-title">
              {title}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Закрыть окно"
            onClick={onClose}
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer ? <div className="dialog-footer">{footer}</div> : null}
      </div>
    </dialog>
  );
}

export function ConfirmDialog() {
  const { confirmDialog, resolveConfirm } = useApp();
  if (!confirmDialog) return null;
  const danger = confirmDialog.tone === 'danger';
  return (
    <Modal
      title={confirmDialog.title}
      onClose={() => resolveConfirm(false)}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => resolveConfirm(false)}>
            {confirmDialog.cancelLabel ?? 'Отмена'}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={() => resolveConfirm(true)}
          >
            {confirmDialog.confirmLabel ?? 'Продолжить'}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{confirmDialog.message}</p>
    </Modal>
  );
}

export function FullPageLoader({ label = 'Загружаем рабочее место…' }: { label?: string }) {
  return (
    <div className="page-loader" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ProgressStrip({ label }: { label: string }) {
  return (
    <div className="progress-strip" role="status" aria-live="polite">
      <div className="progress-strip-bar" />
      <span>{label}</span>
    </div>
  );
}
