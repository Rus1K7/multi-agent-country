import {useEffect,useMemo,useState} from 'react';
import {request} from '../../api/exchangeClient';
import type {Desk,Graph,Org,Seat} from '../../api/country';
import {messageOf} from '../../lib/actions';

const labels:Record<string,string>={directed_by:'под руководством',under_ministry:'в ведении',chamber_of:'палата',
  advises:'рекомендует',supports:'обеспечивает',coordinates_with:'взаимодействует',reports_to:'отчитывается',
  requires:'требует',owned_by:'владеет',managed_by:'курирует',changes:'меняет',measured_in:'территория',
  threatens:'создаёт риск',pursued_by:'программа',includes:'включает',affects:'влияет',supplied_from:'поставка'};
const roles:Record<string,string>={selection:'Выбор проектов',approval:'Согласование',check:'Проверка условий',monitor:'Мониторинг'};
const groups=[
  ['all','Все органы'],['executive','Федеральная исполнительная власть'],['ministry','Министерства'],['service','Службы и агентства'],
  ['law','Правоохранительные органы'],['judicial','Судебная власть'],['legislative','Парламент'],
  ['territory','Регионы и муниципалитеты'],['other','Другие институты']
];
function belongs(o:Org,group:string){
  if(group==='executive')return ['I','II','III'].includes(o.section)||o.code==='GOVERNMENT';
  if(group==='law') return o.law;
  if(group==='service') return o.section!=='model'&&o.kind!=='ministry';
  if(group==='judicial') return ['court','court_group','judicial_support'].includes(o.kind);
  if(group==='legislative') return ['legislature','chamber'].includes(o.kind);
  if(group==='territory')return ['region','regional_legislature','local'].includes(o.kind);
  if(group==='other')return o.section==='model';
  return group==='all'||group===o.kind;
}
export function Directory({orgs,desk,seats,open,go,selectedCode}:{selectedCode?:string;orgs:Org[];desk:Desk;seats:Seat[];open:(login:string)=>void;go:(tab:string)=>void}){
  const [query,search]=useState(''), [group,filter]=useState('all'),[selected,select]=useState(selectedCode??desk.agency);
  const [territory,setTerritory]=useState(''),[role,setRole]=useState('');
  const unfiltered=!query&&group==='all'&&!territory&&!role;
  const [mode,setMode]=useState('structure'),[direction,changeDir]=useState('both'),[list,setList]=useState(false);
  const [graph,setGraph]=useState<Graph>(),[error,setError]=useState('');
  const [node,setNode]=useState('');
  const byCode=useMemo(()=>Object.fromEntries(orgs.map(o=>[o.code,o])),[orgs]);
  const filtered=orgs.filter(o=>(!role||role===o.process_role)&&(!territory||territory===o.territory)&&belongs(o,group)&&[o.title,o.alias,o.code,o.reference_name].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const active=filtered.find(o=>o.code===selected)??filtered[0];
  const seat=seats.find(s=>s.agency===active?.code&&s.login!=='ministr');
  const self=active?.code===desk.agency;
  useEffect(()=>{
    let live=true;
    setError('');setGraph(undefined);
    request<Graph>('/directory/graph?mode='+mode).then(v=>{if(live)setGraph(v)}).catch(e=>{if(live)setError(messageOf(e))});
    return ()=>{live=false};
  },[mode]);
  const titles=Object.fromEntries(graph?.nodes.map(n=>[n.id,n.title])??[]);
  const root=mode==='calculation'?(node||'agency:'+desk.agency):mode==='exchange'?desk.agency:active?.code;
  const incoming=graph?.edges.filter(e=>e.target===root &&direction!=='out')??[];
  const outgoing=graph?.edges.filter(e=>e.source===root &&direction!=='in')??[];
  function jump(id:string){if(mode==='calculation')setNode(id);else {search('');filter('all');setTerritory('');setRole('');select(id);setMode('structure')}}
  function tree(nodes:Org[],level=0):React.ReactNode{
    return nodes.sort((a,b)=>Number(b.kind==='ministry')-Number(a.kind==='ministry')||a.title.localeCompare(b.title,'ru')).map(o=>{
      const kids=orgs.filter(c=>c.head===o.code);
      const link=<button className="org-link" aria-pressed={o.code===active?.code} onClick={()=>select(o.code)}>
        {o.title}{kids.length>0&&<small>{kids.length}</small>}</button>;
      if(kids.length&&unfiltered)return <details key={o.code} open={active?.head===o.code||byCode[active?.head]?.head===o.code||active?.code===o.code}>
        <summary><span>{o.title}</span> <small>{kids.length}</small></summary>
        <div className="org-sub">{link}{tree(kids,level+1)}</div></details>;
      return <div key={o.code}>{link}</div>;
    });
  }
  return <div className="gov-columns">
    <aside className="gov-sheet gov-aside">
      <div className="gov-row"><h2>Органы власти</h2><b>{filtered.length}</b></div>
      <input type="search" aria-label="Найти орган" value={query} placeholder="Название, псевдоним или код" onChange={e=>search(e.target.value)}/>
      <select aria-label="Группа органов" value={group} onChange={e=>filter(e.target.value)}>
        {groups.map(([k,t])=><option value={k} key={k}>{t} · {orgs.filter(o=>belongs(o,k)).length}</option>)}
      </select>
      <select aria-label="Территория органа" value={territory} onChange={e=>setTerritory(e.target.value)}>
        <option value="">Все территории</option><option value="NG">Общегосударственные органы</option>
        <option value="NORTH">Север</option><option value="SOUTH">Юг</option>
      </select>
      <select aria-label="Роль в процессе" value={role} onChange={e=>setRole(e.target.value)}>
        <option value="">Все роли в процессе</option>
        {Object.entries(roles).map(([v,t])=><option key={v} value={v}>{t}</option>)}
      </select>
      {!unfiltered&&<button className="gov-text" onClick={()=>jump(desk.agency)}>Сбросить фильтры</button>}
      <div className="org-list">{unfiltered?<>
        <h4>Президент, Правительство и органы исполнительной власти</h4>
        {tree(orgs.filter(o=>['PRESIDENT','GOVERNMENT'].includes(o.code)))}
        <h4>Палаты, суды и другие институты</h4>
        {tree(orgs.filter(o=>!o.head&&!['PRESIDENT','GOVERNMENT'].includes(o.code)))}
      </>:tree(filtered)}
      {!filtered.length&&<p>Совпадений нет.</p>}</div>
    </aside>
    {active?<div className="gov-sheet">
      <div className="gov-row"><span className="gov-tag">{active.code} · {active.kind==='ministry'?'Министерство':active.section==='model'?'Учебная структура':'Федеральный орган'}</span>
        {self?<button className="gov-primary" onClick={()=>go('overview')}>Мой кабинет</button>:seat&&<button className="gov-secondary" onClick={()=>open(seat.login)}>Войти как {active.title}</button>}</div>
      <h2 className="gov-title">{active.title}</h2>
      <p>{active.reference_name}{active.alias&&' · '+active.alias}</p>
      <div className="gov-info"><div><small>Направление</small><strong>{active.focus||active.topic}</strong></div>
        <div><small>Сводка ведомства</small><strong>{active.topic}</strong></div>
        <div><small>Участие в бюджете</small><strong>{roles[active.process_role]}</strong></div>
      </div>
      <p>{active.head?'Руководящий орган · '+(byCode[active.head]?.title??active.head):'Вне подчинения ведомствам в учебном реестре'}</p>
      {active.examples?.length>0&&<p>Связь с учебным примером «Бюджет» · {active.examples.join(', ')}. Это уже принятое обязательство.</p>}
      {self&&desk.ministry&&<button className="gov-secondary" onClick={()=>go('decision')}>Задачи и история ведомства</button>}
      <div className="gov-row gov-spaced"><h3>Связи</h3><div className="gov-toggle">
        {Object.entries({structure:'Структура',exchange:'Обмен',calculation:'Расчёт'}).map(([v,t])=><button key={v} aria-pressed={mode===v} onClick={()=>{setMode(v);setNode('')}}>{t}</button>)}
      </div></div>
      {mode!=='structure'&&<p>Показаны только связи вашего кабинета · {byCode[desk.agency].title}</p>}
      <div className="gov-row gov-view">
        <select aria-label="Направление связей" value={direction} onChange={e=>changeDir(e.target.value)}>
          <option value="both">Оба направления</option><option value="out">Исходящие</option><option value="in">Входящие</option></select>
        <button className="gov-text" onClick={()=>setList(!list)}>{list?'Показать граф':'Показать список'}</button>
      </div>
      {mode==='calculation'&&graph&&<select aria-label="Объект расчёта" value={root} onChange={e=>setNode(e.target.value)}>
        {!titles[root]&&<option value={root}>Выберите доступный узел</option>}
        {graph.nodes.map(n=><option key={n.id} value={n.id}>{n.title} · {n.id}</option>)}</select>}
      {error&&<p role="alert">{error}</p>}
      {graph&&<div className={'gov-graph'+(list?' plain':'')}>
        {!list&&<div className="gov-node">{titles[root]??byCode[root]?.title??'Связи кабинета'}</div>}
        {incoming.concat(outgoing).map((edge,i)=>{
          const id=edge.source===root?edge.target:edge.source;
          return <button key={i} className="gov-edge" onClick={()=>jump(id)}>
            <span>{titles[edge.source]??edge.source} → {titles[edge.target]??edge.target}</span>
            <small>{edge.route} {labels[edge.relation]??edge.relation}</small></button>})}
        {!incoming.length&&!outgoing.length&&<p>В этом направлении нет доступных связей.</p>}
      </div>}
      <small>{mode==='structure'?'Стрелка направлена от органа к его руководителю или партнёру. Организационная связь не даёт права запрашивать сведения.':mode==='exchange'?'Стрелка идёт от инициатора к владельцу сводки. Содержание доступно только сторонам.':'Связи действующей редакции базы знаний, доступные вашей роли.'}</small>
      <p className="gov-foot">{active.section==='model'?'Учебные институты и роли.':'Ориентир структуры — Указ № 326, раздел '+active.section+'.'} Обмен по учебному правилу SIM-EXCHANGE-01. Данные условные.</p>
    </div>:<div className="gov-sheet">Измените поисковый запрос или группу органов.</div>}
  </div>
}
