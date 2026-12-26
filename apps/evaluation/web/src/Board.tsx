import {Growth} from './Growth'
import {Dashboard} from './Dashboard'
import {useState} from 'react'
import {Projects,TeamForm,Publish,Snapshot} from './Planning'
import {Allocate,Personal} from './Outcomes'
import {BlindEditor} from './Blind'
import {Contribution,FollowUp} from './FollowUp'
import {ArrowLeft,ArrowUpRight,CalendarClock,ChevronRight,Clock3,Download,FileCheck2,Files,Folder,Layers3,Plus,RefreshCw,Send,ShieldCheck,UploadCloud,Users} from 'lucide-react'
import {useMutation,useQuery} from '@tanstack/react-query'
import {get,post,date,stateLabel,download,type Project,type Task,type Workspace,type Version} from './api'

type Role='mentor'|'student'
type DetailProps={task:Task;project:Project;role:Role;back:()=>void;refresh:()=>Promise<unknown>}
const isLate=(t:Task)=>['open','returned'].includes(t.state)&&Date.parse(t.due)<Date.now()
function Status({task:t}:{task:Task}){
 const tone=isLate(t)||t.state==='returned'?'red':['pending','submitted'].includes(t.state)?'gold':t.state==='open'?'gray':''
 return <span className={'badge '+tone}>{isLate(t)?'已逾期 · ':''}{stateLabel[t.state]}</span>
}
function Submit({task,after}:{task:Task;after:()=>void}){
 const [names,setNames]=useState<string[]>([])
 const save=useMutation({mutationFn:(data:FormData)=>{
    if(!names.length)data.delete('files')
    data.set('revision',String(task.revision))
    return post('/milestones/'+task.id+'/versions',data)
 },onSuccess:after})
 return <form className="card pad" onSubmit={e=>{e.preventDefault();save.mutate(new FormData(e.currentTarget))}}>
  <div className="spread"><h2>{task.revision?'追加交付':'提交材料'}</h2><span className="badge">V{task.revision+1}</span></div>
  <label>匿名说明与问答<textarea name="summary" required maxLength={4000} rows={5} placeholder="概述方案、对比结果、失败情形和答辩问答。请去除姓名、班级、学号及研究分组。"/></label>
  {task.revision>0&&<label>本次修改说明<textarea rows={2} maxLength={1000} name="changes" required placeholder="注明相较上一版的变化。每版均须重新附上完整文件。"/></label>}
  <label className="upload"><UploadCloud size={25}/><b>{names.length?names.join('、'):'选择附件（可选）'}</b><small>PDF / PNG / JPEG / MP4 · 最多 3 份 · 每份不超过 20 MB</small>
    <input type="file" name="files" accept=".pdf,.png,.jpg,.jpeg,.mp4" multiple className="sr-only" onChange={e=>setNames(Array.from(e.target.files||[]).map(f=>f.name))}/>
  </label>
  <label>项目仓库链接（可选）<input type="url" name="repository_url" placeholder="https://" maxLength={1000}/></label>
  <small>导师可将 PDF 或图片逐页遮挡后送审。原件、视频和仓库链接仅本组及负责导师可见。</small>
  <label className="check"><input required name="checked" value="true" type="checkbox"/>我已检查摘要、文件、画面和链接中的身份信息</label>
  {save.error&&<p role="alert">{save.error.message}</p>}
  <div className="actions"><button className="primary" disabled={save.isPending}>{save.isPending?'提交中…':'确认提交 V'+(task.revision+1)}</button></div>
 </form>
}

