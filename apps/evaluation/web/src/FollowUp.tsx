import {useState} from 'react'
import {useMutation,useQuery} from '@tanstack/react-query'
import {CalendarDays,Check,MessageSquareText,NotebookPen} from 'lucide-react'
import {get,post,date,localInput,type Task,type Project,type Session,type Version,type Work} from './api'

export function Contribution({task}:{task:Task}){
 const path='/milestones/'+task.id+'/contributions/me'
 const q=useQuery({queryKey:['mine',task.id,task.revision],queryFn:()=>get<Work|null>(path)})
 const save=useMutation({mutationFn:(form:FormData)=>post(path,{...Object.fromEntries(form),number:task.revision+1}),
   onSuccess:()=>q.refetch()})
 return <section className="card pad">
 <div className="spread"><h2 className="flex items-center gap-2"><NotebookPen size={19}/>我的贡献</h2><span className="badge gray">供 V{task.revision+1} 使用</span></div>
 <p>先保存个人记录。团队交付后，分工和证据位置将随该版保留，仅团队与导师可见。</p>
 {q.error&&<p role="alert">{q.error.message}</p>}
 {q.isSuccess&&<form onChange={()=>save.reset()} onSubmit={e=>{e.preventDefault();save.mutate(new FormData(e.currentTarget))}}>
 <label>实际完成的工作<textarea rows={2} required name="work" maxLength={1500} defaultValue={q.data?.work} placeholder="说明具体做了什么、解决了什么问题。"/></label>
 <label>证据位置<input required name="evidence" maxLength={1500} defaultValue={q.data?.evidence} placeholder="例如 报告第 4 页，实验记录表第 2 行"/></label>
 {save.error&&<p role="alert">{save.error.message}</p>}
 <div className="spread"><small role="status">{save.isSuccess?'已保存到下一版':q.data?'已有贡献记录':'可在提交前修改'}</small><button disabled={save.isPending}>保存贡献</button></div>
 </form>}</section>
}

export function FollowUp({task,v,project,mentor,after}:{task:Task;v:Version;project:Project;mentor:boolean;after:()=>void}){
 const remaining=task.rubric.dims.map((d,i)=>({name:d[0],i})).filter(d=>!v.feedback.some(f=>f.dimension===d.i))
 const feedback=useMutation({mutationFn:(f:FormData)=>post('/versions/'+v.id+'/feedback',{
    dimension:Number(f.get('dimension')),advice:f.get('advice')}),onSuccess:after})
 const schedule=useMutation({mutationFn:(f:FormData)=>post('/versions/'+v.id+'/defenses',{
    starts:new Date(String(f.get('starts'))).toISOString(),ends:new Date(String(f.get('ends'))).toISOString(),
    room:f.get('room'),judge:f.get('judge')}),onSuccess:after})
 const meeting=v.defense
 const record=meeting?.record
 return <><section className="card pad">
 <h2 className="flex items-center gap-2"><MessageSquareText size={19}/>导师反馈 · V{v.number}</h2>
 {v.feedback.map(f=><div key={f.dimension} className="mt-4"><b>{task.rubric.dims[f.dimension][0]}</b><p className="proseText">{f.advice}</p><small>发布于 {date(f.at)}</small></div>)}
 {!v.feedback.length&&<p>本版已验收，导师暂未发布改进建议。</p>}
 {mentor&&remaining.length>0&&<form key={remaining.length} onSubmit={e=>{e.preventDefault();feedback.mutate(new FormData(e.currentTarget))}}>
 <label>反馈维度<select name="dimension">{remaining.map(d=><option key={d.i} value={d.i}>{d.name}</option>)}</select></label>
 <label>给团队的建议<textarea name="advice" required rows={3} maxLength={1500} placeholder="写明下一步操作，去掉评审身份和内部备注。"/></label>
 <small>每个维度可发布一次，提交后全组可见。</small>
 {feedback.error&&<p role="alert">{feedback.error.message}</p>}
 <div className="actions"><button disabled={feedback.isPending} className="primary">发布建议</button></div>
 </form>}</section>
 <section className="card pad"><h2 className="flex items-center gap-2"><CalendarDays size={19}/>答辩安排 · V{v.number}</h2>
 {meeting?<><div className="row"><b>{meeting.room}</b>{date(meeting.starts)} — {date(meeting.ends)}</div>
 {mentor&&<p>{meeting.judge==='judge'?'现场评委 · 周老师':meeting.judge} · {record?'已提交现场记录':'待现场评分'}</p>}
 {record&&<div className="mt-3"><b>现场分 {record.mark} / 5</b><p>追问　{record.question}</p><p>答复　{record.answer}</p></div>}</>
 :mentor?<form onSubmit={e=>{e.preventDefault();schedule.mutate(new FormData(e.currentTarget))}}>
 <div className="grid lg:grid-cols-2 gap-x-4"><label>开始时间<input required type="datetime-local" name="starts" defaultValue={localInput(new Date())}/></label>
 <label>结束时间<input required type="datetime-local" name="ends" defaultValue={localInput(new Date(Date.now()+1800000))}/></label></div>
 <label>地点<input name="room" required maxLength={96} placeholder="例如 研讨室 201"/></label>
 <label>现场评委<select name="judge" required>{project.judges?.map(k=><option key={k} value={k}>{k==='judge'?'周老师':k}</option>)}</select></label>
 <small>现场评分单独保存，不改变已完成的盲评成绩。</small>
 {schedule.error&&<p role="alert">{schedule.error.message}</p>}
 <div className="actions"><button className="primary" disabled={schedule.isPending||!project.judges?.length}>确认排期</button></div>
 </form>:<p>导师尚未安排答辩。</p>}</section></>
}

