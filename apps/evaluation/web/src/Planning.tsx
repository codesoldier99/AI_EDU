import {RosterImport} from './RosterImport'
import {useState} from 'react'
import {useMutation} from '@tanstack/react-query'
import {ArrowLeft,ArrowRight,BookOpen,Check,ChevronDown,Plus,RotateCcw,Send,Users} from 'lucide-react'
import {post,localInput,type Workspace,type Project,type Dimension,type Version} from './api'

type Nav={back:()=>void;after:(id:string)=>void}
export function TeamForm({data,project,back,after}:Nav&{data:Workspace;project?:Project}){
 const [source,setSource]=useState(project?.source_code||'')
 const [duties,setDuties]=useState<Record<string,string>>(()=>Object.fromEntries(
   project?.members.map(m=>[m.subject,m.duty])??Object.keys(data.students||{}).slice(0,2).map(k=>[k,''])))
 const [lead,setLead]=useState(project?.members.find(m=>m.lead)?.subject||Object.keys(duties)[0]||'')
 const save=useMutation({mutationFn:(form:FormData)=>project
   ?post('/projects/'+project.id+'/team',{duties,lead,revision:project.team_revision}).then(()=>({id:project.id}))
   :post<{id:string}>('/projects',{duties,lead,source_code:source,team:form.get('team'),title:form.get('title')||''}),
   onSuccess:r=>after(r.id)})
 const catalog=data.catalog||[]
 const template=catalog.find(p=>p.code===source)
 const [filter,search]=useState('')
 const locked=!!project?.team_limits?.submitted
 const protectedIds=project?.team_limits?.contributors||[]
 const original=project?.members.map(m=>m.subject)||[]
 const removed=original.filter(k=>!(k in duties))
 const added=Object.keys(duties).filter(k=>!original.includes(k))
 const names=(ids:string[])=>ids.map(k=>data.students?.[k]||k).join('、')
 const toggle=(id:string)=>{
   const next={...duties}
   if(id in next)delete next[id];else next[id]=project?.members.find(m=>m.subject===id)?.duty||''
   setDuties(next)
   if(!(lead in next))setLead(Object.keys(next)[0]||'')
 }
 return <><button className="back" onClick={back}><ArrowLeft size={17}/>项目与团队</button>
 <h1>{project?'调整成员与分工':'新建立项'}</h1>
 <p>{project?'后续提交将采用新分工，已收件的版本保留原记录。':'引用仓库中的任务树，或使用自拟题目创建一个独立演示项目。'}</p>
 <div className="columns mt-6"><form className="card pad" onSubmit={e=>{e.preventDefault();save.mutate(new FormData(e.currentTarget))}}>
 {project?<><h2>{project.title}</h2><p>{project.team} · 分工第 {project.team_revision} 版</p></>:<>
 <h2>项目资料</h2>
 <label>项目来源<select value={source} onChange={e=>setSource(e.target.value)}>
 <option value="">自拟题目</option>{catalog.map(p=><option key={p.code} value={p.code}>{p.code} · {p.title}</option>)}</select></label>
 {!source&&<label>项目名称<input name="title" placeholder="例如 校园无障碍路线规划" maxLength={100} required/></label>}
 <label>团队名称<input name="team" placeholder="填写团队名称" maxLength={80} required/></label>
 </>}
 <h2 className="mt-6">成员与分工</h2><p>每组最多 3 人。勾选学生并填写职责。</p>
 {locked?<p className="hint">已有交付版本，成员名单已锁定。可调整分工或更换提交人。</p>:
 <input type="search" aria-label="查找候选学生" placeholder="按姓名或学号筛选，已选成员保持可见" value={filter} onChange={e=>search(e.target.value)}/>}
 {Object.entries(data.students||{}).filter(([k,label])=>k in duties||(!locked&&(k+' '+label).toLowerCase().includes(filter.trim().toLowerCase()))).map(([k,label])=><div className="person" key={k}>
   <label className="check"><input type="checkbox" checked={k in duties} disabled={locked||protectedIds.includes(k)||(!(k in duties)&&Object.keys(duties).length>=3)} onChange={()=>toggle(k)}/>{label}{!locked&&protectedIds.includes(k)&&<small>（已登记贡献）</small>}</label>
   {k in duties&&<input aria-label={label+'分工'} required maxLength={100} placeholder="负责的任务或交付物" value={duties[k]} onChange={e=>setDuties({...duties,[k]:e.target.value})}/>}
 </div>)}
 <label>指定提交人<select value={lead} required onChange={e=>setLead(e.target.value)}>
 {Object.keys(duties).map(k=><option key={k} value={k}>{data.students?.[k]}</option>)}</select></label>
 {!locked&&<small>首次交付前可以增减成员。已登记贡献的学生须留在本组。</small>}
 {project&&(added.length>0||removed.length>0)&&<div className="hint" role="status"><div>
 {added.length>0&&<div>加入项目　{names(added)}</div>}
 {removed.length>0&&<div>移出项目　{names(removed)}（保存后失去本项目访问权限）</div>}
 <div>提交人　{names([lead])||'请选择'}</div></div></div>}
 {save.error&&<p role="alert">{save.error.message}</p>}
 <div className="actions"><button type="button" onClick={back}>取消</button><button className="primary" disabled={!lead||save.isPending}>
 {project?(added.length||removed.length?'确认调整成员':'保存分工'):'创建项目'} <Check size={16}/></button></div></form>
 <section className="card pad"><div className="eyebrow flex items-center gap-2"><BookOpen size={17}/>{template?'项目任务树':'下一步'}</div>
 {template?<><h2 className="mt-2">{template.title}</h2><p>{template.tasks.length} 个任务 · {template.tasks.filter(t=>t.milestone).length} 个建议里程碑</p>
 {template.tasks.filter(t=>t.milestone).map(t=><div className="row" key={t.code}><span>{t.name}</span><small>{t.code}</small></div>)}</>:
 <p className="mt-3">导师发布里程碑后，组员可以记录贡献，指定提交人负责统一交付。匿名评审只能看到送审摘要和评分量规。</p>}</section>
 </div></>
}

