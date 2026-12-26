import {FeedbackNote,type Feedback} from './Outcomes'
import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {ArrowUpRight,CheckCircle2} from 'lucide-react'
import {get,stateLabel,type Project} from './api'

type RecordRow={
 id:string;project_id:string;title:string;point:string;state:string;revision:number
 personal_feedback?:Feedback|null;value:string|number|null;confirmed_at:string|null
 feedback:{name:string;text:string}[]
 work:{number:number;work:string;evidence:string}[]
}
const points=['T3','T4','T5']
const examples:RecordRow[]=points.map((point,i)=>({
 id:point,project_id:'example',title:['需求与原型','系统集成','交付与复盘'][i],point,
 state:'accepted',revision:1,value:[3.25,3.75,4.5][i],confirmed_at:null,
 personal_feedback:{strength:['明确了冲突触发条件。','用并发测试复现了重复预约。','回归记录可追溯到具体问题。'][i],
   next_step:['增加两人抢同一时段的测试。','记录不同并发量的失败率。','将回归步骤整理为自动化用例。'][i]},
 work:[{number:1,work:['梳理预约冲突场景，制作交互原型。','实现重复预约校验并补充并发测试。','整理异常处理流程，录制回归演示。'][i],
   evidence:['原型第 3 页','集成测试报告第 2 节','演示录像 02:15'][i]}],
 feedback:[{name:['问题定义与需求拆解','工程实现质量','结果的可信度'][i],
   text:['补充两人同时预约的处理规则。','对照测试结果说明并发限制。','报告中保留失败用例和复现步骤。'][i]}]
}))

function Trend({rows}:{rows:RecordRow[]}){
 const stages=points.map(point=>{
   const tasks=rows.filter(r=>r.point===point)
   const score=tasks.find(r=>r.value!==null)
   return {point,value:score?Number(score.value):null,count:tasks.length}
 })
 const y=(v:number)=>147-v*24
 const x=(i:number)=>64+i*134
 return <section className="card pad mt-5">
   <div className="spread"><h2>个人成绩趋势</h2><span className="badge">已确认 {stages.filter(s=>s.value!==null).length} / 3</span></div>
   <p>仅显示本项目中导师已确认的个人分。缺失测点不补零，分数范围为 1 至 5 分。</p>
   <div className="growth-plot">
     <svg viewBox="0 0 390 186" role="img" aria-label="T3 至 T5 个人成绩折线图">
       {[1,2,3,4,5].map(v=><g key={v}><text x="6" y={y(v)+4}>{v}</text>
         <line x1="23" y1={y(v)} x2="373" y2={y(v)} stroke="#dbe7eb" strokeDasharray="4 4"/></g>)}
       {stages.map(({point,value,count},i)=>{
         const prev=stages[i-1]?.value
         return <g key={point} textAnchor="middle">
           <text x={x(i)} y="176">{point}</text>
           {value===null?<text x={x(i)} y="92">{count?'待确认':'未安排'}</text>:<>
             {prev!=null&&<line x1={x(i-1)} y1={y(prev)} x2={x(i)} y2={y(value)} stroke="#007567" strokeWidth="3"/>}
             <circle cx={x(i)} cy={y(value)} r="5" fill="#007567"/>
             <text x={x(i)} y={y(value)-11} fontWeight="bold">{value.toFixed(2)}</text></>}
         </g>
       })}
     </svg>
     <div>{stages.map(({point,value,count},i)=>{
       const previous=stages[i-1]?.value
       const delta=value!==null&&previous!=null?value-previous:null
       return <div className="row" key={point}><b>{point}</b>
         <span>{count?count+' 个里程碑':'未安排'}</span>
         <strong>{value===null?'—':value.toFixed(2)+' 分'}</strong>
         {delta!==null&&<small>较 {points[i-1]} {delta>0?'+':''}{delta.toFixed(2)}</small>}</div>
     })}</div>
   </div>
 </section>
}

type Props={demo:boolean;projects:Project[];project:string;pick:(id:string)=>void;inspect:(id:string)=>void}
export function Growth({demo,projects,project,pick,inspect}:Props){
 const [sample,toggle]=useState(false)
 const [stage,filter]=useState('')
 const q=useQuery({queryKey:['growth'],queryFn:()=>get<RecordRow[]>('/growth'),
   enabled:projects.length>0&&!sample,refetchOnMount:'always',retry:false})
 const current=projects.find(p=>p.id===project)||projects[0]
 const rows=sample?examples:(q.data||[]).filter(r=>r.project_id===current?.id)
 const visible=rows.filter(r=>!stage||r.point===stage)
 return <>
   <div className="spread"><h1>我的成长档案</h1>
   <div className="flex gap-2 flex-wrap">
     {demo&&<button onClick={()=>{toggle(!sample);filter('')}}>{sample?'返回我的档案':'预览示例档案'}</button>}
     {!sample&&current&&<button disabled={q.isFetching} onClick={()=>q.refetch()}>刷新档案</button>}
   </div></div>
   {sample?<p className="hint" role="status">示例数据 · 校园预约系统 · 以下成绩、贡献和反馈均为虚构，不写入个人档案。</p>:
     current?<label>选择项目<select value={current.id} onChange={e=>{pick(e.target.value);filter('')}}>
       {projects.map(p=><option key={p.id} value={p.id}>{p.title} · {p.team}</option>)}
     </select></label>:<p className="hint">加入项目后可查看个人成长档案。</p>}
   {!sample&&q.error?<p role="alert">{q.error.message}</p>:!sample&&q.isLoading?<p>正在读取档案…</p>:
    (current||sample)&&<>
     <Trend rows={rows}/>
     <div className="spread mt-6"><h2>我的贡献与导师反馈</h2>
       <select aria-label="筛选档案测点" style={{width:'auto'}} value={stage} onChange={e=>filter(e.target.value)}>
         <option value="">全部测点</option>{points.map(p=><option key={p}>{p}</option>)}
       </select></div>
     {!visible.length&&<p className="hint">当前范围没有安排里程碑。</p>}
     {visible.map(r=><section className="card pad mt-4" key={r.id}>
       <div className="spread"><h2>{r.point} · {r.title}</h2>
         <span className="badge">{stateLabel[r.state]}{r.value!==null&&' · '+Number(r.value).toFixed(2)+' 分'}</span></div>
       {r.confirmed_at&&<small>个人成绩确认于 {new Date(r.confirmed_at).toLocaleString('zh-CN')}</small>}
       <FeedbackNote note={r.personal_feedback}/>
       <div className="growth-detail">
         <div><h3>个人贡献 · {r.work.length} 条</h3>
           {r.work.map(w=><div className="mt-2" key={w.number}>
             <strong>V{w.number} · {w.number>r.revision?'尚未随版本提交':'已随版本提交'}</strong>
             <p className="whitespace-pre-wrap">{w.work}</p><small>证据　{w.evidence}</small></div>)}
           {!r.work.length&&<p>暂无个人贡献记录。</p>}</div>
         <div><h3>导师对项目的建议</h3>
           {r.feedback.map(f=><div key={f.name} className="mt-2">
             <strong className="flex items-center gap-2"><CheckCircle2 size={15}/>{f.name}</strong>
             <p className="whitespace-pre-wrap">{f.text}</p></div>)}
           {!r.feedback.length&&<p>暂无已发布的维度建议。</p>}</div>
       </div>
       {!sample&&<div className="actions"><button onClick={()=>inspect(r.id)}>查看里程碑<ArrowUpRight size={16}/></button></div>}
     </section>)}
   </>}
 </>
}
