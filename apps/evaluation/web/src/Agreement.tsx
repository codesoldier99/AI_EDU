import {useQuery} from '@tanstack/react-query'
import {get} from './api'
type Result={point:string;task:string;rubric:string;works:number;complete:number;icc:number|null;reason:string;
 threshold:number;above:number;mean_gap:number|null;max_gap:number|null}

export function Agreement(){
 const q=useQuery({queryKey:['agreement'],queryFn:()=>get<Result[]>('/agreement')})
 return <section className="card pad mb-7">
 <div className="spread"><h2>初评一致性 · ICC(2,1)</h2><button onClick={()=>q.refetch()}>更新统计</button></div>
 <p>按测点、任务和量规汇总授权范围内的当前送审版本。只使用两份初评分，第三评审与答辩分单独保留。</p>
 {q.error&&<p role="alert">{q.error.message}</p>}
 {q.data?.map(r=><div key={r.point+r.task+r.rubric} className="border-t mt-4 pt-2"><div className="row">
 <div><b>{r.point} · {r.task}</b><small>量规指纹 {r.rubric} · {r.complete} / {r.works} 份作品已完成初评</small></div>
 {r.icc===null?<p>{r.reason}</p>:<strong>ICC　{r.icc.toFixed(4)}</strong>}</div>
 {r.complete>0&&<div className="grid gap-3 sm:grid-cols-3 my-3">
   <div><small>平均绝对分差</small><strong>{r.mean_gap?.toFixed(2)} 分</strong></div>
   <div><small>最大绝对分差</small><strong>{r.max_gap?.toFixed(2)} 分</strong></div>
   <div><small>分差超过 {r.threshold.toFixed(2)} 分</small>
     <strong>{r.above} / {r.complete} 件</strong>
     <span className="track"><i style={{width:100*r.above/r.complete+'%'}}/></span></div>
 </div>}</div>)}
 <small>分差统计仅含双评齐全的作品。按未舍入的分差判断，等于阈值时不追加评审。</small>
 {q.data?.length===0&&<p className="hint">暂无已送审作品。完成送审后可查看样本与缺失原因。</p>}
 <details><summary>查看计算条件</summary><p className="mt-2">同一对评审独立完成每件作品，按评审身份对齐后测算单次评分的绝对一致性。至少两件作品，分母为零时不输出。演示分组不代表正式校准批次，少量样本不可用于教学结论。</p></details>
 </section>
}
