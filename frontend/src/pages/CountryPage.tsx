import {useCallback,useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {request} from '../api/exchangeClient';
import {useSeats,type Org,type Desk,type Chamber,type Ticket,type Report,type Items,type Post} from '../api/country';
import {messageOf,outcomeUnknown} from '../lib/actions';
import {ApiError} from '../types';
import {ArchitectureView,useSeat} from './SeatShell';
import {Directory} from '../components/country/Directory';
import {Messages,stamp} from '../components/country/Messages';
import {Goals,Risks,Decisions} from '../components/country/Ministry';
import '../country.css';

export default function CountryPage(){
 const {user,leave,switchRole}=useSeat();
 const seats=useSeats();
 const [params,setParams]=useSearchParams();
 const [period,choose]=useState('2027-03'),[orgs,store]=useState<Org[]>([]),[desk,setDesk]=useState<Desk>();
 const [tickets,setTickets]=useState<Ticket[]>([]),[reports,setReports]=useState<Report[]>([]),[votes,setVotes]=useState<Chamber[]>([]);
 const [busy,working]=useState(false),[error,fail]=useState(''),[success,done]=useState('');
 const [pages,setPages]=useState(1),[more,setMore]=useState(false);
 const token=useRef(0),keys=useRef(new Map<string,string>());
 const review=['DUMA','SENATE','GOVERNMENT','PARLIAMENT','TREASURY','PRESIDENT','FINANCE','CONTROL'].includes(user.agency);
 const chamber=['DUMA','SENATE'].includes(user.agency);
 const tab=params.get('tab')??(chamber?'decision':user.login.startsWith('org_')?'overview':'structure');
 const handle=useCallback((e:unknown)=>{if(e instanceof ApiError&&e.status===401)leave();else fail(messageOf(e))},[leave]);
 const reload=useCallback(async()=>{
   const at=++token.current;
   const [d,r,b,c]=await Promise.all([request<Desk>('/state?period='+period),request<Items<Report>>('/status-reports'),
      request<Items<Ticket>>('/exchange/requests'),review&&user.agency!=='PRESIDENT'?request<Items<Chamber>>('/chambers'):Promise.resolve({items:[]})]);
   const rows=b.items.slice();let cursor=b.next_cursor;
   for(let i=1;i<pages&&cursor;i++){const part=await request<Items<Ticket>>('/exchange/requests?cursor='+cursor);rows.push(...part.items);cursor=part.next_cursor;}
   if(at!==token.current)return;
   setMore(!!cursor);setDesk(d);setTickets(rows);setReports(r.items);setVotes(c.items);
 },[period,pages,user.agency,review]);
 useEffect(()=>{request<Items<Org>>('/directory?limit=500').then(r=>store(r.items)).catch(handle)},[handle]);
 useEffect(()=>{
   void reload().catch(handle);
   const id=setInterval(()=>{if(!document.hidden&&!busy)void reload().catch(handle)},6000);
   return ()=>{clearInterval(id);token.current++};
 },[reload,handle,busy]);
 const post:Post=async <T,>(path:string,body:unknown)=>{
    const signature=JSON.stringify([path,body]),key=keys.current.get(signature)??crypto.randomUUID();
    keys.current.set(signature,key);
    try{const r=await request<T>(path,{method:'POST',key,body});keys.current.delete(signature);return r}
    catch(e){if(!outcomeUnknown(e))keys.current.delete(signature);throw e}
 };
 async function submit(fn:(post:Post)=>Promise<string>){
  if(busy)return;
  working(true);fail('');done('');
  try{done(await fn(post))}catch(e){handle(e)}finally{working(false)}
 }
 function go(tab:string,route?:string){setParams(route?{tab,route}:{tab});fail('');done('')}
 const me=orgs.find(o=>o.code===user.agency);
 if(!desk||!me)return <div className="country"><p role="status">{error||'Открываем государственный реестр…'}</p><button className="gov-secondary" onClick={()=>location.reload()}>Обновить</button></div>;
 const pending=tickets.filter(t=>t.provider===user.agency&&t.state==='waiting').length;
 const tabs={structure:'Структура',overview:'Мой кабинет · Обзор',...(desk.ministry?{goals:'Цели и показатели',risks:'Риски'}:{}),requests:'Запросы'+(pending?' · '+pending:''),...(review||desk.ministry?{decision:'Решения'}:{}),architecture:'Архитектура C4'};
 const current=tab in tabs?tab:'overview';
 const common={desk,submit,busy};
 return <div className="country">
  <div className="gov-row gov-heading"><div><span className="gov-eyebrow">Стратегическое планирование · 2027</span>
  <h1>Государство</h1></div>
  <div className="gov-counters">
  <span><b>{orgs.length}</b> организаций</span><span><b>{orgs.filter(o=>o.kind==='ministry').length}</b> {orgs.filter(o=>o.kind==='ministry').length===21?'министерство':'министерства'}</span>
  <a className="gov-secondary" href="/defense.html" target="_blank" rel="noopener noreferrer">Показ для защиты</a>
  <button className="gov-secondary" onClick={()=>{fail('');void reload().catch(handle)}}>Обновить</button>
  </div></div>
  <nav className="gov-tabs" aria-label="Государство">{Object.entries(tabs).map(([id,name])=><button key={id} aria-current={current===id?'page':undefined} onClick={()=>go(id)}>{name}</button>)}</nav>
  {(error||success)&&<div className={'gov-message'+(error?' failed':'')} role={error?'alert':'status'}>{error||success}</div>}
  {current==='architecture'&&<ArchitectureView/>}
  {current==='structure'&&<Directory orgs={orgs} desk={desk} seats={seats} selectedCode={params.get('org')??undefined} open={login=>switchRole(login,undefined,'/state?tab=overview')} go={go}/>}
  {current==='overview'&&<div className="gov-columns overview"><section className="gov-sheet">
    <span className="gov-tag">{me.code} · {user.login}</span>
    <h2 className="gov-title">{me.title}</h2><p>{me.reference_name}</p>
    <div className="gov-info"><div><small>Моя сводка</small><strong>{me.topic}</strong></div>
    <div><small>Ожидают моего ответа</small><strong>{pending}</strong></div><div><small>Маршруты обмена</small><strong>{desk.routes.length}</strong></div></div>
    {desk.ministry&&<><h3>{desk.ministry.goal_name}</h3><p>{desk.ministry.program_name} · {desk.ministry.resource}</p>
    <p>{desk.ministry.binding==='existing'?'Основной отраслевой показатель участвует в бюджетном отборе.':desk.ministry.binding==='transport_v1_only'?'В опыте M41 готовность подтверждает Север. Показатель сам по себе не открывает мастерскую.':'Мониторинг без отдельного бюджетного проекта.'}</p>
    <button className="gov-secondary" onClick={()=>go('goals')}>Открыть показатель {desk.metric?.code}</button></>}
    <div className="gov-row gov-actions"><button className="gov-primary" onClick={()=>go('requests')}>Перейти к запросам</button>
    {(review||desk.ministry)&&<button className="gov-secondary" onClick={()=>go('decision')}>Решения</button>}
    {(!user.login.startsWith('org_')||me.code==='TRANSPORT')&&<Link to="/exchange">Бюджет и согласование</Link>}</div>
    <h3>Последние сообщения</h3>
    {tickets.slice(0,4).map(t=><p key={t.request_id}>{t.route_id} · {t.label} · {t.answer?'получен ответ':t.state==='waiting'?'на уточнении':'закрыто'} · {t.period}</p>)}
    {!tickets.length&&<p>Обращений пока нет.</p>}
   </section>
   <div className="gov-stack"><section className="gov-sheet"><h3>Стратегический приоритет</h3>{desk.priorities.length?desk.priorities.slice(0,3).map(p=><p key={p.id}>{p.title} · с {p.effective}<br/><small>{p.author}{desk.ministry&&<> · Программа ведомства «{desk.ministry.program_name}»</>}</small></p>):<p>Президент пока не опубликовал приоритет.</p>}</section>
   <section className="gov-sheet"><h3>Полномочия</h3><p>{user.name}</p><p>{desk.can_write?'Вы можете передавать только разрешённые сводки своего ведомства.':'Вы подписываете роспись. Редактирование плана и отраслевых сводок недоступно.'}</p><p>Учебная норма SIM-EXCHANGE-01</p></section></div></div>}
  {current==='requests'&&<Messages {...common} orgs={orgs} tickets={tickets} reports={reports} initial={params.get('route')??undefined} more={more?()=>setPages(x=>x+1):undefined}/>}
  {current==='goals'&&desk.ministry&&<Goals {...common} period={period} setPeriod={choose}/>}
  {current==='risks'&&desk.ministry&&<Risks {...common} go={id=>go('requests',id)}/>}
  {current==='decision'&&<Decisions {...common} records={votes} tickets={tickets} review={review} go={go} more={more?()=>setPages(x=>x+1):undefined}/>}
  <p className="gov-foot">Учебные данные · реестр версии {desk.version} · время обмена {stamp(desk.now)} UTC</p>
 </div>
}
