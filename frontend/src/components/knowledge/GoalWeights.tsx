import { useEffect, useState } from 'react';
import { approveWeights, getWeights, previewWeights, type Criterion, type WeightList, type Weights } from '../../api/competition';
import { messageOf, useActionKey } from '../../lib/actions';
import { SelectField, TextField } from '../fields';
import { Button, Card } from '../ui';
import '../../competition.css';

const columns: [keyof Criterion, string, number, number][] = [
  ['importance', 'Значимость, 0–4', 0, 4],
  ['consequence', 'Последствия, 0–4', 0, 4],
  ['days_left', 'Осталось дней', 0, 36500],
  ['horizon_days', 'Всего дней', 1, 36500],
  ['scale_width', 'Ширина шкалы', 0.00000001, 1e12],
  ['demand', 'Спрос', 0, 1e12],
  ['unmet', 'Не покрыто', 0, 1e12],
];
const percent = new Intl.NumberFormat('ru', {style: 'percent', maximumFractionDigits: 2});

export function GoalWeights({ government }: { government: boolean }) {
  const [book, setBook] = useState<WeightList>();
  const [pick, setPick] = useState('');
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Weights>();
  const [notice, setNotice] = useState('');
  const action = useActionKey();

  useEffect(() => {
    let current = true;
    getWeights().then(next => {
      if (!current) return;
      setBook(next);
      setPick(String(next.items[0]?.version ?? ''));
    }).catch(e => { if (current) setError(messageOf(e)); });
    return () => { current = false; };
  }, []);
  if (!book) return <p role="status">{error || 'Загружаем веса целей…'}</p>;
  const previous = book.items[0];
  const published = book.items.find(v => String(v.version) === pick);
  const source = published?.content ?? review ?? previous?.content;
  const locked = Boolean(published) || !government || busy;
  const scores = published?.content.weights ?? review?.weights;

  async function submit(form: HTMLFormElement) {
    if (busy || !book || locked) return;
    setError('');
    setNotice('');
    const values = new FormData(form);
    const entries = Object.keys(book.services).map(goal => {
      const row = Object.fromEntries(columns.map(([key]) => {
        const value = String(values.get(goal + '.' + key));
        return [key, key === 'scale_width' ? value : Number(value)];
      })) as Criterion;
      return [goal, row] as const;
    });
    const criteria = Object.fromEntries(entries);
    for (const [goal, row] of entries) {
      if (row.unmet > row.demand) {
        setError(book.services[goal].unit + '. Непокрытый спрос выше общего.');
        return;
      }
    }
    setBusy(true);
    try {
      if (!review) {
        setReview(await previewWeights(criteria));
        return;
      }
      const result = await approveWeights(review.criteria, previous?.version ?? 0, reason.trim(), action.current());
      action.reset();
      setPick(String(result.version));
      setBook({...book, items: [{version: result.version, reason, approved_at: '', content: result}, ...book.items]});
      setNotice('Версия № ' + result.version + ' доступна Минфину для новых планов.');
      setReview(undefined);
      setReason('');
    } catch (e) {
      action.settle(e);
      setError(messageOf(e));
    } finally { setBusy(false); }
  }
  return <Card className="terms-panel">
    <div className="terms-head">
      <div>
        <h2>Веса целей</h2>
        <p>Если проекты дают одинаковый финансовый эффект, Минфин сравнит их вклад в цели.</p>
      </div>
      {previous && <SelectField label="Редакция" value={pick} disabled={busy}
        onValueChange={v => { setPick(v); setNotice(''); setError(''); setReview(undefined); action.reset(); }}
        options={[...book.items.map(v => ({value: String(v.version), label: '№ ' + v.version + ' · ' + v.reason})),
          ...(government ? [{value: '', label: 'Новая редакция'}] : [])]} />}
    </div>
    {!government && !previous ? <p>Правительство ещё не утвердило веса.</p> :
    <form key={pick} onSubmit={e => {e.preventDefault(); void submit(e.currentTarget);}}>
      <div className="terms-goals">
        {Object.entries(book.services).map(([goal, service]) => (
          <fieldset key={goal} disabled={locked} onChange={() => {setReview(undefined); action.reset(); setError('');}}>
            <legend>{service.unit}</legend>
            <p>База {service.base} · Цель {service.target}</p>
            {columns.map(([key,label,min,max]) =>
              <label key={key}>{label}<input className="input" type="number" name={goal + '.' + key}
                aria-label={service.unit + ' · ' + label} required min={min} max={max}
                step={key === 'scale_width' ? '0.00000001' : 1}
                defaultValue={source?.criteria[goal]?.[key] ?? (key === 'scale_width' ? service.ceiling : '')} />
              </label>)}
            {scores && <strong>Вес {percent.format(Number(scores[goal]))}</strong>}
          </fieldset>
        ))}
      </div>
      {!published && government && <div className="terms-actions">
        {review && <TextField label="Основание решения" value={reason} onValueChange={v => {setReason(v); action.reset();}} required disabled={busy} />}
        <Button type="submit" disabled={busy || Boolean(review && (!reason.trim() || reason.length > 500))}>{review ? 'Утвердить веса' : 'Рассчитать веса'}</Button>
      </div>}
      {published && government && <Button variant="secondary" onClick={() => { setPick(''); setNotice(''); }}>Новая редакция</Button>}
    </form>}
    {error && <p role="alert" className="field-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </Card>;
}