export function Projects({data,edit,publish,mentor,demo,focus}:{data:Workspace;edit:(p?:Project)=>void;publish:(p:Project)=>void;mentor:boolean;demo:boolean;focus:string}){
 const projects=[...data.projects].sort((a,b)=>Number(b.id===focus)-Number(a.id===focus))
 return <><div className="spread"><div><h1>项目与团队</h1><p>共 {projects.length} 个项目 · 查看当前分工和交付责任人</p></div>
 {mentor&&demo&&<button className="primary" onClick={()=>edit()}><Plus size={17}/>新建立项</button>}</div>
 {mentor&&demo&&<RosterImport students={data.students||{}}/>}
 {focus&&<p className="hint" role="status"><Check size={17}/>已保存团队信息，可以为该项目发布里程碑。</p>}
 <div className="project-grid">{projects.map(p=><section className="card pad" key={p.id}>
 <div className="spread"><span className="eyebrow">{p.source_code||p.code}</span><span className="badge gray">{data.tasks.filter(t=>t.project_id===p.id).length} 个里程碑</span></div>
 <h2 className="mt-3">{p.title}</h2><p className="flex gap-2 items-center"><Users size={16}/>{p.team}</p>
 <div className="my-3">
 <small>学生信息 · {p.members.length} 人{demo?' · 模拟数据':''}</small>
 {p.members.map(m=><div key={m.subject} className="border-t mt-2 pt-3 break-words">
   <div className="spread"><strong>{m.profile?.name || m.label}</strong>
     {m.lead&&<span className="badge">提交人</span>}</div>
   {m.profile && <small className="block">学号 {m.profile.sid} · {m.profile.cohort || '年级未填'} · {m.profile.klass || '班级未填'}</small>}
   {m.profile===null && <small className="block">暂未获取平台资料</small>}
   <div className="text-sm mt-1">分工　{m.duty}</div>
 </div>)}</div>
 {mentor?<div className="actions">{demo&&<button onClick={()=>edit(p)}>{p.team_limits?.submitted?'调整分工':'调整成员与分工'}</button>}<button className="primary" onClick={()=>publish(p)}>发布里程碑 <ArrowRight size={15}/></button></div>
 :<small>{p.can_submit?'你负责本组交付。':'你可以填写贡献并查阅本组的交付记录。'}</small>}
 </section>)}</div>
 {!projects.length&&<p className="hint">你还没有加入项目。</p>}</>
}

