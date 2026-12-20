import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {QueryClient,QueryClientProvider,useMutation,useQuery} from '@tanstack/react-query'
import {ArrowRight,BookOpenCheck,ClipboardCheck,Files,GraduationCap,Layers3,LayoutDashboard,LogOut,ShieldCheck,UserRound} from 'lucide-react'
import {get,identify,post,roleLabel,date,type Role,type Mode,type Audit} from './api'
import {Queue,StudyDesk} from './Outcomes'
import {JudgeDesk} from './FollowUp'
import {Agreement} from './Agreement'
import {Board} from './Board'
import {PilotReadiness} from './PilotReadiness'
import {ReviewDesk} from './ReviewDesk'
import './style.css'

const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}})
const icon={mentor:GraduationCap,student:UserRound,reviewer:ClipboardCheck,admin:ShieldCheck,judge:ClipboardCheck,study_export:ShieldCheck}
const labels={mentor:'项目管理',student:'我的交付',reviewer:'匿名评审',admin:'统计与审计',judge:'现场答辩',study_export:'研究导出'}
function AuditDesk({demo}:{demo:boolean}){
 const q=useQuery({queryKey:['audit'],queryFn:()=>get<Audit[]>('/audit')})
 return <><h1 className="mb-5">统计与审计</h1><Queue demo={demo}/>{!demo && <PilotReadiness/>}<Agreement/><h2>操作记录</h2><p>显示授权项目最近 80 条业务记录，时间为本地时间。</p>
 {q.error&&<p role="alert">{q.error.message}</p>}
 <div className="card mt-6 overflow-x-auto"><table><thead><tr><th>操作时间</th><th>项目</th><th>操作</th><th>对象编号</th></tr></thead>
 <tbody>{q.data?.map((e,i)=><tr key={i}><td>{date(e.at)}</td><td>{e.code}</td><td>{e.action}</td><td className="font-mono">{e.target.slice(0,8)}</td></tr>)}</tbody></table>
 {!q.data?.length&&<p className="p-5">{q.isLoading?'正在读取记录…':'暂无可查看的记录'}</p>}</div></>
}

function Portal({mode}:{mode:Mode}){
 const [user,setUser]=useState('mentor')
 const [active,setActive]=useState<Role|undefined>()
 const [name,setName]=useState('')
 const session=useQuery({queryKey:['platform'],enabled:!mode.demo,queryFn:()=>get<{roles:Role[]}>('/session')})
 const login=useMutation({mutationFn:async(key:string)=>{
   const choice=mode.choices.find(c=>c.key===key)!
   const result=await post<{token:string}>('/demo/'+key,{})
   identify(result.token)
   return choice
 },onSuccess:choice=>{
    client.removeQueries({predicate:q=>!['mode','platform'].includes(String(q.queryKey[0]))})
    setActive(choice.role);setName(choice.name);setUser(choice.key)
 }})
 const role=active??session.data?.roles[0]
 if(!role){
   return <div className="login"><section className="entry">
     <div className="eyebrow flex items-center gap-3"><Layers3 size={27}/> AI_EDU　 /　 项目制教学</div>
     <h1>项目评价工作台</h1><p>从提交里程碑材料，到独立评审和导师验收。</p>
     {mode.demo?<form onSubmit={e=>{e.preventDefault();login.mutate(user)}}>
       <label>选择演示身份<select value={user} onChange={e=>setUser(e.target.value)}>{mode.choices.map(c=><option key={c.key} value={c.key}>{c.name}</option>)}</select></label>
       <button className="primary w-full" disabled={login.isPending}>进入工作台 <ArrowRight size={17}/></button>
       <small>本地演示 v{mode.version} · 仅使用虚构材料，提交后会保存。</small>
     </form>:<p className="hint">{session.isLoading?'正在读取平台身份…':session.error?.message||'当前账号没有项目授权。'}</p>}
     {login.error&&<p role="alert">{login.error.message}</p>}
   </section></div>
 }
 const Icon=icon[role]
 const logout=()=>{identify('');setActive(undefined);setName('');login.reset();client.removeQueries({predicate:q=>q.queryKey[0]!=='mode'})}
 return <div className="shell">
  <aside><div className="brand"><span><Layers3 size={23}/></span><div>AI_EDU<small>项目制学习评价</small></div></div>
  <div className="navtitle">当前工作区</div><div className="navrow"><LayoutDashboard size={18}/>{labels[role]}</div>
  <div className="sidefoot"><span className="flex items-center gap-2"><BookOpenCheck size={17}/> 项目制教学</span><small>里程碑交付与量规双盲评审</small></div></aside>
  <main><header><div className="flex items-center gap-3"><Files size={18}/>项目评价 <span className="text-slate-300">/</span> {roleLabel[role]}</div>
   <div className="flex flex-wrap items-center gap-3">{mode.demo&&<span className="badge gold">本地演示 v{mode.version}</span>}
    <span className="flex items-center gap-2"><Icon size={17}/>{name||roleLabel[role]}</span>
    {mode.demo?<button className="subtle" onClick={logout}><LogOut size={16}/>切换身份</button>:
    (session.data?.roles.length??0)>1&&<select aria-label="角色" value={role} onChange={e=>setActive(e.target.value as Role)}>{session.data?.roles.map(r=><option key={r} value={r}>{roleLabel[r]}</option>)}</select>}
   </div></header>
   <article key={role+name}>
   {role==='judge'?<JudgeDesk/>:role==='study_export'?<StudyDesk/>:role==='admin'?<AuditDesk demo={mode.demo}/>:role==='reviewer'?<ReviewDesk/>:<Board role={role} demo={mode.demo}/>}
   </article>
  </main></div>
}
function App(){
 const q=useQuery({queryKey:['mode'],queryFn:()=>get<Mode>('/mode')})
 return q.data?<Portal mode={q.data}/>:<div className="entry">{q.error?'无法连接评价服务，请确认服务已启动。':'正在打开项目评价…'}</div>
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><QueryClientProvider client={client}><App/></QueryClientProvider></React.StrictMode>)
