import {useState} from 'react'
import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query'
import {BookOpenCheck,CheckCircle2,Download,RefreshCw,Send,ShieldCheck,Users} from 'lucide-react'
import {get,post,downloadStudy,date,type Version} from './api'

export type Feedback={strength:string;next_step:string}
export function FeedbackNote({note}:{note?:Feedback|null}){
 if(!note)return null
 return <div className="personal-note">
   <h3>导师个人反馈</h3>
   <p><strong>贡献亮点　</strong>{note.strength}</p>
   <p><strong>下一步建议　</strong>{note.next_step}</p>
 </div>
}

type Entry={personal_feedback?:Feedback|null;subject:string;label:string;duty:string;status:string;rule?:string;value?:number}
type Allocation={point:string;team:number;members:Entry[]}
type Receipt={personal_feedback?:Feedback|null;point:string;value:number;confirmed_at:string}
const label:Record<string,string>={open:'未确认',pending:'待回传',delivered:'已回传',retry:'待重试',occupied:'本测点已计分'}

export function Personal({id}:{id:string}){
 const q=useQuery({queryKey:['personal',id],queryFn:()=>get<Receipt|null>('/results/'+id+'/mine')})
 return <section className="card pad"><div className="spread"><h2>我的成绩</h2>
 <button className="subtle" onClick={()=>q.refetch()}><RefreshCw size={15}/>刷新成绩</button></div>
 {q.error&&<p role="alert">{q.error.message}</p>}
 {q.isSuccess&&(q.data?<><div className="row"><p>{q.data.point}　导师确认于 {date(q.data.confirmed_at)}</p><strong className="text-xl">{Number(q.data.value).toFixed(2)} / 5</strong></div><FeedbackNote note={q.data.personal_feedback}/></>
 :<p>本版已通过团队验收，个人成绩待导师核实。</p>)}</section>
}

export function Allocate({v}:{v:Version}){
 const path='/results/'+v.id+'/allocations'
 const cache=useQueryClient()
 const q=useQuery({queryKey:[path],queryFn:()=>get<Allocation>(path)})
 const [picked,set]=useState<Record<string,string>>({})
 const [notes,setNotes]=useState<Record<string,Feedback>>({})
 const update=(key:string,note?:Feedback)=>{
   const next={...notes}
   if(note)next[key]=note
   else delete next[key]
   setNotes(next);confirm(false)
 }
 const [rule,change]=useState('')
 const [confirmed,confirm]=useState(false)
 const save=useMutation({mutationFn:()=>post<Allocation>(path,{
   items:Object.entries(picked).map(([member_key,value])=>({member_key,value,personal_feedback:notes[member_key]})),rule,confirmed
 }),onSuccess:r=>{cache.setQueryData([path],r);set({});setNotes({});change('');confirm(false)}})
 const count=Object.keys(picked).length
 const open=q.data?.members.some(m=>m.status==='open')
 return <section className="card pad"><div className="spread"><h2 className="flex gap-2 items-center"><Users size={19}/>确认个人成绩 · V{v.number}</h2>
 {q.data&&<span className="badge">{q.data.point}　团队均分 {Number(q.data.team).toFixed(2)}</span>}</div>
 <p>依据本版成员分工和实际贡献逐人核对。未选中的成员保留待确认状态。</p>
 {q.data&&<div className="hint">贡献登记 {q.data.members.filter(m=>v.contributions.some(c=>c.subject===m.subject)).length} / {q.data.members.length} 人 · 登记情况仅作核对，不自动换算为个人分。</div>}
 {q.error&&<p role="alert">{q.error.message}</p>}
 {q.data&&<form onSubmit={e=>{e.preventDefault();save.mutate()}} onChange={()=>save.reset()}>
 {q.data.members.map(m=>{
   const note=notes[m.subject]
   const score=Number(m.value??picked[m.subject])
   const gap=score-Number(q.data.team)
   const c=v.contributions.find(entry=>entry.subject===m.subject)
   return <div key={m.subject} className="person-score">
     <div className="spread">{m.status==='open'?<label className="check"><input type="checkbox" aria-label={'确认'+m.label} checked={m.subject in picked}
       onChange={e=>{const next={...picked};if(e.target.checked)next[m.subject]='';else delete next[m.subject];set(next);confirm(false)}}/>{m.label} · {m.duty}</label>
       :<b>{m.label} · {m.duty}</b>}
       {m.subject in picked?<input className="score-entry" aria-label={m.label+'个人分'} type="number" min="1" max="5" step=".01" placeholder="1–5 分" required
        value={picked[m.subject]} onChange={e=>{set({...picked,[m.subject]:e.target.value});confirm(false)}}/>:
        <span className="badge gray">{m.value&&Number(m.value).toFixed(2)+' 分 · '}{label[m.status]}</span>}</div>
     {c?<><p>{c.work}</p><small>证据位置　{c.evidence}</small></>:<small>本版未登记贡献，请单独核实后再确认。</small>}
     {score>=1&&score<=5&&<small>个人分与团队均分之差　{gap>0?'+':''}{gap.toFixed(2)} 分</small>}
     {m.subject in picked&&<>
       <label className="check"><input type="checkbox" checked={!!note}
         onChange={e=>update(m.subject,e.target.checked?{strength:'',next_step:''}:undefined)}/>给{m.label}写个人反馈</label>
       {note&&<div className="personal-edit">
         <small>随成绩一起发布给这名学生，确认后不可覆盖。请勿填写其他成员的隐私信息。</small>
         <label>贡献亮点<textarea aria-label={m.label+'贡献亮点'} required rows={2} maxLength={300} value={note.strength}
           placeholder="结合分工和证据，说明具体成果" onChange={e=>update(m.subject,{...note,strength:e.target.value})}/></label>
         <label>下一步建议<textarea aria-label={m.label+'下一步建议'} required rows={2} maxLength={300} value={note.next_step}
           placeholder="说明下一次交付可以验证的改进" onChange={e=>update(m.subject,{...note,next_step:e.target.value})}/></label>
       </div>}
     </>}
     <FeedbackNote note={m.personal_feedback}/>
     {m.rule&&<small>内部核对依据　{m.rule}</small>}
   </div>
 })}
 {open&&count>0&&<><label>本次确认依据<textarea required maxLength={300} rows={2} value={rule} onChange={e=>{change(e.target.value);confirm(false)}} placeholder="说明分配规则或核对依据，仅导师可见。"/></label>
 <label className="check"><input required type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>我已核对 {count} 人的个人分。确认后进入回传队列，同一项目每人每测点只计一次，页面不能覆盖。</label>
 <div className="actions"><button className="primary" disabled={!confirmed||!rule.trim()||save.isPending}>确认并加入队列</button></div></>}
 {save.error&&<p role="alert">{save.error.message}</p>}
 {save.isSuccess&&<p className="hint" role="status">已保存。管理员可核对回传状态。</p>}
 </form>}</section>
}

