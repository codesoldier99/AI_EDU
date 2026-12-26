export type Role = 'mentor' | 'student' | 'admin' | 'reviewer' | 'judge' | 'study_export'
export type Mode = {demo:boolean; version:string; choices: {key:string; name:string; role:Role}[]}
export type StudentProfile = {sid:string; name:string; cohort:string; klass:string}
export type Member = {subject:string; label:string; duty:string; lead:boolean; profile?:StudentProfile|null}
export type Project = {id:string; title:string; team:string; members:Member[]; code:string; can_submit:boolean; judges?:string[]; source_code:string|null; team_revision:number; team_limits?:{submitted:boolean;contributors:string[]}}
export type Dimension = [string,number,string,string,string]
export type Rubric = {dims:Dimension[]; threshold:number}
export type Task = {id:string; project_id:string; title:string; state:string; instructions:string; point:string; due:string; revision:number; rubric:Rubric; source_task:string|null}
export type Source = {code:string; title:string; tasks:{code:string;name:string;milestone:boolean;parent:string}[]}
export type Workspace = {projects:Project[]; tasks:Task[]; catalog?:Source[]; students?:Record<string,string>; rubric?:Dimension[]}
export type Work = {subject:string; number:number; work:string; evidence:string}
export type Session = {id:string;title:string;number:number;summary:string;room:string;starts:string;ends:string;mark:number|null}
export type Mark = {mark:number; reason:string}
export type Version = {
 id:string; number:number; summary:string; changes:string; received_at:string; late:boolean
 files:{kind:string;size:number}[]; repository_url:string; members:(Member|string)[]
 contributions:Work[]
 feedback:{dimension:number;advice:string;at:string}[]
 defense:null|{starts:string;ends:string;room:string;judge?:string;record?:{mark:number;question:string;answer:string}}
 decision:null|{decision:string;note:string;created_at:string}
 reviews?: {weighted:number;entries:Mark[]}[]
}
export type Assignment = {pages?:number;id:string; summary:string; rubric:Rubric}
export type Audit = {at:string; code:string; action:string; target:string}
export const roleLabel:Record<Role,string> = {mentor:'导师',student:'学生',admin:'管理员',reviewer:'评审',judge:'现场评委',study_export:'研究员'}
export const localInput=(time:Date)=>new Date(time.getTime()-time.getTimezoneOffset()*60000).toISOString().slice(0,16)
export const stateLabel:Record<string,string> = {open:'待提交',submitted:'待送审',reviewing:'评审中',extra:'第三评审中',pending:'待验收',accepted:'已验收',returned:'待补交'}
export const date = (s:string) => new Date(s).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
let token=''
export function identify(value:string){token=value}

export async function request(path:string, init:RequestInit) {
 const headers=new Headers(init.headers)
 if(token) headers.set('Authorization','Bearer '+token)
 const response=await fetch('/api/evaluation'+path,{...init,headers,cache:'no-store'})
 if(!response.ok){
   const body=await response.json().catch(()=>({}))
   throw new Error(body.message||'操作未完成，请刷新或重新登录。')
 }
 return response
}
export async function get<T>(path:string):Promise<T>{
 return (await (await request(path,{})).json()).data
}
export async function post<T=unknown>(path:string,body:unknown):Promise<T>{
 const init=body instanceof FormData?{body}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}
 return (await (await request(path,{...init,method:'POST'})).json()).data
}
export async function download(id:string,n:number,role:Role,name:string){
 const r=await request('/versions/'+id+'/files/'+n+'?role='+role,{})
 saveBlob(await r.blob(),name)
}
export async function downloadStudy(point:string){
 const r=await request('/study/exports?study_key=demo-edu03&point='+point,{})
 saveBlob(await r.blob(),'AI_EDU-03-'+(point==='all'?'T3-T5':point)+'.csv')
}
export function saveBlob(blob:Blob,name:string){
 const url=URL.createObjectURL(blob)
 const a=document.createElement('a')
 a.href=url; a.download=name; a.click()
 window.setTimeout(()=>URL.revokeObjectURL(url),10000)
}
