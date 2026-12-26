import {useState,useEffect,useRef,type PointerEvent} from 'react'
import {useMutation,useQuery} from '@tanstack/react-query'
import {ChevronLeft,ChevronRight,Flag,ScanEye,Undo2} from 'lucide-react'
import {get,post,request,type Version,type Assignment} from './api'

type Page={position:number;page:number;id:string}
type Point=[number,number]
type Box=[number,number,number,number]
function box(a:Point,b:Point):Box{
 return [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])]
}

function usePage(path:string){
 const [image,set]=useState<{url:string;count:number;path:string}>()
 const [error,fail]=useState('')
 useEffect(()=>{
   const abort=new AbortController()
   let url=''
   fail('')
   request(path,{signal:abort.signal}).then(async r=>{
     const blob=await r.blob()
     if(abort.signal.aborted)return
     url=URL.createObjectURL(blob)
     set({url,count:Number(r.headers.get('X-Page-Count')||1),path})
   }).catch(e=>{if(!abort.signal.aborted)fail(e.message)})
   return ()=>{abort.abort();if(url)URL.revokeObjectURL(url)}
 },[path])
 return {image:image?.path===path?image:null,error}
}

function Pager({page,count,select}:{page:number;count:number;select:(n:number)=>void}){
 return <div className="flex gap-3 items-center">
 <button type="button" aria-label="上一页" disabled={page<=1} onClick={()=>select(page-1)}><ChevronLeft size={15}/></button>
 <span className="text-sm">{page} / {count}</span>
 <button type="button" aria-label="下一页" disabled={page>=count} onClick={()=>select(page+1)}><ChevronRight size={15}/></button></div>
}

export function BlindReader({path,count}:{path:string;count:number}){
 const [page,select]=useState(1)
 const {image,error}=usePage(path+'/'+page)
 return <div className="mt-5"><div className="spread"><h3>匿名送审页</h3><Pager page={page} count={count} select={select}/></div>
 {error?<p role="alert">{error}</p>:image?<a className="block mt-3" href={image.url} target="_blank" rel="noreferrer"><img alt={'送审副本第 '+page+' 页'} className="w-full border rounded-lg" src={image.url}/><small>点击查看大图</small></a>:<p>正在载入…</p>}
 </div>
}

function MaskEditor({path,position,page,select,done}:{path:string;position:number;page:number;select:(n:number)=>void;done:()=>void}){
 const {image,error}=usePage(path+'/preview/'+position+'/'+page)
 const [size,measure]=useState<Point>([0,0])
 const [masks,change]=useState<Box[]>([])
 const start=useRef<Point|null>(null)
 const [temp,show]=useState<Box|null>(null)
 const [verified,set]=useState(false)
 const save=useMutation({mutationFn:()=>post(path+'/pages',{position,page,masks,confirmed:verified}),onSuccess:done})
 const coords=(e:PointerEvent<HTMLDivElement>):Point=>{
    const r=e.currentTarget.getBoundingClientRect()
    return [Math.max(0,Math.min(size[0],Math.round((e.clientX-r.left)/r.width*size[0]))),
            Math.max(0,Math.min(size[1],Math.round((e.clientY-r.top)/r.height*size[1])))]
 }
 const reset=()=>{start.current=null;show(null)}
 if(error)return <p role="alert">{error}</p>
 if(!image)return <p className="hint">正在渲染单页…</p>
 return <div>
 <div className="spread my-3"><b>附件 {position+1} · 原页预览</b><Pager page={page} count={image.count} select={select}/></div>
 <small>拖动框选姓名、学号和其他身份线索。切换原页会清除尚未加入的标记。</small>
 <div className="mask-surface" onPointerDown={e=>{
    if(!size[0]||!e.isPrimary||masks.length>=80)return
    e.currentTarget.setPointerCapture(e.pointerId);start.current=coords(e);set(false)
 }} onPointerMove={e=>{if(start.current&&e.isPrimary)show(box(start.current,coords(e)))}}
 onPointerCancel={reset} onPointerUp={e=>{
   if(!start.current||!e.isPrimary)return
   const b=box(start.current,coords(e))
   if(b[0]<b[2]&&b[1]<b[3])change([...masks,b])
   reset()
 }}>
 <img src={image.url} alt="待遮挡的原页" draggable={false} className="block w-full" onLoad={e=>measure([e.currentTarget.naturalWidth,e.currentTarget.naturalHeight])}/>
 {!!size[0]&&[...masks,...(temp?[temp]:[])].map(([x,y,a,b],i)=><i key={i} style={{left:x*100/size[0]+'%',top:y*100/size[1]+'%',width:(a-x)*100/size[0]+'%',height:(b-y)*100/size[1]+'%'}}/>)}
 </div>
 <div className="spread"><span className="badge gray">已遮挡 {masks.length} 处</span>
 <button type="button" className="subtle" disabled={!masks.length} onClick={()=>{change(masks.slice(0,-1));set(false)}}><Undo2 size={15}/>撤销上一步</button></div>
 <label className="check"><input type="checkbox" checked={verified} onChange={e=>set(e.target.checked)}/>我已核对本页可见内容，确认可匿名送审</label>
 {save.error&&<p role="alert">{save.error.message}</p>}
 <button type="button" className="primary" disabled={!verified||!size[0]||save.isPending} onClick={()=>save.mutate()}>加入送审页</button></div>
}

