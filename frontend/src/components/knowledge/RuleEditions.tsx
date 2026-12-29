import { useEffect, useState } from 'react';
import { getRuleBook, postEdition, type Edition, type RuleBook } from '../../api/competition';
import { messageOf, useActionKey } from '../../lib/actions';
import { DateField, SelectField, TextField } from '../fields';
import { Button, Card } from '../ui';
import '../../competition.css';

const state: Record<Edition['status'], string> = {
  draft: 'Ждёт Финконтроль',
  checked: 'Ждёт Правительство',
  approved: 'Утверждено',
  active: 'Действует',
  retired: 'Заменено',
  returned: 'Возвращено Минфину',
};
const tests = /^(S[0-3]|[LT]0[1-8]|R0[1-6]|A(0[1-9]|1[0-2])|B0[1-4]|M(0[1-9]|[1-3][0-9]|4[0-4]))$/;
function localDay() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function RuleEditions({ agency }: { agency: string }) {
  const [book, setBook] = useState<RuleBook>();
  const [selected, setSelected] = useState<number>();
  const [code, setCode] = useState('H03');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [day, setDay] = useState(localDay);
  const [revision, refresh] = useState(0);
  const key = useActionKey();
  const author = agency === 'FINANCE';
  const step = agency === 'CONTROL' ? 'draft' : 'checked';

  useEffect(() => {
    let mounted = true;
    getRuleBook().then(next => {
      if (!mounted) return;
      setBook(next);
      setSelected(id => id ?? (author ? undefined : (next.items.find(x => x.status === step) ?? next.items[0])?.id));
    }).catch(e => { if (mounted) setError(messageOf(e)); });
    return () => { mounted = false; };
  }, [revision, author, step]);

  function choose(id?: number) {
    setSelected(id);
    key.reset();
    setError('');
    setReason('');
  }

  async function send(path: string, body: object) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const result = await postEdition(path, body, key.current());
      const next = await getRuleBook();
      setBook(next);
      choose(result.id);
    } catch (e) {
      key.settle(e);
      setError(messageOf(e));
    } finally { setBusy(false); }
  }

  if (!book) return <p role="status">{error || 'Загружаем редакции…'}</p>;
  const item = book.items.find(row => row.id === selected);
  const rule = book.rules.find(row => row.code === code);
  const current = item && book.rules.find(row => row.code === item.code);
  function draft(form: HTMLFormElement) {
    if (!rule) return;
    const values = new FormData(form);
    const checks = String(values.get('checks')).trim().toUpperCase().split(/[,\s]+/);
    if (!checks.every(check => tests.test(check))) {
      setError('Укажите коды из реестра проверок, например M04 и M06, через запятую.');
      return;
    }
    void send('', {
      code, based_on: rule.version, basis: String(values.get('basis')).trim(),
      tests: checks, priority: Number(values.get('priority')),
      ...(values.get('threshold') ? { threshold_pct: Number(values.get('threshold')) } : {}),
    });
  }

  return <Card className="terms-panel">
    <div className="terms-head">
      <h2>Редакции правил</h2>
      <Button variant="ghost" disabled={busy} onClick={() => { setError(''); refresh(n => n + 1); }}>Обновить</Button>
    </div>
    <div className="terms-editor">
      <nav aria-label="История редакций">
        {author && <Button variant={item ? 'secondary' : 'primary'} disabled={busy} onClick={() => choose()}>Предложить изменение</Button>}
        {book.items.map(row =>
          <button type="button" className="terms-item" key={row.id} aria-current={row.id === selected}
            disabled={busy} onClick={() => choose(row.id)}>
            <b>{row.code} · версия {row.version}</b>
            <span>{state[row.status]}</span>
          </button>)}
      </nav>
      {item ? <div className="terms-body">
        <h3>{item.affected.join(', ')} · {state[item.status]}</h3>
        <p>{item.basis}</p>
        <p>Приоритет {current && current.version === item.based_on && current.priority !== item.priority && current.priority + ' → '}{item.priority}
          {item.threshold_pct != null && ' · Порог споров ' + item.threshold_pct + ' %'}</p>
        <p>Проверки {item.tests.join(', ')}</p>
        {item.effective_from && <p>Дата вступления в силу {item.effective_from.split('-').reverse().join('.')}</p>}
        {item.reason && <p>Причина возврата — {item.reason}</p>}
        {!author && step === item.status && <>
          <div className="terms-actions">
            {step === 'checked' && <DateField label="Вступает в силу" value={day} disabled={busy}
              onValueChange={v => {key.reset();setDay(v);}} />}
            <Button disabled={busy || (step === 'checked' && !day)}
              onClick={() => void send('/' + item.id + (step === 'draft' ? '/check' : '/approve'),
                step === 'draft' ? {} : {effective_from: day})}>
              {step === 'draft' ? 'Передать Правительству' : 'Утвердить редакцию'}
            </Button>
          </div>
          <div className="terms-actions">
            <TextField label="Причина возврата" value={reason} disabled={busy}
              onValueChange={v => { key.reset(); setReason(v); }} />
            <Button variant="secondary" disabled={busy || reason.trim().length < 3}
              onClick={() => void send('/' + item.id + '/return', {reason})}>Вернуть Минфину</Button>
          </div>
        </>}
      </div> : author && rule ?
      <form className="terms-body" onSubmit={e => { e.preventDefault(); draft(e.currentTarget); }}>
        <SelectField label="Действующее правило" value={code} disabled={busy}
          onValueChange={v => {key.reset(); setCode(v); setError('');}}
          options={book.rules.map(r => ({ value: r.code, label: r.code + ' · ' + r.basis }))}/>
        <fieldset key={code + rule.version} disabled={busy} onChange={() => key.reset()}>
          <label>Приоритет<input className="input" type="number" min={0} max={1000} name="priority" defaultValue={rule.priority} required /></label>
          {['E05','E06'].includes(code) && <label>Порог споров для E05 и E06, %
            <input className="input" type="number" min={0} max={100} name="threshold" defaultValue={rule.threshold_pct} /></label>}
          <label>Основание изменения<input className="input" name="basis" minLength={3} maxLength={500} required /></label>
          <label>Коды проверок<input className="input" name="checks" defaultValue={rule.tests.join(', ')} placeholder="M04, M06" required /></label>
        </fieldset>
        <Button type="submit" disabled={busy}>Отправить в Финконтроль</Button>
      </form> : <p>Минфин пока не прислал изменений.</p>}
    </div>
    {error && <p role="alert" className="field-error">{error}</p>}
  </Card>;
}
