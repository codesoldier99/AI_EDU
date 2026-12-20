// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {Queue} from '../src/Outcomes'

afterEach(()=>{cleanup();vi.unstubAllGlobals()})

async function openQueue(demo:boolean){
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}})
 const http=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({data:[
   {id:'demo-job',point:'T3',code:'LOCAL-P01',project_code:'P01',status:'pending',attempts:0,last_attempt:null}
 ]}))
 vi.stubGlobal('fetch',http)
 render(<QueryClientProvider client={client}><Queue demo={demo}/></QueryClientProvider>)
 await screen.findByText('待处理 1')
 return http
}

it('正式工作台只请求预检汇总，不写入成绩',async()=>{
 const http=await openQueue(false)
 expect(screen.queryByText('回传至演示库')).toBeNull()
 http.mockResolvedValueOnce(Response.json({data:{
   batch:1,eligible:0,replay:0,conflict:1,not_member:0,unmapped:0
 }}))
 fireEvent.click(screen.getByText('回传预检'))
 await screen.findByText(/回执冲突 1 条/)
 expect(http.mock.calls[1][0]).toBe('/api/evaluation/signals/preflight')
 expect(http.mock.calls.every(([,init])=>(init?.method||'GET')==='GET')).toBe(true)
})

it('演示工作台不提供主平台预检',async()=>{
 const http=await openQueue(true)
 expect(screen.getByText('回传至演示库')).toBeTruthy()
 expect(screen.queryByText('回传预检')).toBeNull()
 expect(http).toHaveBeenCalledTimes(1)
})
