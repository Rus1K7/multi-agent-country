import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getWeights, type PublishedWeights } from '../../api/competition';
import { scenarios } from './Scenarios';
import '../../competition.css';
import { exchangeApi, type ProcessSummary } from '../../api/exchangeClient';
import { messageOf, useActionKey } from '../../lib/actions';
import { formatDateTime } from '../../lib/dates';
import { STATUSES, type Tone } from '../../lib/exchange';
import { Badge, Button, Icon } from '../ui';
import { SelectField, TextField } from '../fields';

type Plans = Awaited<ReturnType<typeof exchangeApi.listPlans>>['items'];
function planLabel(item: ProcessSummary) {
  if (!item.plan_id) return 'Согласование № ' + item.process_id.replace(/^p/, '');
  return 'План № ' + item.plan_id + (item.plan_name ? ' · ' + item.plan_name : '');
}
function statusLabel(item: ProcessSummary) {
  return item.status === 'review' ? 'На рассмотрении' : (STATUSES[item.status]?.label ?? item.status);
}

export function PlanLibrary({
  processes,
  current,
  currentStatus,
  onPick,
  finance,
  disabled,
  openDraft,
  startExample,
  onError,
}: {
  processes: ProcessSummary[];
  current: string | null;
  currentStatus?: { label: string; tone: Tone };
  onPick: (id: string) => void;
  finance: boolean;
  disabled: boolean;
  openDraft: (id: number) => void;
  startExample: () => void;
  onError: (reason: unknown) => void;
}) {
  const [plans, setPlans] = useState<Plans | null>(null);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'active' | 'drafts' | 'history'>('active');
  const [creating, setCreating] = useState(false);
  // Запрашиваем названия только для кабинета Минфина. Остальным показываем их процессы.
  const signature = processes.map((p) => p.process_id).join();
  useEffect(() => {
    if (!finance) return;
    let active = true;
    exchangeApi
      .listPlans()
      .then((reply) => {
        if (active) setPlans(reply.items);
      })
      .catch((reason) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [finance, signature, onError]);

  const drafts = plans?.filter(
    (plan) => !processes.some((p) => p.plan_id === plan.id && p.revision === plan.revision),
  );
  const term = search.trim().toLocaleLowerCase('ru');
  const newest = new Map<number, number>();
  for (const plan of plans ?? []) newest.set(plan.id, plan.revision);
  for (const item of processes) {
    if (item.plan_id) newest.set(item.plan_id, Math.max(item.revision, newest.get(item.plan_id) ?? 0));
  }
  const history = processes.filter((item) => item.plan_id && item.revision < (newest.get(item.plan_id) ?? 0));
  const historyIds = new Set(history.map((row) => row.process_id));
  const active = processes.filter((item) => !historyIds.has(item.process_id));
  const statusOf = (item: ProcessSummary) =>
    item.process_id === current && currentStatus && tab !== 'history'
      ? currentStatus
      : {
          label: statusLabel(item),
          tone: item.status === 'review' ? ('info' as const) : STATUSES[item.status]?.tone,
        };
  const matches = (tab === 'history' ? history : active).filter((item) =>
    [planLabel(item), item.process_id, statusOf(item).label, STATUSES[item.status]?.label]
      .join(' ')
      .toLocaleLowerCase('ru')
      .includes(term),
  );
  const pending = drafts?.filter((plan) =>
    (plan.id + ' ' + plan.name).toLocaleLowerCase('ru').includes(term),
  );
  return (
    <div className="plan-picker">
      {finance && (
        <div className="ng-create">
          {!creating ? (
            <>
              <Button onClick={() => setCreating(true)} disabled={disabled}>
                <Icon name="plus" />
                Создать план
              </Button>
              <Button variant="secondary" onClick={startExample} disabled={disabled}>
                Запустить учебный план <Icon name="arrow" size={15} />
              </Button>
            </>
          ) : (
            <NewPlan
              disabled={disabled}
              openDraft={openDraft}
              cancel={() => setCreating(false)}
              onError={onError}
            />
          )}
        </div>
      )}
      <div className="picker-search">
        <input
          type="search"
          className="input"
          placeholder="Название, номер или статус"
          aria-label="Найти план"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="plan-sub" role="group" aria-label="Версии планов">
          <button type="button" aria-pressed={tab === 'active'} onClick={() => setTab('active')}>
            Текущие · {active.length}
          </button>
          {finance && (
            <button type="button" aria-pressed={tab === 'drafts'} onClick={() => setTab('drafts')}>
              Черновики · {drafts?.length ?? '…'}
            </button>
          )}
          <button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>
            История · {history.length}
          </button>
        </div>
      </div>
      <div className="ng-collection">
        {tab === 'drafts' ? (
          <>
            {pending && !pending.length && <p>{term ? 'Нет совпадений' : 'Нет черновиков'}</p>}
            {pending?.map((plan) => (
              <button type="button" className="ng-plan-row" key={plan.id} onClick={() => openDraft(plan.id)}>
                <span>
                  <b>
                    № {plan.id} · {plan.name}
                  </b>
                  <small>
                    Версия {plan.revision} · {plan.year} год
                  </small>
                </span>
                <Badge>Черновик</Badge>
                <Icon name="chevron" />
              </button>
            ))}
          </>
        ) : (
          <>
            {!matches.length && (
              <p>
                {term
                  ? 'Нет совпадений'
                  : tab === 'history'
                    ? 'Прошлых версий пока нет'
                    : drafts?.length
                      ? 'Планы пока в черновиках'
                      : 'Нет доступных планов'}
              </p>
            )}
            {matches.map((item) => (
              <button
                type="button"
                key={item.process_id}
                className="ng-plan-row"
                aria-current={current === item.process_id ? 'true' : undefined}
                onClick={() => onPick(item.process_id)}
              >
                <span>
                  <b>{planLabel(item)}</b>
                  <small>
                    Версия {item.revision} · {formatDateTime(item.updated_at)} · {item.process_id}
                  </small>
                </span>
                <Badge tone={statusOf(item).tone}>{statusOf(item).label}</Badge>
                <Icon name={current === item.process_id ? 'check' : 'chevron'} />
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

export function NewPlan({
  disabled,
  openDraft,
  cancel,
  onError,
}: {
  disabled: boolean;
  openDraft: (id: number) => void;
  cancel: () => void;
  onError: (reason: unknown) => void;
}) {
  const [name, setName] = useState('');
  const [profile, setProfile] = useState('expanded_v2');
  const [codes, setCodes] = useState(Object.keys(scenarios));
  const [versions, setVersions] = useState<PublishedWeights[]>([]);
  const [weights, setWeights] = useState('');
  useEffect(() => {
    let active = true;
    getWeights().then(data => { if (active) setVersions(data.items); })
      .catch(() => { if (active) setError('Не удалось получить версии весов целей.'); });
    return () => { active = false; };
  }, []);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const key = useActionKey();

  async function create() {
    if (sending) return;
    setError('');
    setSending(true);
    try {
      const plan = await exchangeApi.createPlan(key.current(), name.trim() || undefined, {
        profile, scenario_codes: codes,
        weights_version: profile !== 'report_v2' && weights ? Number(weights) : undefined,
      });
      key.reset();
      openDraft(plan.id);
    } catch (reason) {
      key.settle(reason);
      setError(messageOf(reason));
      onError(reason);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="ng-create plan-new">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <TextField
          label="Название плана"
          value={name}
          onValueChange={(v) => {
            setName(v);
            key.reset();
          }}
          placeholder="Учебный план 2027"
          disabled={sending}
        />
        <SelectField
          label="Исходные данные"
          value={profile}
          disabled={sending}
          onValueChange={v => { key.reset(); setProfile(v); }}
          options={[
            { value: 'expanded_v2', label: '2027 · Четыре заявки A, B, C, D' },
            { value: 'state_v1', label: 'Государство · четыре проекта и две палаты' },
            { value: 'transport_v1', label: 'Минтранс · рейсы Север — Юг (M41)' },
            { value: 'report_v2', label: '2027 · Отчёт по здоровью, заявки A и B' },
          ]}
        />
        <fieldset className="competition-checks" disabled={sending}>
          <legend>В каких сценариях проверить бюджет</legend>
          {Object.entries(scenarios).map(([code, [label]]) => (
            <label key={code}>
              <input type="checkbox" checked={codes.includes(code)}
                onChange={() => {
                  key.reset();
                  setCodes(prev => prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code].sort());
                }}
              />
              <span>{label}</span>
            </label>
          ))}
          {!codes.length && <span className="field-error" role="alert">Выберите хотя бы один сценарий.</span>}
        </fieldset>
        {profile !== 'report_v2' && versions.length > 0 && (
          <SelectField label="Веса целей" disabled={sending} value={weights}
            onValueChange={v => { key.reset(); setWeights(v); }}
            options={[{ value: '', label: 'Учебный пример без весов комиссии' },
              ...versions.map(v => ({ value: String(v.version), label: '№ ' + v.version + ' · ' + v.reason }))]}
          />
        )}
        <Button type="submit" disabled={!codes.length || disabled || sending || name.trim().length > 200}>
          Создать черновик
        </Button>
        <Button variant="ghost" disabled={sending} onClick={cancel}>
          Отмена
        </Button>
        <Link className="competition-legacy" to="/overview">Калькулятор без агентов</Link>
        {name.trim().length > 200 && <span className="field-error">Введите до 200 символов.</span>}
        {error && (
          <span className="field-error" role="alert">
            {error}
          </span>
        )}
      </form>
    </div>
  );
}
