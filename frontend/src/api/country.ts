import { useState, useEffect } from 'react';
import { request } from './exchangeClient';
import type { CatalogIndicator } from './catalogClient';
import { DEMO_SEATS } from '../lib/seats';

export interface Seat {agency:string;login:string;title:string;role:string;alias?:string;kind?:string;topic?:string}
export interface Org {code:string;title:string;reference_name:string;kind:string;section:string;alias:string;head:string;topic:string;focus:string;law:boolean;territory:string;examples:string[];process_role:string}
export interface Route {id:string;requester:string;provider:string;label:string;basis:string}
export interface Ministry {goal_name:string;program_name:string;resource:string;risk:string;response:string;monitor_route:string;binding:string;source:string}
export interface Edge {source:string;target:string;relation:string;route?:string}
export interface Graph {nodes:{id:string;title:string}[];edges:Edge[];version:number}
export interface Desk {agency:string;version:number;now:string;routes:Route[];ministry:Ministry|null;metric:(CatalogIndicator & {period:string;supports_month?:boolean;source_sizes:Record<string,string>})|null;topic:string;can_write:boolean;
 tasks:{id:number;kind:string;period:string;content:Record<string,string>}[];
 priorities:{id:number;author:string;title:string;effective:string}[]}
export interface ActionRecord {id:number;task_id:number;period:string;kind:string;author:string;recorded_at:string;
  previous_status:string|null;content:Record<string,string>}
export interface Ticket {archived:boolean;request_id:number;period:string;state:string;route_id:string;requester:string;provider:string;label:string;basis:string;
  answer?:{status:string;as_of:string};version:number;due_at:string;escalated:boolean;reminded:boolean;
  history:{event_id:string;reply_to?:string;rule:string;before:string;after:string;at:string}[]}
export interface Report {id:number;period:string;version:number;status:string;as_of:string;evidence_ref:string}
export interface Chamber {run_id:number;revision:number;process_id:string;effect:string;chosen:string[];can_decide:boolean;next:string|null;status:string;reviews:{chamber:string;verdict:string;reason:string|null}[]}
export type Items<T>={items:T[];next_cursor?:number|null};
export type Post=<T=unknown>(path:string,body:unknown)=>Promise<T>;
let seats:Promise<Seat[]>|null=null;
// Наполнение списка задаёт сервер. Старые названия сохранены в подсказках сценария v2.
export function useSeats(){
  const [values,set]=useState<Seat[]>([]);
  useEffect(()=>{
    let live=true;
    seats??=request<Items<Seat>>('/seats').then(({items})=>items.map(s=>({...s,role:DEMO_SEATS.find(o=>o.login===s.login)?.role??s.topic??s.title})));
    seats.then(rows=>{if(live)set(rows)}).catch(()=>{seats=null});
    return ()=>{live=false};
  },[]);
  return values;
}
