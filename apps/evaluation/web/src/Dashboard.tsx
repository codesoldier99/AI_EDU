import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {get,stateLabel,type Project} from './api'

type Score=number|string|null
type Dimension={name:string;value:number|string}
type Row={id:string;project:string;team:string;title:string;point:string;state:string;number:number;
 score:Score;dimensions:Dimension[];members:{label:string;duty:string;recorded:boolean;value:Score}[]}
const fmt=(n:Score)=>n===null?'—':Number(n).toFixed(2)
const sample:Row[]=['青禾组','星河组','远帆组'].map((team,i)=>{
 const marks=[[4,4.5,5,4,4.5],[3.5,4,3,4,3],[2.5,3,3.5,3,4]][i]
 return {team,id:String(i),project:String(i),title:'原型验证',point:'T3',state:'accepted',number:1,
   score:marks.reduce((s,x,j)=>s+x*[15,20,20,25,20][j]/100,0),
   dimensions:['需求拆解','方案论证','工程实现','结果可信度','表达答辩'].map((name,j)=>({name,value:marks[j]})),
   members:['设计','开发','测试'].map((duty,j)=>({label:'样例学生 '+(i*3+j+1),duty,
     recorded:i+j!==4,value:[[4.5,5,4],[3.5,4,3],[2.5,3,null]][i][j]}))}
})

function Radar({dims}:{dims:Dimension[]}){
 const xy=(i:number,r:number)=>{
   const a=i*Math.PI*2/5
   return [120+r*Math.sin(a),120-r*Math.cos(a)]
 }
 const ring=(r:number)=>dims.map((_,i)=>xy(i,r).join(',')).join(' ')
 return <div className="radar">
   <svg viewBox="0 0 240 240" aria-label="五维评分雷达图" role="img">
     {[1,2,3,4,5].map(r=><polygon key={r} points={ring(r*18)} fill="none" stroke="#ccdadf"/>)}
     {dims.map((d,i)=>{const [x,y]=xy(i,90),[tx,ty]=xy(i,110)
       return <g key={i}><line x1="120" y1="120" x2={x} y2={y} stroke="#ccdadf"/>
         <text x={tx} y={ty+5} textAnchor="middle" fill="#315b60" fontSize="14">{i+1}</text></g>})}
     <polygon points={dims.map((d,i)=>xy(i,18*Number(d.value)).join(',')).join(' ')}
       fill="#12847338" stroke="#087a69" strokeWidth="2"/>
   </svg>
   <div>{dims.map((d,i)=><div className="row" key={i}><span>{i+1}. {d.name}</span><strong>{fmt(d.value)}</strong></div>)}</div>
 </div>
}

export function Dashboard({demo,projects,inspect}:{demo:boolean;projects:Project[];inspect:(id:string)=>void}){
 const [example,toggle]=useState(false)
 const [project,pick]=useState('')
 const [point,stage]=useState('')
 const [focus,select]=useState('')
 const q=useQuery({queryKey:['dashboard'],queryFn:()=>get<Row[]>('/dashboard'),refetchOnMount:'always'})
 const all=example?sample:q.data||[]
 const rows=all.filter(r=>(!project||project===r.project)&&(!point||point===r.point))
 const selected=rows.find(r=>r.id===focus)||rows.find(r=>r.score!==null)||rows[0]
 const values=rows.flatMap(r=>r.members.flatMap(m=>m.value===null?[]:[Number(m.value)]))
 const bins=[1,2,3,4].map(min=>values.filter(v=>v>=min&&(min===4?v<=5:v<min+1)).length)
 const options=example?sample.map(r=>({id:r.id,title:r.team})):projects
 return <>
 <div className="spread"><h1>成绩看板</h1><div className="flex gap-2 flex-wrap">
 {demo&&<button onClick={()=>{toggle(!example);pick('');stage('');select('')}}>{example?'返回工作台数据':'预览示例数据'}</button>}
 {!example&&<button disabled={q.isFetching} onClick={()=>q.refetch()}>刷新数据</button>}</div></div>
 {example?<p className="hint" role="status">示例数据 · 以下为虚构成绩，仅供演示，不写入项目。</p>:
 <p>仅统计本人负责的里程碑。团队分取已验收版本的评审加权分均值，个人分以导师确认为准。</p>}
 {!example&&q.error&&<p role="alert">{q.error.message}</p>}
 <div className="flex flex-wrap gap-3 my-4">
 <select aria-label="筛选项目" style={{width:'auto',maxWidth:'100%'}} value={project} onChange={e=>pick(e.target.value)}>
   <option value="">全部项目</option>{options.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select>
 <select aria-label="筛选测点" style={{width:'auto'}} value={point} onChange={e=>stage(e.target.value)}>
   <option value="">全部测点</option>{['T3','T4','T5'].map(t=><option key={t}>{t}</option>)}</select></div>
 <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
 {Object.entries({'里程碑':rows.length,'已验收':rows.filter(r=>r.state==='accepted').length,
   '已确认人次':values.length,'个人均分 / 5':values.length?fmt(values.reduce((a,b)=>a+b,0)/values.length):'—'})
   .map(([label,value])=><section key={label} className="card p-4"><small>{label}</small><h2>{value}</h2></section>)}</div>
 {!rows.length?<p className="hint">{q.isFetching?'正在读取成绩…':'当前筛选范围没有里程碑。'}</p>:<>
 <div className="project-grid">
 <section className="card pad"><h2>团队成绩对比</h2><p>按里程碑列出，选择一项查看下方明细。</p>
 <div className="max-h-72 overflow-auto mt-3">{rows.map(r=><button key={r.id} className="score-item"
 aria-pressed={selected.id===r.id} onClick={()=>select(r.id)}>
 <span>{r.team} · {r.point} · {r.title}</span><strong>{r.score===null?stateLabel[r.state]:fmt(r.score)}</strong>
 {r.score!==null&&<span className="track"><i style={{width:Number(r.score)*20+'%'}}/></span>}</button>)}</div></section>
 <section className="card pad"><h2>个人成绩分布</h2><p>按确认人次统计，未确认分数不计入均值。</p>
 {values.length?bins.map((count,i)=><div className="score-bin" key={i}>
 <small>{['1 至 <2','2 至 <3','3 至 <4','4 至 5'][i]}</small>
 <span className="track"><i style={{width:count/values.length*100+'%'}}/></span><strong>{count}</strong></div>):
 <p className="hint">暂无个人成绩。验收后，在里程碑详情中逐人确认分数。</p>}</section></div>
 <div className="spread mt-6"><h2>{selected.team} · {selected.title} · {selected.point}</h2>
 {!example&&<button onClick={()=>inspect(selected.id)}>打开里程碑</button>}</div>
 <div className="project-grid">
 <section className="card pad"><h2>评价维度 · 5 分制</h2>
 {selected.dimensions.length?<Radar dims={selected.dimensions}/>:<p className="hint">完成验收后显示本版各维度的评审均分。</p>}</section>
 <section className="card pad"><h2>个人贡献 · V{selected.number}</h2>
 <p>已登记 {selected.members.filter(m=>m.recorded).length} / {selected.members.length} 人，登记状态不代表贡献大小。</p>
 {selected.members.map((m,i)=><div className="row" key={i}>
 <div className="break-words min-w-0"><strong>{m.label}</strong><small className="block">{m.duty} · {m.recorded?'已登记':'未登记'}</small></div>
 <strong className="shrink-0">{m.value===null?'未确认':fmt(m.value)+' 分'}</strong></div>)}</section></div>
 </>}
 </>
}
