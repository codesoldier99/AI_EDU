import {useState} from 'react'
import {useMutation,useQueryClient} from '@tanstack/react-query'
import {post,saveBlob,type StudentProfile} from './api'

const example='\uFEFF学号,姓名,年级,班级\r\nEV-D001,示例甲,2023级,软件工程一班\r\nEV-D002,示例乙,2023级,软件工程二班\r\n'

export function RosterImport({students}:{students:Record<string,string>}){
 const client=useQueryClient()
 const [filter,search]=useState('')
 const [preview,setPreview]=useState<{text:string;rows:StudentProfile[]}>()
 const [notice,setNotice]=useState('')
 const upload=useMutation({
   mutationFn:async(source:File|string)=>{
     const confirm=typeof source==='string'
     if(!confirm&&source.size>65536)throw new Error('文件不能超过 64 KB。')
     const text=confirm?source:new TextDecoder('utf-8',{fatal:true}).decode(await source.arrayBuffer())
     const rows=await post<StudentProfile[]>('/students/import',{text,confirm})
     return {text,rows,confirm}
   },
   onSuccess:async result=>{
     if(!result.confirm){setPreview(result);return}
     setPreview(undefined)
     await Promise.all(['workspace','mode'].map(name=>client.invalidateQueries({queryKey:[name]})))
     search('')
     setNotice('已新增 '+result.rows.length+' 人，可在「新建立项」中选择。')
   }
 })
 const matches=Object.entries(students).filter(([id,label])=>
   (id+' '+label).toLowerCase().includes(filter.trim().toLowerCase()))
 return <details className="card pad mt-5">
   <summary className="cursor-pointer font-semibold">学生名单与导入 · {Object.keys(students).length} 人</summary>
   <p className="mt-3">仅使用虚构资料。学号为 EV-D 加三位数字，每次最多 100 人。请保存为 UTF-8 CSV。</p>
   <div className="flex gap-3 items-center flex-wrap my-3">
     <button onClick={()=>saveBlob(new Blob([example],{type:'text/csv;charset=utf-8'}),'演示学生模板.csv')}>下载模板</button>
     <label>选择名单预览<input type="file" accept=".csv" disabled={upload.isPending} onChange={e=>{
       const file=e.target.files?.[0]
       if(file){setNotice('');setPreview(undefined);upload.mutate(file)}
       e.target.value=''
     }}/></label>
   </div>
   {upload.error&&<p role="alert">{upload.error instanceof TypeError?'请检查文件编码和网络连接。':upload.error.message}</p>}
   {notice&&<p className="hint" role="status">{notice}</p>}
   {preview?<><div className="overflow-auto max-h-64"><table>
     <thead><tr><th>学号</th><th>姓名</th><th>年级</th><th>班级</th></tr></thead>
     <tbody>{preview.rows.map(r=><tr key={r.sid}><td>{r.sid}</td><td>{r.name}</td><td>{r.cohort}</td><td>{r.klass}</td></tr>)}</tbody>
   </table></div><div className="actions">
     <button disabled={upload.isPending} onClick={()=>{setPreview(undefined);upload.reset()}}>取消</button>
     <button disabled={upload.isPending} className="primary" onClick={()=>upload.mutate(preview.text)}>确认导入 {preview.rows.length} 人</button>
   </div></>:<>
     <input type="search" aria-label="搜索学生" placeholder="按姓名或导入学号搜索" value={filter} onChange={e=>search(e.target.value)}/>
     <div className="flex flex-wrap gap-2 mt-3 overflow-auto max-h-48">
       {matches.map(([id,label])=><span key={id} className="badge gray">{label}</span>)}
       {!matches.length&&<small>没有匹配的学生</small>}
     </div>
   </>}
 </details>
}
