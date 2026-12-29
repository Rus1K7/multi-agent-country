import {useState} from 'react';
import type {Desk,Org,Ticket,Report,Post} from '../../api/country';
export const stamp=(s:string)=>new Date(s).toLocaleString('ru-RU',{timeZone:'UTC',dateStyle:'short',timeStyle:'short'});
const shift=(date:string,days:number)=>new Date(Date.parse(date)+days*86400000).toISOString();
export const states:Record<string,string>={queued:'В очереди',delivered:'Доставлен',waiting:'Ждёт ответа',answered:'Получен ответ',denied:'Отказ',expired:'Срок истёк',cancelled:'Отменён',ready:'Готово',needs_review:'Нужна проверка',no_data:'Нет данных'};
export const rules:Record<string,string>={archive:'Архивная квитанция',dispatch:'Доставка',reminded:'Повторное уведомление',escalated:'Эскалация',deadline:'Истёк срок',restricted:'Доступ ограничен','G01-S':'Автоответ по свежей сводке','G02-S':'Владельцу поставлена задача','G03-S':'Доставка запрещена','G05-S':'Ответ принят'};
export const months=Array.from({length:12},(_,i)=>'2027-'+String(i+1).padStart(2,'0'));
export function Messages({desk,orgs,tickets,reports,submit,busy,initial,more}:{desk:Desk;orgs:Org[];tickets:Ticket[];reports:Report[];submit:(fn:(post:Post)=>Promise<string>)=>void;busy:boolean;initial?:string;more?:()=>void}){
 const sendTo=desk.routes.filter(r=>r.requester===desk.agency);
 const [route,pick]=useState(initial||desk.ministry?.monitor_route||sendTo[0]?.id);
 const [period,choose]=useState('2027-03'),[status,setStatus]=useState('ready'),[ref,doc]=useState('');
 const [box,setBox]=useState('both');
 const [evidence,setEvidence]=useState<Record<number,string>>({});
 function note(id:number,value:string) {
   setEvidence(prev=>({...prev,[id]:value}));
 }
 const names=Object.fromEntries(orgs.map(o=>[o.code,o.title]));
 const visible=tickets.filter(t=>box==='both'||(box==='in'?t.provider:t.requester)===desk.agency);
 async function publish(post:Post,month:string,kind:string,source:string){
   const current=reports.find(r=>r.period===month);
   return post<Report>('/status-reports',{topic:desk.topic,period:month,territory:'NG',status:kind,as_of:desk.now,
    valid_until:shift(desk.now,30),evidence_ref:source.trim()||'Отметка об отсутствии данных',expected_version:current?.version??0});
 }
 function reply(t:Ticket,decision:string){
   submit(async post=>{
     const report=decision==='refuse'?undefined:await publish(post,t.period,decision,evidence[t.request_id]??'');
     const result=await post<{state:string}>('/exchange/requests/'+t.request_id+'/reply', {decision:report?'confirm':'refuse',
        ...(report?{report_id:report.id}:{reason_code:'restricted'}),expected_version:t.version});
     note(t.request_id,'');return 'Запрос № '+t.request_id+' · '+states[result.state]+'. Бюджет остался прежним.';
   });
 }
 return <div className="gov-columns">
  <div className="gov-stack">
    <section className="gov-sheet"><h2>Запросить сводку</h2>
      {sendTo.length?<><label>Адресат и тема<select aria-label="Маршрут" value={route} onChange={e=>pick(e.target.value)}>{sendTo.map(r=><option key={r.id} value={r.id}>{r.id} · {names[r.provider]} — {r.label}</option>)}</select></label>
      <p>{sendTo.find(r=>r.id===route)?.label}</p>
      <label>Месяц<select aria-label="Месяц запроса" value={period} onChange={e=>choose(e.target.value)}>{months.map(m=><option key={m}>{m}</option>)}</select></label>
      <p>Вся страна · до {stamp(shift(desk.now,2))} UTC</p>
      <button className="gov-primary" disabled={busy} onClick={()=>submit(async post=>{
        const ticket=await post<Ticket>('/exchange/requests',{route_id:route,period,territory:'NG',due_at:shift(desk.now,2),profile_version:desk.version});
        return 'Запрос № '+ticket.request_id+' отправлен. Текущий статус виден в журнале обмена.';
      })}>Отправить запрос</button></>:<p>У роли нет права на отправку сводки.</p>}
    </section>
    {desk.can_write&&<section className="gov-sheet"><h3>Моя сводка</h3><p>{desk.topic} · {period}</p>
      <label>Основание ответа<input placeholder="Код документа" value={ref} onChange={e=>doc(e.target.value)} maxLength={200}/></label>
      <small>Код останется в вашем ведомстве. Для ответа «Готово» укажите основание.</small>
      <label>Статус<select value={status} onChange={e=>setStatus(e.target.value)}><option value="ready">Готово</option><option value="needs_review">Нужна проверка</option><option value="no_data">Нет данных</option></select></label>
      <button className="gov-secondary" disabled={busy||(!ref.trim()&&status!=='no_data')} onClick={()=>submit(async post=>{await publish(post,period,status,ref);doc('');return 'Сводка опубликована. Она действует 30 учебных дней.'})}>Опубликовать на 30 дней</button>
      <p>Новые запросы за тот же месяц получат автоматический ответ.</p>
      {reports.slice(0,6).map(r=><p key={r.id}>{r.period} · версия {r.version} · {states[r.status]}<br/>{r.evidence_ref}</p>)}
    </section>}
  </div>
  <section className="gov-sheet"><div className="gov-row"><h2>Журнал обмена</h2><div className="gov-toggle">
    {Object.entries({both:'Все',in:'Входящие',out:'Исходящие'}).map(([k,t])=><button key={k} aria-pressed={box===k} onClick={()=>setBox(k)}>{t}</button>)}
    </div></div>
    {!visible.length&&<p>Здесь появятся обращения, ответы и причины решений ведомств.</p>}
    {visible.map(t=><article key={t.request_id} className="gov-ticket">
      <div className="gov-row"><b>{t.route_id} · {names[t.requester]??t.requester} → {names[t.provider]??t.provider}</b>
        <span className={'gov-tag '+(t.state==='waiting'?'due':'')}>{states[t.state]}{t.answer?' · '+states[t.answer.status]:''}</span></div>
      <h3>{t.label}</h3>
      <p>№ {t.request_id} · {t.period} · до {stamp(t.due_at)} UTC · без пересчёта</p>
      {t.state==='waiting'&&t.escalated&&<p>Срок ожидания превышен. Ответственный уведомлён.</p>}
      {t.answer&&<p>Источник — {names[t.provider]}, сводка от {stamp(t.answer.as_of)} UTC</p>}
      {t.archived&&<p>Архивная квитанция. Ведомство снято с публикации. Содержание ответа закрыто.</p>}
      {!t.archived&&desk.can_write&&t.provider===desk.agency&&t.state==='waiting'&&<>
        <label>Код основания для ответа<input aria-label={'Документ № '+t.request_id} value={evidence[t.request_id]??''} onChange={e=>note(t.request_id,e.target.value)} placeholder="Код документа" maxLength={200}/></label>
        <div className="gov-row gov-actions">{['ready','needs_review','no_data','refuse'].map(x=>
          <button key={x} className={x==='ready'?'gov-primary':'gov-secondary'} disabled={busy||(!evidence[t.request_id]?.trim()&&['ready','needs_review'].includes(x))} onClick={()=>reply(t,x)}>{states[x]??'Отказать'}</button>)}</div>
        <small>Ответ публикует сводку за {t.period}. При отказе фиксируется ограничение доступа.</small></>}
      <details><summary>Путь решения · {t.history.length}</summary>
        {t.history.map(h=><p key={h.event_id}>{stamp(h.at)} · {states[h.before]} → {states[h.after]}<br/><small>{h.rule} · {rules[h.rule]??h.rule} · {h.event_id.slice(0,8)}{h.reply_to&&<> · по запросу {h.reply_to.slice(0,8)}</>}</small></p>)}
        <small>Учебная норма {t.basis}. Справочное сообщение не заменяет отраслевого подтверждения.</small>
      </details>
    </article>)}
    {more&&<button className="gov-secondary" onClick={more}>Показать ещё</button>}
  </section>
 </div>
}
