import {useEffect,useState} from 'react';
import {request} from '../../api/exchangeClient';
import type {ActionRecord,Desk,Items,Ticket} from '../../api/country';
import {messageOf} from '../../lib/actions';
import {stamp,states,rules} from './Messages';

const labels:Record<string,string>={
  open:'Открыта', explained:'Получено объяснение', resolved:'Отклонение устранено',
  act:'Принять меры', observe:'Наблюдать', escalate:'Передать ответственному',
};
type Props={desk:Desk;tickets:Ticket[];go:(tab:string)=>void;more?:()=>void};

export function DecisionHistory({desk,tickets,go,more}:Props){
  const [history,setHistory]=useState<ActionRecord[]>([]);
  const [pages,setPages]=useState(1);
  const [hasMore,setMore]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let live=true;
    async function read(){
      const records:ActionRecord[]=[];
      let cursor:number|null|undefined=0;
      for(let i=0;i<pages&&cursor!=null;i++){
        const part:Items<ActionRecord>=await request('/state/decisions?cursor='+cursor);
        records.push(...part.items);
        cursor=part.next_cursor;
      }
      if(live){setHistory(records);setMore(cursor!=null);setError('')}
    }
    void read().catch(e=>{if(live)setError(messageOf(e))});
    return ()=>{live=false};
  },[desk,pages]);
  const m=desk.ministry!,metric=desk.metric!;
  return <>
    <section className="gov-sheet">
      <small>История своего ведомства · только чтение</small>
      <h2>Решения министерства</h2>
      <h3>{m.goal_name}</h3>
      <p>{m.program_name} · {metric.code} · {metric.title}</p>
      <div className="gov-info">
        <div><small>Период</small><strong>{metric.period}</strong></div>
        <div><small>План · {metric.unit}</small><strong>{metric.plan?.value??'Нет данных'}</strong></div>
        <div><small>Факт · {metric.unit}</small><strong>{metric.fact?.value??'Нет данных'}</strong></div>
      </div>
      <p>Показатели мониторинга и справочные сообщения сами по себе не меняют бюджет. Для пересчёта требуется отдельное подтверждение в бюджетном процессе.</p>
      <button className="gov-secondary" onClick={()=>go('goals')}>Выбрать другой период</button>
    </section>
    <section className="gov-sheet">
      <h3>Риски и отклонения</h3>
      {error&&<p role="alert">{error}</p>}
      {!error&&!history.length&&<p>Пока нет решений по рискам и отклонениям.</p>}
      {history.map(row=>{
        const c=row.content;
        return <article className="gov-ticket" key={row.id}>
          <div className="gov-row"><b>Задача № {row.task_id} · {row.period}</b>
            <span className="gov-tag">{row.previous_status&&labels[row.previous_status]+' → '}{labels[c.status]??c.status}</span></div>
          <p>{row.kind==='risk'?c.risk+' · '+(labels[c.action]??c.action):'Отклонение от плана. План '+c.plan+', факт '+c.fact}</p>
          <p>{c.response} · Срок {c.due}</p>
          {c.explanation&&<p>Объяснение ответственного · {c.explanation}</p>}
          {c.request_id&&<p>Запрос № {c.request_id} · {c.route}</p>}
          <small>{row.author} · {stamp(row.recorded_at)} UTC · правило {c.rule}</small>
        </article>
      })}
      {hasMore&&<button className="gov-secondary" onClick={()=>setPages(n=>n+1)}>Предыдущие решения</button>}
    </section>
    <section className="gov-sheet">
      <h3>Ход обмена</h3>
      {!tickets.length&&<p>Нет доступных обращений.</p>}
      {tickets.map(t=><details key={t.request_id} className="gov-ticket">
        <summary>№ {t.request_id} · {t.route_id} · {t.period} · {states[t.state]}</summary>
        <p>{t.label} · {t.requester} → {t.provider}</p>
        {t.archived&&<p>Архивная квитанция. Содержание закрыто.</p>}
        {t.answer&&<p>Ответ · {states[t.answer.status]} на {stamp(t.answer.as_of)} UTC</p>}
        {t.history.map(h=><p key={h.event_id}>{stamp(h.at)} · {states[h.before]} → {states[h.after]} · {rules[h.rule]??h.rule}</p>)}
        <small>{t.basis} · без пересчёта бюджета</small>
      </details>)}
      {more&&<button className="gov-secondary" onClick={more}>Ранние обращения</button>}
    </section>
  </>;
}