function MentorAction({task,after,demo}:{task:Task;after:()=>void;demo:boolean}){
 const [choice,choose]=useState('')
 const [note,setNote]=useState('')
 const accepting=task.state==='pending'
 const save=useMutation({mutationFn:()=>post('/milestones/'+task.id+'/decision',{revision:task.revision,action:choice,note,confirmed:true}),onSuccess:after})
 return <section className="card pad"><h2>{accepting?'导师验收':'送审前确认'} · V{task.revision}</h2>
 <p>{accepting?'请核对当前版本和评审表，亲自确认本次决定。':'请核对匿名摘要和已加入的送审页。送审后将锁定内容并随机分配两位评审。'}</p>
 <div className="actions"><button className="danger" onClick={()=>choose('return')}>退回补交</button>
 <button className="primary" onClick={()=>choose(accepting?'accept':'dispatch')}>{accepting?'验收通过':'确认送审'}</button></div>
 {choice&&<form key={choice} onSubmit={e=>{e.preventDefault();save.mutate()}}>
 {choice!=='dispatch'&&<label>{choice==='return'?'退回原因（必填）':'验收备注（仅导师可见）'}<textarea value={note} required={choice==='return'} maxLength={1000} rows={3} onChange={e=>setNote(e.target.value)}/></label>}
 <label className="check"><input required type="checkbox"/>本人已核对 V{task.revision}，确认{choice==='return'?'退回':choice==='dispatch'?'匿名送审':'通过验收'}{demo?'（模拟操作）':''}</label>
 {save.error&&<p role="alert">{save.error.message}</p>}
 <div className="actions"><button type="button" onClick={()=>choose('')}>取消</button><button className="primary" disabled={save.isPending}>提交决定</button></div></form>}
 </section>
}

function Receipt({task,v,role}:{task:Task;v:Version;role:Role}){
 const file=useMutation({mutationFn:(i:number)=>download(v.id,i,role,'V'+v.number+'-'+(i+1)+'.'+v.files[i].kind)})
 const rr=v.reviews??[]
 return <div>
   <div className="row"><span>收件时间</span><span>{date(v.received_at)} · {v.late?'迟交':'按时'}</span></div>
   <Snapshot v={v}/>
   <h3 className="mt-4">匿名说明与问答</h3><p className="proseText mt-2">{v.summary}</p>
   {v.changes&&<div className="hint">修改说明　{v.changes}</div>}
   {v.repository_url&&<p className="proseText my-3">仓库　<a href={v.repository_url} target="_blank" rel="noreferrer">{v.repository_url}</a></p>}
   {v.files.map((f,i)=><div className="row" key={i}><span>附件 {i+1} · {f.kind.toUpperCase()} · {Math.ceil(f.size/1024)} KB</span>
    <button className="subtle" onClick={()=>file.mutate(i)}><Download size={16}/>下载</button></div>)}
   {file.error&&<p role="alert">{file.error.message}</p>}
   {rr.length>0&&<div className="mt-4"><div className="spread"><h3>已收 {rr.length} 份评审</h3>
     {(['pending','accepted','returned'].includes(task.state)||v.decision)&&<b>平均分　{(rr.reduce((s,x)=>s+x.weighted,0)/rr.length/100).toFixed(2)}</b>}</div>
     {rr.map((r,i)=><details key={i}><summary>匿名评审表 {i+1}　{(r.weighted/100).toFixed(2)} 分</summary>
       {r.entries.map((entry,k)=><div key={k} className="my-3"><b>{task.rubric.dims[k][0]} · {entry.mark} 分</b><p>{entry.reason}</p></div>)}</details>)}
    </div>}
   {v.decision&&<div className={'hint '+(v.decision.decision!=='accept'?'warn':'')}>{v.decision.decision==='privacy'?'匿名核查退回':v.decision.decision==='return'?'退回补交':'导师已确认通过'}　{v.decision.note}</div>}
 </div>
}

