import {BlindReader,Report} from './Blind'
import {useState} from 'react'
import {useMutation,useQuery} from '@tanstack/react-query'
import {CheckCircle2, ClipboardList, ShieldCheck} from 'lucide-react'
import {get,post,type Assignment,type Mark} from './api'

function Rating({job,done}:{job:Assignment;done:()=>void}){
 const [marks,setMarks]=useState<Mark[]>(()=>job.rubric.dims.map(()=>({mark:0,reason:''})))
 const save=useMutation({mutationFn:()=>post('/reviews/'+job.id+'/scores',marks),onSuccess:done})
 const update=(i:number,patch:Partial<Mark>)=>setMarks(prev=>prev.map((m,n)=>n===i?{...m,...patch}:m))
 const count=marks.filter(m=>m.mark&&m.reason.trim()).length
 const total=marks.reduce((s,m,i)=>s+m.mark*job.rubric.dims[i][1],0)
 return <div className="columns mt-5">
  <section className="card pad h-fit lg:sticky lg:top-4">
    <div className="eyebrow">匿名作品　{job.id.slice(0,8).toUpperCase()}</div>
    <h2 className="my-3">交付摘要与问答</h2>
    <div className="proseText">{job.summary}</div>
    {!!job.pages&&<BlindReader path={'/reviews/'+job.id+'/pages'} count={job.pages}/>}
    <div className="hint"><ShieldCheck size={19}/>请勿在评分理由中填写身份信息。若发现身份线索，请先报告并停止评分。</div>
    <Report job={job} reported={done}/>
  </section>
  <form className="card pad" onSubmit={e=>{e.preventDefault();if(count===marks.length)save.mutate()}}>
   <div className="spread"><h2>五维评价</h2><span className="badge">{count} / {marks.length} 已填</span></div>
   {job.rubric.dims.map(([title,weight,low,mid,high],i)=><fieldset key={title}>
    <div className="spread"><b>{i+1}. {title}</b><strong>{weight}%</strong></div>
    <p className="my-2 text-sm">1 分 · {low}　3 分 · {mid}　5 分 · {high}</p>
    <div className="grid grid-cols-5 gap-2">{[1,2,3,4,5].map(n=><button type="button" aria-pressed={marks[i].mark===n} key={n} className={marks[i].mark===n?'primary':''} onClick={()=>update(i,{mark:n})}>{n}</button>)}</div>
    <textarea aria-label={title+'评分理由'} placeholder="请依据具体材料说明理由" rows={2} required maxLength={1500} value={marks[i].reason} onChange={e=>update(i,{reason:e.target.value})}/>
   </fieldset>)}
   <div className="spread"><b>加权得分　{marks.every(m=>m.mark)?(total/100).toFixed(2):'—'}</b><button disabled={count!==marks.length||save.isPending} className="primary">确认提交评分</button></div>
   {save.error&&<p role="alert">{save.error.message}</p>}
  </form></div>
}

export function ReviewDesk(){
 const q=useQuery({queryKey:['reviews'],queryFn:()=>get<Assignment[]>('/reviews/mine')})
 const [id,select]=useState('')
 const [saved,setSaved]=useState(false)
 const tasks=q.data||[]
 const current=tasks.find(t=>t.id===id)||tasks[0]
 return <><div className="spread"><div><h1>我的评审</h1><p>独立阅读材料，每个维度都需填写评分理由。</p></div>
 <button onClick={()=>q.refetch()}>刷新任务</button></div>
 {saved&&<div className="hint"><CheckCircle2 size={18}/>本次操作已保存。可切换身份或继续其他任务。</div>}
 {q.error&&<p role="alert">{q.error.message}</p>}
 {tasks.length>1&&<div className="flex flex-wrap gap-2 mt-4">{tasks.map(t=><button key={t.id} className={current.id===t.id?'primary':''} onClick={()=>select(t.id)}>作品 {t.id.slice(0,8)}</button>)}</div>}
 {current?<Rating key={current.id} job={current} done={()=>{setSaved(true);q.refetch()}}/>:
 <div className="card empty"><ClipboardList size={36}/><h2>{q.isLoading?'正在加载…':'暂无待评任务'}</h2><p>这里只显示分配给你的未完成评审。</p></div>}</>
}