function JudgeForm({item,after}:{item:Session;after:()=>void}){
 const [mark,setMark]=useState(0)
 const save=useMutation({mutationFn:(f:FormData)=>post('/defenses/'+item.id+'/records',{...Object.fromEntries(f),mark}),onSuccess:after})
 return <section className="card pad">
 <div className="spread"><h2>{item.title} · V{item.number}</h2>{item.mark?<span className="badge"><Check size={14}/>已记录 {item.mark} 分</span>:<span className="badge gold">待记录</span>}</div>
 <p>{item.room}　{date(item.starts)} — {date(item.ends)}</p>
 {!item.mark&&<form onSubmit={e=>{e.preventDefault();save.mutate(new FormData(e.currentTarget))}}>
 <details><summary>查看验收摘要</summary><p className="proseText mt-2">{item.summary}</p></details>
 <h3 className="mt-5 mb-2">现场表现 · 1 至 5 分</h3>
 <div className="grid grid-cols-5 gap-2">{[1,2,3,4,5].map(n=><button type="button" key={n} className={n===mark?'primary':''} aria-pressed={n===mark} onClick={()=>setMark(n)}>{n}</button>)}</div>
 <label>现场追问<textarea name="question" required maxLength={1500} rows={2}/></label>
 <label>学生答复<textarea name="answer" required maxLength={1500} rows={3}/></label>
 <small>开始后可提交一次。现场分单列，仅供导师核对。</small>
 {save.error&&<p role="alert">{save.error.message}</p>}
 <button className="primary w-full mt-4" disabled={!mark||save.isPending}>确认现场记录</button>
 </form>}</section>
}

export function JudgeDesk(){
 const q=useQuery({queryKey:['sessions'],queryFn:()=>get<Session[]>('/defenses/mine')})
 const items=q.data||[]
 return <div className="max-w-2xl mx-auto"><div className="spread"><h1>现场答辩</h1><button onClick={()=>q.refetch()}>刷新场次</button></div>
 <p>只展示分配给你的场次。追问、答复和现场分独立留存。</p>
 {q.error&&<p role="alert">{q.error.message}</p>}
 <div className="stack mt-6">{items.map(s=><JudgeForm key={s.id} item={s} after={()=>q.refetch()}/>)}</div>
 {q.isSuccess&&!items.length&&<p className="hint">暂无待参加的场次。</p>}</div>
}