type Signal={id:string;code:string;project_code:string;point:string;attempts:number;status:string;last_attempt:string|null}
type Preflight={batch:number;eligible:number;unmapped:number;not_member:number;conflict:number;replay:number}
export function Queue({demo}:{demo:boolean}){
 const cache=useQueryClient()
 const q=useQuery({queryKey:['signals'],queryFn:()=>get<Signal[]>('/signals')})
 const check=useMutation({mutationFn:()=>get<Preflight>('/signals/preflight')})
 const report=check.data
 const send=useMutation({mutationFn:()=>post<{sent:number;retry:number}>('/signals/demo-dispatch',{}),
   onSuccess:async()=>{await q.refetch();await cache.invalidateQueries({queryKey:['audit']})}})
 const rows=q.data||[]
 const waiting=rows.filter(r=>r.status!=='delivered').length
 return <section className="card pad mb-6"><div className="spread"><h2 className="flex items-center gap-2"><Send size={18}/>成绩回传</h2>
 <button className="subtle" disabled={check.isPending} onClick={()=>{check.reset();q.refetch()}}><RefreshCw size={16}/>更新队列</button></div>
 <p>{demo?'发送至本机独立 AI_EDU 演示库。每次最多处理 100 条，逐条核对回执。':'预检仅核对下一批最多 100 条记录。写入由主平台侧工具单独执行。'}</p>
 <div className="spread mt-4"><div className="flex flex-wrap gap-3">
 <span className="badge gold">待处理 {waiting}</span><span className="badge">已核对 {rows.length-waiting}</span></div>
 {demo?<button className="primary" onClick={()=>send.mutate()} disabled={!waiting||send.isPending}>{send.isPending?'核对中…':'回传至演示库'}</button>:
 <button onClick={()=>check.mutate()} disabled={!waiting||q.isFetching||check.isPending}>{check.isPending?'检查中…':'回传预检'}</button>}</div>
 {check.error&&<p role="alert">{check.error.message}</p>}
 {report&&<div className="mt-4" role="status">
   <h3>本批 {report.batch} 条 · 可核对 {report.eligible} 条</h3>
   <div className="grid gap-2 grid-cols-2 sm:grid-cols-4 my-3">
     {Object.entries({'可新增':report.eligible-report.replay,'可补回执':report.replay,
       '学号未映射':report.unmapped,'项目或成员不匹配':report.not_member}).map(([name,n])=>
       <div key={name}><small>{name}</small><strong>{n}</strong></div>)}
   </div>
   <p>回执冲突 {report.conflict} 条。{report.conflict>0?'请先核实原记录和学生映射。':''}本次预检未写入成绩。</p>
 </div>}
 {q.error&&<p role="alert">{q.error.message}</p>}
 {send.error&&<p role="alert">{send.error.message}</p>}
 {send.data&&<p role="status" className={'hint '+(send.data.retry?'warn':'')}>本次已核对 {send.data.sent} 条，待重试 {send.data.retry} 条。</p>}
 {rows.length>0&&<details><summary>查看投递记录</summary><div className="overflow-x-auto"><table><thead><tr><th>凭据</th><th>项目</th><th>测点</th><th>尝试</th><th>状态</th><th>最近操作</th></tr></thead>
 <tbody>{rows.map(s=><tr key={s.id}><td>{s.id.slice(0,8)}</td><td>{s.code}{s.project_code!==s.code&&<small>平台项目 {s.project_code}</small>}</td><td>{s.point}</td><td>{s.attempts}</td><td>{label[s.status]}</td><td>{s.last_attempt?date(s.last_attempt):'—'}</td></tr>)}</tbody></table></div></details>}
 </section>
}

