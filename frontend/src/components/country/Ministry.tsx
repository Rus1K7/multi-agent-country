import {useState} from 'react';
import {Link} from 'react-router-dom';
import {months,stamp} from './Messages';
import {DecisionHistory} from './DecisionHistory';
import type {Desk,Post,Chamber,Ticket} from '../../api/country';
type Actions={desk:Desk;busy:boolean;submit:(fn:(post:Post)=>Promise<string>)=>void};
const chambers:Record<string,string>={DUMA:'Государственная Дума',SENATE:'Совет Федерации'};
export function Decisions({desk,busy,submit,records,tickets,review,go,more}:Actions & {records:Chamber[];tickets:Ticket[];review:boolean;go:(tab:string)=>void;more?:()=>void}){
 const [reason,write]=useState<Record<number,string>>({}),[title,input]=useState(''),[date,update]=useState('2027-01-03');
 return <div className="gov-stack">
 {desk.ministry&&<DecisionHistory desk={desk} tickets={tickets} go={go} more={more}/>}
 {desk.agency==='PRESIDENT'&&<section className="gov-sheet">
 <h2>Приоритет государства</h2>
 <label>Содержание<input maxLength={200} value={title} onChange={e=>input(e.target.value)}/></label>
 <label>Действует с<input type="date" value={date} onChange={e=>update(e.target.value)}/></label>
 <button className="gov-primary" disabled={busy||!date||!title.trim()} onClick={()=>submit(async post=>{await post('/state/priorities',{title,effective:date}); input('');return 'Приоритет опубликован.'})}>Опубликовать приоритет</button>
 <p>Планы со сроком решения 3 января 2027 года учитывают приоритет, действующий на эту дату. Прежние планы и веса целей сохраняются.</p></section>}
 {review&&desk.agency!=='PRESIDENT'&&<section className="gov-sheet"><h2>Рассмотрение бюджета</h2>
 <p>После Правительства одну редакцию сначала рассматривает Государственная Дума, затем Совет Федерации. Два одобрения автоматически формируют итог. При возврате Минфин готовит новую редакцию.</p>
 {!records.length&&<p>Пока нет доступных решений палат.</p>}
 {records.map(r=><article key={r.run_id} className="gov-ticket">
 <div className="gov-row"><h3>Согласование {r.process_id} · расчёт № {r.run_id} · версия {r.revision}</h3><span className="gov-tag">{r.chosen.join(' + ')} · эффект {r.effect} млн</span></div>
 {r.reviews.map(v=><p key={v.chamber}>{chambers[v.chamber]} · {v.verdict==='approved'?'Принято':'Возвращено'} {v.reason}</p>)}
 <b>{r.next?'Следующий этап · '+chambers[r.next]:r.status==='returned'?'Возврат в Минфин':r.status==='superseded'?'Архивная редакция':'Обе палаты одобрили'}</b>
 {r.can_decide&&<><label>Причина возврата<input value={reason[r.run_id]??''} onChange={e=>write({...reason,[r.run_id]:e.target.value})} maxLength={500}/></label><div className="gov-row gov-actions">
 {['approved','returned'].map(verdict=><button key={verdict} className={verdict==='approved'?'gov-primary':'gov-secondary'} disabled={busy||(verdict==='returned'&&(reason[r.run_id]??'').trim().length<3)}
 onClick={()=>submit(async post=>{await post('/runs/'+r.run_id+'/chambers',{verdict,revision:r.revision,reason:verdict==='returned'?reason[r.run_id]:null});write({...reason,[r.run_id]:''});return 'Решение палаты зарегистрировано.'})}>{verdict==='approved'?'Одобрить':'Вернуть в Минфин'}</button>)}</div></>}
 </article>)}</section>}
 </div>
}
export function Goals({desk,period,setPeriod,busy,submit}:Actions & {period:string;setPeriod:(s:string)=>void}){
 const m=desk.ministry!,v=desk.metric!;
 const [kind,pick]=useState('fact'),[num,number]=useState(''),[doc,write]=useState(''),[group,code]=useState('');
 const annual=v.size==='year',time=period;
 const editable=(annual&&time==='2027')||months.includes(time);
 const current=v.period===period;
 const saved=v.entries?.find(e=>e.kind===kind&&e.period===time);
 return <div className="gov-stack">
 <section className="gov-sheet"><small>Цель ведомства</small><h2>{m.goal_name}</h2>
 <div className="gov-info"><div><small>Программа</small><strong>{m.program_name}</strong></div><div><small>Ресурс</small><strong>{m.resource}</strong></div><div><small>Показатель · {v.code}</small><strong>{v.title}</strong></div></div>
 <div className="gov-row gov-spaced"><h3>План и факт · {v.unit}</h3>
 <select aria-label="Отчётный период" value={time} onChange={e=>{number('');write('');code('');setPeriod(e.target.value)}}>
 {([...months,'2027-Q1','2027-Q2','2027-Q3','2027-Q4','2027']).map(t=><option key={t} value={t}>{t.replace('-Q',' · квартал ')}</option>)}</select></div>
 {!current?<p role="status">Обновляем период…</p>:<><div className="gov-info">{(['plan','fact'] as const).map(k=><div key={k}><small>{k==='plan'?'План':'Факт'}</small><strong>{v[k]?.value??'Нет данных'}</strong>
 {v[k]&&<small>{v.source_sizes[k]==='year'?'Годовая запись · ':'Месяцев '}{v[k]!.present} из {v[k]!.expected}{!v[k]!.complete&&' · неполный период'}</small>}</div>)}
 <div><small>Выполнение</small><strong>{v.met==null?'Пока нет сравнения':v.met?'Выполнено':'Ниже плана'}</strong></div></div>
 <p>{v.source} · {v.method==='unique'?'Уникальные группы':v.method==='stock'?'Последнее подтверждение':'Сумма за разные месяцы'}. Учебные значения.</p>
 {annual&&<p>Квартал складывается из месячных наблюдений по правилу показателя. Годовая запись заменяет итог месяцев для соответствующего плана или факта.  <Link to="/indicators">Другие показатели и подробный ввод по группам</Link></p>}
 {editable&&<><div className="gov-form">
 <label>Тип записи<select value={kind} onChange={e=>pick(e.target.value)}><option value="plan">План</option><option value="fact">Факт</option></select></label>
 <label>Значение<input type="number" min={0} step={1} value={num} onChange={e=>number(e.target.value)}/></label>
 {v.method==='unique'&&<label>Код группы<input value={group} placeholder="GR-01" onChange={e=>code(e.target.value)}/></label>}
 <label>Источник<input value={doc} placeholder="Номер документа" onChange={e=>write(e.target.value)}/></label>
 </div>
 {saved&&v.method==='unique'&&Array.isArray(saved.parts.groups)&&saved.parts.groups.length>1?<Link to="/indicators">Исправить группы в каталоге показателей</Link>:<button className="gov-primary" disabled={busy||!doc.trim()||num===''||!Number.isInteger(+num)||+num<0||(v.method==='unique'&&!group.trim())}
 onClick={()=>submit(async post=>{await post('/catalogs/indicators/'+v.code+'/values',{period:time,kind,parts:v.method==='unique'?{groups:[{code:group,count:Number(num)}]}:{value:num},evidence_code:doc,corrects:saved?.id??null});number('');write('');return 'Показатель сохранён.'})}>{saved?'Сохранить исправление':'Сохранить показатель'}</button>}</>}
 </>}
 </section>
 <section className="gov-sheet"><h3>Записи за период</h3>
 {current&&v.entries?.map(r=><p key={r.id}>№ {r.id} · {r.period} · {r.kind==='plan'?'План':'Факт'} · {r.evidence}</p>)}{!v.entries?.length&&<p>Нет записей за этот период.</p>}</section></div>
}
export function Risks({desk,submit,busy,go}:Actions & {go:(id:string)=>void}){
 const m=desk.ministry!;
 const [month,choose]=useState('2027-03'),[action,pick]=useState('act'),[auto,toggle]=useState(false),[cause,text]=useState<Record<number,string>>({});
 return <div className="gov-columns"><div className="gov-sheet"><span className="gov-tag">Правило G04-S</span>
 <h2>{m.risk}</h2><p>{m.response} · {m.monitor_route}</p>
 <label>Период<select value={month} onChange={e=>choose(e.target.value)}>{months.map(m=><option key={m}>{m}</option>)}</select></label>
 <label>Реакция<select value={action} onChange={e=>pick(e.target.value)}><option value="observe">Наблюдать</option><option value="act">Принять меры</option><option value="escalate">Передать ответственному</option></select></label>
 {action!=='observe'&&<label className="gov-check"><input type="checkbox" checked={auto} onChange={e=>toggle(e.target.checked)}/> Сразу запросить сводку по {m.monitor_route}</label>}
 <button className="gov-primary" disabled={busy} onClick={()=>submit(async post=>{await post('/state/risks',{period:month,action,auto_request:auto&&action!=='observe'});return 'Риск зарегистрирован.'})}>Зарегистрировать риск</button>
 <p>Сам риск остаётся у ведомства. Партнёру отправляются только тема, период и территория.</p></div>
 <section className="gov-sheet"><h2>Задачи и отклонения</h2>
 {!desk.tasks.length&&<p>Задач пока нет. При отклонении от полного квартального плана появится задача на объяснение.</p>}
 {desk.tasks.map(t=><article key={t.id} className="gov-ticket">
 <h3>{t.kind==='risk'?t.content.risk:'Квартальное отклонение'} · {t.period}</h3>
 <p>{t.content.response} · {t.content.assignee} · до {t.content.due}</p>
 {t.kind==='deviation'&&<p>План {t.content.plan} · факт {t.content.fact}</p>}
 {t.content.request_id?<p>Отправлен запрос № {t.content.request_id}</p>:t.content.route&&<button className="gov-text" onClick={()=>go(t.content.route)}>Проверить по {t.content.route}</button>}
 {t.content.status==='open'?<><label>Причина и принятые меры<input value={cause[t.id]??''} onChange={e=>text({...cause,[t.id]:e.target.value})} maxLength={200}/></label>
 <button className="gov-secondary" disabled={busy||!cause[t.id]?.trim()} onClick={()=>submit(async post=>{await post('/state/tasks/'+t.id,{explanation:cause[t.id]});text({...cause,[t.id]:''});return 'Объяснение сохранено.'})}>Сохранить объяснение</button></>:<p>{t.content.status==='resolved'?'План выполнен':'Объяснение принято'} · {t.content.explanation}</p>}
 </article>)}</section></div>
}