function Detail({task,project,role,back,refresh,demo}:DetailProps&{demo:boolean}){
 const q=useQuery({queryKey:['history',role,task.id,task.revision,task.state],queryFn:()=>get<Version[]>('/milestones/'+task.id+'/versions?role='+role)})
 const latest=q.data?.[0]
 const can=['open','submitted','returned'].includes(task.state)
 const reload=()=>{void refresh();void q.refetch()}
 return <><button className="back" onClick={back}><ArrowLeft size={17}/>全部里程碑</button>
 <div className="spread"><h1>{task.title}</h1><button className="subtle" onClick={reload}><RefreshCw size={16}/>刷新</button></div>
 <p>{project.title}　/　{project.team}　/　{task.point}</p>
 <div className="columns mt-5"><div className="stack">
 {q.error&&<p role="alert">{q.error.message}</p>}
 {latest&&<section className="card pad"><div className="spread"><h2>交付回执 · V{latest.number}</h2><Status task={task}/></div>
 <Receipt task={task} v={latest} role={role}/></section>}
 {latest&&latest.number===task.revision&&task.state==='submitted'&&role==='mentor'&&latest.files.length>0&&<BlindEditor key={latest.id} v={latest}/>}
 {latest&&latest.number===task.revision&&task.state==='accepted'&&(role==='mentor'?<Allocate key={latest.id} v={latest}/>:<Personal id={latest.id}/>)}
 {latest&&latest.number===task.revision&&task.state==='accepted'&&<FollowUp v={latest} task={task} project={project} mentor={role==='mentor'} after={reload}/>}
 {role==='student'&&can&&<Contribution key={'work'+task.revision} task={task}/>}
 {role==='student'&&can&&(project.can_submit?<Submit key={task.revision} task={task} after={reload}/>:<div className="hint">由本组提交人统一交付。你可以在这里查看收件回执。</div>)}
 {role==='mentor'&&task.state==='open'&&<section className="card empty"><Files size={32}/><h2>等待学生提交</h2><p>完成交付后，可在这里查看回执并送审。</p></section>}
 {role==='mentor'&&['pending','submitted'].includes(task.state)&&latest?.number===task.revision&&<MentorAction key={task.state} task={task} after={reload} demo={demo}/>}
 {q.data&&q.data.length>1&&<section className="card pad"><h2>历史版本</h2>{q.data.slice(1).map(v=><details key={v.id}><summary>V{v.number}　{date(v.received_at)}</summary><Receipt v={v} role={role} task={task}/></details>)}</section>}
 </div>
 <div className="stack"><section className="card pad"><div className="spread"><h2>交付要求</h2><Status task={task}/></div><div className="row"><CalendarClock size={17}/>截止 {date(task.due)}</div>{task.source_task&&<small>任务树　{task.source_task}</small>}<p className="proseText mt-3">{task.instructions}</p>
 <div className="hint"><Users size={17}/><div>{project.members.map(m=><div key={m.subject}>{m.label}{m.lead?'（提交人）':''} · {m.duty}</div>)}</div></div></section>
 <section className="card pad"><h2>量规与评审</h2><small>已锁定 · 量规 {task.id.slice(0,8).toUpperCase()}</small>{task.rubric.dims.map(([d,w,a,b,c])=><details key={d}><summary>{d}　{w}%</summary><small>1 分 · {a}</small><small>3 分 · {b}</small><small>5 分 · {c}</small></details>)}<small>分差超过 {(task.rubric.threshold/100).toFixed(2)} 分时追加第三评审。按有效评审表等权平均。</small></section>
 </div></div></>
}

const groups=['全部','待提交','待送审','评审中','待验收','已验收']
function category(t:Task){
 if(t.state==='returned')return '待提交'
 if(t.state==='extra')return '评审中'
 return stateLabel[t.state]
}