type Study={columns:string[];rows:(string|number)[][]}
export function StudyDesk(){
 const [point,select]=useState('all')
 const q=useQuery({queryKey:['study',point],queryFn:()=>get<Study>('/study/preview?point='+point)})
 const save=useMutation({mutationFn:downloadStudy})
 const rows=q.data?.rows||[]
 const missing=rows.filter(r=>r[11]!=='').length
 const notes=Array.from(new Set(rows.map(r=>String(r[11])).filter(Boolean)))
 return <><div className="spread"><div><h1>研究数据导出</h1><p>项目交付 · T3 至 T5　/　虚构样本</p></div>
 <button className="primary" onClick={()=>save.mutate(point)} disabled={!rows.length||save.isPending}><Download size={17}/>下载 CSV</button></div>
 <div className="stats card">{[{title:'研究对象',count:new Set(rows.map(r=>r[0])).size,Icon:Users},{title:'测点记录',count:rows.length,Icon:BookOpenCheck},
 {title:'已确认',count:rows.length-missing,Icon:CheckCircle2},{title:'缺失或待核对',count:missing,Icon:ShieldCheck}].map(({title,count,Icon})=>
 <div key={title}><span className="tile"><Icon size={22}/></span><div><p>{title}</p><b>{count}</b></div></div>)}</div>
 <div className="spread my-5"><div className="tabs">{['all','T3','T4','T5'].map(p=><button key={p} className={point===p?'on':''} onClick={()=>{select(p);save.reset()}}>{p==='all'?'全部测点':p}</button>)}</div>
 <button onClick={()=>q.refetch()}><RefreshCw size={15}/>刷新</button></div>
 {q.error&&<p role="alert">{q.error.message}</p>}{save.error&&<p role="alert">{save.error.message}</p>}
 {save.isSuccess&&<p role="status" className="hint mb-4">已生成导出文件，操作已记录。</p>}
 <section className="card overflow-hidden"><div className="pad"><h2>每人每测点一行</h2><p>同一研究代号可跨测点匹配。缺失值留空，多个项目同时有确认分时先核对归属。</p></div>
 <div className="overflow-x-auto"><table className="research"><thead><tr>{['研究代号','测点','五维均分','团队分','个人分','状态'].map(c=><th key={c}>{c}</th>)}</tr></thead>
 <tbody>{rows.map(r=><tr key={String(r[0])+r[1]}><td className="font-mono text-xs">{r[0]}</td><td>{r[1]}</td>
 <td>{r[11]?'—':r.slice(4,9).map(n=>Number(n).toFixed(2)).join(' / ')}</td>
 <td>{r[9]?Number(r[9]).toFixed(2):'—'}</td><td><strong>{r[10]?Number(r[10]).toFixed(2):'—'}</strong></td>
 <td><span className={'badge '+(r[11]?'gray':'')}>{r[11]||'已确认'}</span></td></tr>)}</tbody></table></div>
 {!rows.length&&<p className="pad">{q.isLoading?'正在读取测点…':'暂无授权范围内的记录。'}</p>}
 <div className="pad"><div className="flex flex-wrap gap-2">{notes.map(note=><span key={note} className="badge gray">{note} {rows.filter(r=>r[11]===note).length}</span>)}</div>
 <small>表内分数显示两位小数。CSV 另含量规代号和评审人数，保留八位小数。五维顺序以各自量规为准。</small></div></section>
 <p className="hint"><ShieldCheck size={18}/>仅导出研究代号与结构化成绩，不含姓名、学号、班级、项目名称、评语或附件。小样本仍需限制分享。</p></>
}
