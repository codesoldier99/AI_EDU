// @vitest-environment jsdom
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {get, identify, type Assignment, type Mark} from '../src/api'
import {ReviewDesk} from '../src/ReviewDesk'

const job: Assignment = {
  id: 'aa-12345',
  summary: '第一份匿名摘要',
  rubric: {
    threshold: 50,
    dims: [15, 20, 20, 25, 20].map((w, i) => ['维度'+(i+1), w, '初步', '合格', '充分'])
  }
}
const second = {...job, id: 'bb-23456', summary: '第二份匿名摘要'}
const ok = (data: unknown) => Response.json({data})
let client: QueryClient
const http = vi.fn<typeof fetch>()

beforeEach(() => {
  client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}})
  identify('test-reviewer')
  vi.stubGlobal('fetch', http)
})
afterEach(() => {
  cleanup()
  client.clear()
  identify('')
  http.mockReset()
  vi.unstubAllGlobals()
})

async function openDesk(jobs: Assignment[] = [job]) {
  http.mockResolvedValueOnce(ok(jobs))
  render(<QueryClientProvider client={client}><ReviewDesk/></QueryClientProvider>)
  await screen.findByText(job.summary)
}

function submit() {
  return screen.getByRole('button', {name: '确认提交评分'}) as HTMLButtonElement
}

function fill() {
  const rows = screen.getAllByRole('group').filter(row => row.tagName === 'FIELDSET')
  expect(rows).toHaveLength(5)
  return rows.map((row, i): Mark => {
    const reason = '材料依据 '+i
    fireEvent.click(within(row).getByRole('button', {name: String(i+1)}))
    fireEvent.change(within(row).getByRole('textbox'), {target: {value: reason}})
    return {mark: i+1, reason}
  })
}

it('按实际量规展示加权分，缺分或空白理由时禁止提交', async () => {
  await openDesk()
  expect(submit().disabled).toBe(true)
  fill()
  expect(screen.getByText(/加权得分\s*3\.15/)).toBeTruthy()
  expect(submit().disabled).toBe(false)
  fireEvent.change(screen.getByLabelText('维度3评分理由'), {target: {value: '  '}})
  expect(submit().disabled).toBe(true)
  expect(screen.getByText('4 / 5 已填')).toBeTruthy()
})

it('切换匿名作品不会沿用上一份的评分和理由', async () => {
  await openDesk([job, second])
  fill()
  fireEvent.click(screen.getByRole('button', {name: '作品 '+second.id}))
  expect(screen.getByText(second.summary)).toBeTruthy()
  expect(screen.getByText('0 / 5 已填')).toBeTruthy()
  expect(screen.queryByDisplayValue('材料依据 0')).toBeNull()
  expect(submit().disabled).toBe(true)
})

it('提交期间禁止再次点击，只发送一次五维数据，成功后刷新待评列表', async () => {
  await openDesk()
  const marks = fill()
  let finish!: (r: Response) => void
  http.mockImplementationOnce(() => new Promise(resolve => {finish = resolve}))
    .mockResolvedValueOnce(ok([]))
  fireEvent.click(submit())
  await waitFor(() => expect(submit().disabled).toBe(true))
  fireEvent.click(submit())
  expect(http).toHaveBeenCalledTimes(2)
  const [url, init] = http.mock.calls[1]
  expect(url).toBe('/api/evaluation/reviews/'+job.id+'/scores')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(String(init?.body))).toEqual(marks)
  finish(ok({saved: true}))
  await screen.findByText('暂无待评任务')
  expect(http).toHaveBeenCalledTimes(3)
})

it('服务器拒绝重复提交时提示冲突，不提示已保存', async () => {
  await openDesk()
  fill()
  http.mockResolvedValueOnce(Response.json({message:'本轮已关闭'}, {status:409}))
  fireEvent.click(submit())
  expect((await screen.findByRole('alert')).textContent).toBe('本轮已关闭')
  expect(screen.queryByText(/本次操作已保存/)).toBeNull()
})

it('请求禁用缓存，退出身份后不再携带旧令牌', async () => {
  http.mockImplementation(async () => ok([]))
  await get('/reviews/mine')
  identify('')
  await get('/reviews/mine')
  const [first, second] = http.mock.calls.map(([, init]) => init)
  expect(first?.cache).toBe('no-store')
  expect(new Headers(first?.headers).get('Authorization')).toBe('Bearer test-reviewer')
  expect(new Headers(second?.headers).has('Authorization')).toBe(false)
})