export function BlindEditor({v}:{v:Version}){
 const path='/versions/'+v.id
 const [pos,pick]=useState(-1)
 const [page,select]=useState(1)
 const q=useQuery({queryKey:['copies',v.id],queryFn:()=>get<Page[]>(path+'/pages')})
 const pages=q.data||[]
 const remove=useMutation({mutationFn:(id:string)=>post(path+'/pages/'+id+'/withdraw',{}),onSuccess:()=>q.refetch()})
 return <section className="card pad">
 <div className="spread"><h2 className="flex items-center gap-2"><ScanEye size={18}/>附件匿名处理</h2><span className="badge">{pages.length} / 8 页</span></div>
 <p>仅选中的页面会随摘要送审。系统将页面转为图片并移除原始元数据。可见身份线索须手动遮挡，视频不参与送审。</p>
 <div className="flex flex-wrap gap-2 my-4">{v.files.map((f,i)=>f.kind==='mp4'?null:<button key={i} type="button" aria-pressed={pos===i} className={pos===i?'primary':''}
 onClick={()=>{pick(pos===i?-1:i);select(1)}}>附件 {i+1} · {f.kind.toUpperCase()}</button>)}</div>
 {pos>=0&&<MaskEditor key={pos+'-'+page} path={path} position={pos} page={page} select={select} done={()=>{pick(-1);q.refetch()}}/>}
 {q.error&&<p role="alert">{q.error.message}</p>}
 {remove.error&&<p role="alert">{remove.error.message}</p>}
 {pages.map((p,i)=><div className="row" key={p.id}><span>送审页 {i+1}　附件 {p.position+1} 第 {p.page} 页</span>
 <button type="button" onClick={()=>remove.mutate(p.id)} disabled={remove.isPending}>撤销副本</button></div>)}
 {pages.length>0?<BlindReader key={pages.map(p=>p.id).join()} path={path+'/pages'} count={pages.length}/>:<small>尚未加入页面，直接确认送审将只发送匿名摘要。</small>}
 </section>
}

export function Report({job,reported}:{job:Assignment;reported:()=>void}){
 const save=useMutation({mutationFn:(kind:string)=>post('/reviews/'+job.id+'/reports',{kind,confirmed:true}),onSuccess:reported})
 return <details><summary>报告身份线索</summary><form onSubmit={e=>{e.preventDefault();save.mutate(String(new FormData(e.currentTarget).get('kind')))}}><label>发现位置<select name="kind"><option value="summary">匿名摘要</option>
 {!!job.pages&&<option value="page">送审页</option>}</select></label>
 <label className="check"><input required type="checkbox"/>确认停止本轮，退回团队更正。旧分不计入新版。</label>
 {save.error&&<p role="alert">{save.error.message}</p>}
 <button disabled={save.isPending} className="danger"><Flag size={16}/>报告并停止本轮</button></form></details>
}
