import {useQuery} from '@tanstack/react-query'
import {ClipboardCheck} from 'lucide-react'
import {get} from './api'

const issueLabel = {
  no_mentor: '缺少导师授权',
  invalid_team: '团队名单为空或包含无效成员',
  student_grants_mismatch: '团队名单与学生授权不一致',
  invalid_representative: '指定提交人须同时在团队名单和学生授权中',
  not_enough_reviewers: '符合回避条件的初评人数不足两人',
  no_third_reviewer: '已有两名初评，需准备一名可追加的评审',
  no_source: '未设置主平台来源项目',
  source_missing: '只读快照中没有该来源项目',
  no_source_tasks: '来源项目没有可发布的任务',
  unmapped_students: '部分学生缺少学号映射',
  students_outside_source: '部分已映射学生未加入平台来源项目',
}

type ProjectCheck = {
  code: string
  source: string | null
  students: number
  mentors: number
  reviewers: number
  tasks: number | null
  unmapped: number | null
  outside: number | null
  issues: (keyof typeof issueLabel)[]
}

type Report = {
  snapshot_available: boolean | null
  mapping_available: boolean | null
  projects: ProjectCheck[]
}

export function PilotReadiness() {
  const query = useQuery({
    queryKey: ['pilot-preflight'],
    queryFn: () => get<Report>('/pilot/preflight'),
    enabled: false,
  })
  const report = query.isError ? undefined : query.data
  return <section className="card pad mb-6" aria-labelledby="pilot-readiness">
    <div className="spread">
      <h2 id="pilot-readiness" className="flex items-center gap-2"><ClipboardCheck size={18}/>试用前检查</h2>
      <button type="button" onClick={() => query.refetch()} disabled={query.isFetching}>
        {query.isFetching ? '核对中…' : '核对试用条件'}
      </button>
    </div>
    <p>核对获授权项目的来源任务、名单映射、团队提交人和评审人数。</p>
    {query.error && <p role="alert">{query.error.message}</p>}
    {report && <div aria-live="polite">
      {report.snapshot_available === false && <p className="hint warn">主平台只读快照不可用，请检查挂载和数据库。</p>}
      {report.mapping_available === false && <p className="hint warn">学号映射文件不可用，请检查配置及一对一映射。</p>}
      {report.projects.map(project => {
        const unchecked = project.source && (!report.snapshot_available || !report.mapping_available)
        return <div className="border-t border-slate-200 mt-4 pt-3" key={project.code}>
          <div className="spread">
            <h3>{project.code}{project.source && <small>来源项目 {project.source}</small>}</h3>
            <span className={'badge ' + (project.issues.length || unchecked ? 'gold' : '')}>
              {project.issues.length || unchecked ? '待处理' : '配置检查通过'}
            </span>
          </div>
          <p>学生 {project.students} 人 · 导师 {project.mentors} 人 · 合格评审 {project.reviewers} 人
            {project.tasks !== null && <> · 可选任务 {project.tasks} 项</>}
          </p>
          {project.issues.length > 0 && <ul className="list-disc pl-5 mt-2">
            {project.issues.map(issue => <li key={issue}>
              {issueLabel[issue]}
              {issue === 'unmapped_students' && <>（{project.unmapped} 人）</>}
              {issue === 'students_outside_source' && <>（{project.outside} 人）</>}
            </li>)}
          </ul>}
        </div>
      })}
    </div>}
  </section>
}