export function Publish({data,initial,back,after}:Nav&{data:Workspace;initial?:Project}){
 const [id,choose]=useState(initial?.id||data.projects[0].id)
 const [dims,change]=useState<Dimension[]>(data.rubric!)
 const [active,setActive]=useState<number|null>(null)
 const project=data.projects.find(p=>p.id===id)!
 const source=data.catalog?.find(p=>p.code===project.source_code)
 const unavailable=!!project.source_code&&!source?.tasks.length
 const [code,setCode]=useState('')
 const [title,setTitle]=useState('')
 const [due]=useState(()=>{const d=new Date();d.setDate(d.getDate()+7);d.setHours(18,0,0,0);return localInput(d)})
 const update=(i:number,k:0|1|2|3|4,v:string)=>{
    const row:Dimension=[...dims[i]]
    if(k===1)row[k]=Number(v);else row[k]=v
    change(dims.map((d,j)=>j===i?row:d))
 }
 const sum=dims.reduce((s,d)=>s+d[1],0)
 const invalid=dims.findIndex(d=>d[1]<1||d[1]>100||!Number.isInteger(d[1])||d.some(v=>!String(v).trim()))
 const repeated=new Set(dims.map(d=>d[0].trim().toLowerCase())).size!==5
 const save=useMutation({mutationFn:(form:FormData)=>post<{id:string}>('/milestones',{
    ...Object.fromEntries(form.entries()),dims,project_id:id,task_code:code,
    due:new Date(String(form.get('due'))).toISOString(),threshold:Math.round(Number(form.get('threshold'))*100)
 }),onSuccess:r=>after(r.id)})
 return <><button className="back" onClick={back}><ArrowLeft size={17}/>返回</button>
 <h1>发布里程碑</h1><p>发布时保存本轮量规，后续评分和补交都沿用这份规则。</p>
 <form className="columns planning mt-6" onSubmit={e=>{e.preventDefault();save.mutate(new FormData(e.currentTarget))}}>
 <section className="card pad"><h2>交付安排</h2>
 <label>所属项目<select value={id} onChange={e=>{choose(e.target.value);setCode('');setTitle('')}}>{data.projects.map(p=><option value={p.id} key={p.id}>{p.title} · {p.team}</option>)}</select></label>
 {unavailable&&<p role="alert">当前项目没有可用的关联任务，请核对平台任务树后刷新。</p>}
 {source&&!unavailable&&<label>关联任务<select required value={code} onChange={e=>{setCode(e.target.value);setTitle((source.tasks.find(t=>t.code===e.target.value)?.name||'').slice(0,80))}}>
 <option value="">选择任务树中的一项</option>{source.tasks.map(t=><option key={t.code} value={t.code}>{t.milestone?'★ ':''}{t.code} · {t.name}</option>)}</select><small>★ 为仓库中标记的里程碑</small></label>}
 <label>里程碑名称<input name="title" value={title} onChange={e=>setTitle(e.target.value)} placeholder="例如 第一轮原型验收" required maxLength={80}/></label>
 <label>测评时间点<select name="point"><option>T3</option><option>T4</option><option>T5</option></select></label>
 <label>交付截止时间<input required type="datetime-local" name="due" defaultValue={due}/></label>
 <label>交付要求<textarea name="instructions" required rows={4} maxLength={1500} placeholder="说明提交内容、验收条件与匿名问答要求。"/></label>
 <label>追加评审的分差阈值<input type="number" name="threshold" min={0} max={4} step="0.01" defaultValue="0.50" required/></label>
 <small>两份加权分的差值严格超过阈值时，追加第三位评审。</small></section>
 <section className="card pad"><div className="spread"><h2>五维量规</h2>
 <button type="button" className="subtle" onClick={()=>{change(data.rubric!);setActive(null)}}><RotateCcw size={15}/>恢复默认</button></div>
 <p>点击维度可改名称和 1、3、5 分的观察点。请勿填入身份信息。</p>
 <div className="weight-bar">{dims.map((d,i)=><span key={i} style={{width:d[1]+'%'}}/>)}</div>
 {dims.map((d,i)=><div className="dim" key={i}><div className="weight-row">
 <button type="button" aria-expanded={active===i} onClick={()=>setActive(active===i?null:i)}><i/>{d[0]||'未命名'} <ChevronDown size={15}/></button>
 <input type="number" min={1} max={100} step={1} aria-label={'维度 '+(i+1)+' 权重'} value={d[1]||''} onChange={e=>update(i,1,e.target.value)}/>%</div>
 {active===i&&<div className="anchors">{([0,2,3,4] as const).map((k,j)=><label key={k}>{['维度名称','1 分','3 分','5 分'][j]}<input maxLength={120} value={d[k]} onChange={e=>update(i,k,e.target.value)}/></label>)}</div>}</div>)}
 <div className="spread mt-4"><b>权重合计</b><span aria-live="polite" className={'badge '+(sum!==100?'red':'')}>{sum}% / 100%</span></div>
 {(invalid>=0||repeated||sum!==100)&&<p role="alert">{invalid>=0?'请补全第 '+(invalid+1)+' 维的名称、观察点和整数权重。':repeated?'维度名称不能重复。':'请将权重合计调整至 100%。'}</p>}
 {save.error&&<p role="alert">{save.error.message}</p>}
 <div className="actions"><button type="button" onClick={back}>取消</button><button className="primary" disabled={unavailable||invalid>=0||repeated||sum!==100||save.isPending}>发布任务 <Send size={16}/></button></div>
 </section></form></>
}

export function Snapshot({v}:{v:Version}){
 return <details><summary>提交时的分工与贡献 · V{v.number}</summary>
 {v.members.map((m,i)=>{
   if(typeof m==='string')return <p key={i} className="my-2">{m}</p>
   const c=v.contributions.find(a=>a.subject===m.subject)
   return <div className="my-3" key={m.subject}><b>{m.label} {m.lead?'· 提交人':''}</b><p>分工　{m.duty}</p>
   {c?<><p>贡献　{c.work}</p><p>证据　{c.evidence}</p></>:<small>本版未登记个人贡献</small>}</div>
 })}</details>
}