export function Board({role,demo}:{role:'student'|'mentor';demo:boolean}){
 const [filter,choose]=useState('全部')
 const [screen,open]=useState('')
 const [tip,setTip]=useState(false)
 const [picked,pick]=useState<Project>()
 const [focus,saved]=useState('')
 const [growthProject,setGrowthProject]=useState('')
 const [stats,showStats]=useState(false)
 const [teamPage,setTeamPage]=useState(false)
 const q=useQuery({queryKey:['workspace',role],queryFn:()=>get<Workspace>('/workspace?role='+role)})
 const data=q.data
 if(!data)return <div className="hint">{q.error?.message||'正在读取项目…'}</div>
 const {tasks,projects}=data
 const project=(t:Task)=>projects.find(p=>p.id===t.project_id)!
 const selected=tasks.find(t=>t.id===screen)
 const back=()=>{open('');pick(undefined)}
 const visible=tasks.filter(t=>filter==='全部'||category(t)===filter)
 const mentor=role==='mentor'
 if(screen==='team'&&mentor&&demo)return <TeamForm data={data} project={picked} back={back} after={async id=>{await q.refetch();saved(id);setTeamPage(true);back()}}/>
 if(screen==='new'&&mentor)return <Publish data={data} initial={picked} back={back} after={async id=>{await q.refetch();choose('全部');setTeamPage(false);open(id)}}/>
 if(selected)return <Detail role={role} task={selected} project={project(selected)} back={back} refresh={q.refetch} demo={demo}/>
 const nav=<div className="section-switch">
 <button aria-pressed={!teamPage&&!stats} onClick={()=>{showStats(false);setTeamPage(false);saved('')}}><Layers3 size={16}/>里程碑</button>
 <button aria-pressed={teamPage&&!stats} onClick={()=>{showStats(false);setTeamPage(true);saved('')}}><Users size={16}/>项目与团队</button>
 <button aria-pressed={stats} onClick={()=>showStats(true)}>{mentor?'成绩看板':'成长档案'}</button></div>
 if(stats&&!mentor)return <>{nav}<Growth demo={demo} projects={projects} project={growthProject} pick={setGrowthProject} inspect={open}/></>
 if(stats&&mentor)return <>{nav}<Dashboard demo={demo} projects={projects} inspect={id=>{showStats(false);setTeamPage(false);open(id)}}/></>
 if(teamPage)return <>{nav}<Projects data={data} mentor={mentor} demo={demo} focus={focus} edit={p=>{pick(p);open('team')}} publish={p=>{pick(p);open('new')}}/></>
 const metrics=[
  {name:'全部里程碑',n:tasks.length,icon:Layers3,tone:''},
  {name:mentor?'待送审':'待提交',n:tasks.filter(t=>category(t)===(mentor?'待送审':'待提交')).length,icon:Clock3,tone:'gold'},
  {name:'评审中',n:tasks.filter(t=>category(t)==='评审中').length,icon:ShieldCheck,tone:'blue'},
  {name:'已验收',n:tasks.filter(t=>t.state==='accepted').length,icon:FileCheck2,tone:''}
 ]
 return <>{nav}<div className="spread"><div><h1>{mentor?'里程碑管理':'我的交付'}</h1>
 <p>{mentor?'安排团队任务，跟进每一版材料的评审与验收。':'查看交付要求、提交版本和导师意见。'}</p></div>
 {mentor&&<div className="flex gap-2 flex-wrap">{demo&&<button onClick={()=>{pick(undefined);open('team')}}><Users size={16}/>新建立项</button>}<button className="primary" onClick={()=>open('new')} disabled={!projects.length}><Plus size={18}/>发布里程碑</button></div>}</div>
 {demo&&<div className="demo"><span>虚构项目 · 操作可保存</span><button onClick={()=>setTip(!tip)}>{tip?'收起':'如何演示完整流程'} <ChevronRight size={16}/></button>
 {tip&&<p className="w-full">先用学生 A 在初始项目提交材料，再切换导师确认匿名摘要并送审。切换评审 A、B、C，处理分配到的匿名任务，再由导师验收、发布建议并排期。切换现场评委记录追问。管理员可查看操作记录。</p>}</div>}
 <div className="card stats">{metrics.map(m=><div key={m.name}><span className={'tile '+m.tone}><m.icon size={22}/></span><div><p>{m.name}</p><b>{m.n}</b></div></div>)}</div>
 <div className="spread my-5"><div className="tabs">{groups.map(name=><button key={name} className={filter===name?'on':''} onClick={()=>choose(name)}>{name}</button>)}</div>
 <button className="subtle" onClick={()=>q.refetch()}><RefreshCw size={15}/>刷新</button></div>
 {q.error&&<p role="alert">{q.error.message}</p>}
 <section className="card list"><div className="head"><span>里程碑 / 项目</span><span>团队</span><span>截止时间</span><span>当前状态</span><span>详情</span></div>
 {visible.map(t=><button key={t.id} className="entryrow" onClick={()=>open(t.id)}>
  <span className="flex items-center gap-3"><span className="folder"><Folder size={20}/></span><span><b>{t.title}</b><small>{project(t).title} · {t.point}</small></span></span>
  <span>{project(t).team}</span><span>{date(t.due)}<small>{t.revision?'已交 V'+t.revision:'尚未交付'}</small></span><span><Status task={t}/></span><ArrowUpRight size={18}/>
 </button>)}
 {!visible.length&&<div className="empty"><Folder size={32}/><p>当前筛选下暂无里程碑。</p></div>}</section></>
}
