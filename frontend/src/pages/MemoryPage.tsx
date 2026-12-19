import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, Check, History, Mail, MessageCircle, Search, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, request } from '../api/client'
import { usePageActive } from '../hooks/usePageActive'

const kinds = { person: '人物', project: '项目', task: '任务', preference: '偏好' }
const states = { pending: '待确认', confirmed: '已确认', completed: '已完成' }
type Kind = keyof typeof kinds
type State = keyof typeof states
type Source = { id: number; subject: string; sender_name: string; sender_email: string; quote: string }
type Fact = { id: number; kind: Kind; state: State; title: string; content: string; due: string | null; sources: Source[] }
type Overview = {
  items: Fact[]; total: number; counts: Partial<Record<State, number>>; vault: string
  available: number; processed: number; model: string; endpoint: string; automatic: boolean; paused: boolean; readable: boolean
  job: null | { status: string; stage: string; detail: string; progress: number
    result: null | { scanned: number; added: number; stopped?: boolean } }
}
type Answer = { text: string; title: string; source: Pick<Source, 'id' | 'subject'> }
const panel = 'rounded-xl border border-gray-200 bg-white p-5'
const field = 'min-w-0 rounded-lg border border-gray-200 bg-white px-3 py-2 outline-none focus:border-indigo-500'
const quiet = 'cursor-pointer rounded-lg px-3 py-1.5 text-gray-600 hover:bg-gray-100 disabled:opacity-50'
const primary = 'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700 disabled:cursor-default disabled:opacity-50'
const options = Object.entries(kinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)

export default function MemoryPage() {
  const [selected, choose] = useState<number>()
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.getAccounts })
  const list = accounts.data?.accounts ?? []
  const account = list.find(a => a.id === selected) ?? list[0]
  return (
    <div className="mx-auto max-w-6xl space-y-5 p-5 t-md sm:p-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 t-lg font-semibold"><BookOpen size={21} className="text-indigo-600" />邮件记忆</h1>
          <p className="mt-2 t-sm text-gray-500">每个邮箱独立保存。确认后，相关记忆可用于问答、分类和回复建议。</p>
        </div>
        {account && <select className={field + ' max-w-full'} aria-label="记忆所属邮箱" value={account.id} onChange={e => choose(+e.target.value)}>
          {list.map(a => <option value={a.id} key={a.id}>{a.email}</option>)}
        </select>}
      </header>
      {account ? <Workspace key={account.id + account.email} id={account.id} /> :
        <div className={panel + ' py-14 text-center text-gray-500'}>
          {accounts.error?.message ?? (accounts.isPending ? '正在读取邮箱…' :
            <>连接邮箱并同步邮件后，就可以在这里提取记忆。<Link className="text-indigo-700 underline" to="/settings">添加邮箱</Link></>)}
        </div>}
    </div>
  )
}

function Workspace({ id }: { id: number }) {
  const active = usePageActive('/memory')
  const client = useQueryClient()
  const root = '/api/memory/' + id
  const [days, range] = useState(30)
  const [limit, cap] = useState(20)
  const [filters, filter] = useState({ kind: '', state: '', q: '', offset: 0 })
  const [edit, change] = useState<Fact | null>(null)
  const [question, ask] = useState('')
  const [answers, show] = useState<Answer[] | null>(null)
  const params = new URLSearchParams({ ...filters, days: String(days), offset: String(filters.offset) })
  const view = useQuery({
    queryKey: ['memory', id, days, filters], enabled: !!active,
    queryFn: () => request<Overview>(root + '?' + params),
    refetchInterval: q => !active ? false : q.state.data?.job?.status === 'running' ? 1000 : 20000,
    gcTime: 0,
  })
  const action = useMutation({
    mutationFn: ({ path, method = 'POST', body }: { path: string; method?: string; body?: object }) =>
      request<{ answers?: Answer[] }>(root + path, { method, body: JSON.stringify(body) }),
    onSuccess: async (result, variables) => {
      if (result.answers) show(result.answers)
      if (variables.path.startsWith('/items/')) {
        change(null)
        show(null)
        void client.invalidateQueries({ queryKey: ['radar'] })
        if (view.data?.items.length === 1 && filters.offset) filter({ ...filters, offset: filters.offset - 40 })
      }
      await client.invalidateQueries({ queryKey: ['memory', id] })
    },
  })
  const data = view.data
  const model = { endpoint: data?.endpoint ?? '', model: data?.model ?? '' }
  const busy = action.isPending
  const running = data?.job?.status === 'running'
  const amount = Math.min(data?.available ?? 0, limit || Infinity)
  function save({ id, title, content, kind, due, state }: Fact) {
    action.mutate({ path: '/items/' + id, method: 'PUT', body: { title, content, kind, due, state } })
  }
  function toggle(enabled: boolean) {
    action.mutate({ path: '/automatic', method: 'PUT', body: { enabled, ...model } })
  }
  function apply(next: Partial<typeof filters>) {
    filter({ ...filters, offset: 0, ...next })
    change(null)
  }
  return (
    <>
      {(view.error || action.error) && <div role="alert" className="rounded-lg bg-red-50 p-3 text-red-700">{view.error?.message || action.error?.message}</div>}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0 space-y-3">
          <nav className="flex flex-wrap gap-2" aria-label="记忆状态">
            {Object.entries({ '': '全部', ...states }).map(([k, label]) =>
              <button key={k} aria-pressed={filters.state === k} onClick={() => apply({ state: k })}
                className={filters.state === k ? primary : quiet}>
                {label} <span className="ml-1 t-sm opacity-80">{data ? (k ? data.counts[k as State] ?? 0 : Object.values(data.counts).reduce((a,b) => a+b,0)) : '…'}</span>
              </button>)}
          </nav>
          <div className="flex gap-2">
            <label className={field + ' flex flex-1 items-center gap-2'}>
              <Search className="shrink-0 text-gray-400" size={16} />
              <input type="search" aria-label="搜索记忆" className="min-w-0 flex-1 outline-none" maxLength={120}
                placeholder="搜索标题或内容" value={filters.q} onChange={e => apply({ q: e.target.value })} />
            </label>
            <select aria-label="筛选类型" className={field} value={filters.kind} onChange={e => apply({ kind: e.target.value })}>
              <option value="">全部类型</option>{options}
            </select>
          </div>
          {view.isPending && <p className="p-4 text-gray-500">正在读取记忆…</p>}
          {data && !data.total && <div className={panel + ' py-12 text-center text-gray-500'}>
            <BookOpen className="mx-auto mb-4 text-indigo-400" size={30} />
            {filters.q || filters.state || filters.kind ? '没有符合条件的记忆' : '还没有记忆。选好时间范围，从最近的邮件开始提取。'}
          </div>}
          {data?.items.map(item =>
            <article key={item.id} className={panel + ' space-y-3 break-words'}>
              {edit?.id === item.id ? <form className="grid gap-2" onSubmit={e => { e.preventDefault(); save(edit) }}>
                <div className="flex flex-wrap gap-2">
                  <select className={field} aria-label="记忆类型" value={edit.kind} onChange={e => change({ ...edit, kind: e.target.value as Kind, due: null, state: edit.state === 'completed' ? 'confirmed' : edit.state })}>{options}</select>
                  {edit.kind === 'task' && <input className={field} type="date" aria-label="截止日期" value={edit.due || ''} onChange={e => change({ ...edit, due: e.target.value || null })} />}
                </div>
                <input className={field} required maxLength={80} aria-label="记忆标题" value={edit.title} onChange={e => change({ ...edit, title: e.target.value })} />
                <textarea className={field} required maxLength={360} aria-label="记忆内容" value={edit.content} onChange={e => change({ ...edit, content: e.target.value })} />
                <div className="flex justify-end gap-2">
                  <button type="button" className={quiet} onClick={() => change(null)}>取消</button>
                  <button className={primary} disabled={busy}>保存修改</button>
                </div>
              </form> : <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-indigo-50 px-2 py-1 t-xs font-medium text-indigo-700">{kinds[item.kind]}</span>
                  <h2 className="font-semibold">{item.title}</h2>
                  <span className={'ml-auto t-sm ' + (item.state === 'pending' ? 'text-amber-700' : 'text-gray-500')}>{states[item.state]}</span>
                </div>
                <p className="text-gray-700">{item.content}</p>
                {item.due && <p className="t-sm text-gray-500">截止日期　{item.due}</p>}
              </>}
              {item.sources.map(s => <div key={s.id} className="rounded-lg bg-gray-50 px-3 py-2.5 t-sm text-gray-600">
                <blockquote>“{s.quote}”</blockquote>
                <Link className="mt-1.5 flex items-center gap-1.5 text-indigo-700 hover:underline" to={'/?focus=' + s.id}>
                  <Mail className="shrink-0" size={14} />{s.sender_name || s.sender_email} · {s.subject || '无主题'}
                </Link>
              </div>)}
              {edit?.id !== item.id && <div className="flex flex-wrap items-center justify-end gap-1 t-sm">
                <button className={quiet + ' mr-auto hover:text-red-700'} disabled={busy} onClick={() => {
                  if (window.confirm('删除这条记忆及其引用？原邮件会保留。')) action.mutate({ path: '/items/' + item.id, method: 'DELETE' })
                }}>删除</button>
                <button className={quiet} disabled={busy} onClick={() => change(item)}>编辑</button>
                {item.state === 'confirmed' && <button className={quiet} disabled={busy} onClick={() => save({ ...item, state: 'pending' })}>撤回确认</button>}
                {(item.state !== 'confirmed' || item.kind === 'task') && <button className={primary} disabled={busy}
                  onClick={() => save({ ...item, state: item.state === 'confirmed' ? 'completed' : 'confirmed' })}>
                  <Check size={15} />{item.state === 'pending' ? '确认记忆' : item.state === 'completed' ? '重新打开' : '标为完成'}
                </button>}
              </div>}
            </article>)}
          {data && (filters.offset > 0 || data.total > 40) && <div className="flex justify-between">
            <button className={quiet} disabled={!filters.offset} onClick={() => apply({ offset: filters.offset - 40 })}>上一页</button>
            <button className={quiet} disabled={filters.offset + 40 >= data.total} onClick={() => apply({ offset: filters.offset + 40 })}>下一页</button>
          </div>}
        </section>
        {data && <aside className="space-y-4 t-sm">
          <section className={panel + ' space-y-4'}>
            <h2 className="flex items-center gap-2 t-md font-semibold"><History size={17} />历史提取</h2>
            <div className="flex rounded-lg bg-gray-100 p-1">
              {[30, 180, 0].map(d => <button key={d} aria-pressed={days === d} className={'flex-1 cursor-pointer rounded-md py-1.5 ' + (days === d ? 'bg-white font-medium text-indigo-700 shadow-sm' : 'text-gray-500')}
                onClick={() => range(d)}>{d ? '近 ' + d + ' 天' : '全部'}</button>)}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>可提取 <strong>{data.available}</strong> 封</span>
              <select className={field} aria-label="提取上限" value={limit} onChange={e => cap(+e.target.value)}>
                {[20,100,500,0].map(n => <option key={n} value={n}>{n ? '最多 ' + n + ' 封' : '不限数量'}</option>)}
              </select>
            </div>
            <p className="leading-relaxed text-gray-500">仅处理已同步的收件箱和已发送邮件。提取会把发件人、时间、主题和正文前 1,600 字发给模型。</p>
            {data.model ? <div className="break-all rounded-lg bg-gray-50 px-3 py-2"><strong>{data.model}</strong><p className="mt-1 text-gray-500">{data.endpoint}</p></div> :
              <Link to="/settings" className="block text-indigo-700 underline">{data.readable ? '前往设置启用并配置模型' : '前往设置允许 AI 读取此邮箱'}</Link>}
            {running ? <>
              <progress className="w-full accent-indigo-600" value={data.job?.progress} max={1} />
              <p>{data.job?.detail || '正在准备…'}</p>
              <button className={quiet + ' w-full border border-gray-200'} disabled={busy || data.job?.stage === 'stopping'}
                onClick={() => action.mutate({ path: '/stop' })}>{data.job?.stage === 'stopping' ? '正在停止…' : '停止提取'}</button>
            </> : <>
              <button className={primary + ' w-full'} disabled={busy || !data.model || !amount}
                onClick={() => action.mutate({ path: '/scan', body: { ...model, days, limit } })}>{amount ? '提取 ' + amount + ' 封 · 预计 ' + Math.ceil(amount / 5) + ' 次调用' : '所选范围暂无待提取邮件'}</button>
              {data.job?.status === 'failed' && <p role="alert" className="text-red-700">{data.job.detail}</p>}
              {data.job?.result && <p className="text-gray-500">{data.job.result.stopped ? '已停止' : '上次提取'} · 处理 {data.job.result.scanned} 封，新增 {data.job.result.added} 条</p>}
            </>}
            <div className="space-y-2 border-t border-gray-100 pt-4">
              <label className="flex items-center gap-2 font-medium">
                <input className="accent-indigo-600" type="checkbox" checked={data.automatic} disabled={busy || (!data.automatic && !data.model)}
                  onChange={e => toggle(e.target.checked)} />自动提取此邮箱的新来信
              </label>
              {data.paused && <p className="text-amber-700">模型配置已变化，自动提取已暂停。{data.model && <button className="underline" onClick={() => toggle(true)}>使用当前模型恢复</button>}</p>}
              <p className="flex items-center gap-1 t-xs text-gray-500"><ShieldCheck size={14} />凭据存储 · {data.vault}　累计处理 {data.processed} 封</p>
            </div>
          </section>
          <form className={panel + ' space-y-3'} onSubmit={e => {
            e.preventDefault()
            show(null)
            action.mutate({ path: '/ask', body: { ...model, question } })
          }}>
            <h2 className="flex items-center gap-2 t-md font-semibold"><MessageCircle size={17} />记忆问答</h2>
            <p className="text-gray-500">向上方模型发送问题和最多 20 条已确认或已完成的记忆。</p>
            <textarea className={field + ' w-full'} aria-label="向记忆提问" maxLength={300} placeholder="有哪些事情还等我确认？" value={question} onChange={e => { ask(e.target.value); show(null) }} disabled={busy} />
            <button className={primary + ' w-full'} disabled={busy || !question.trim() || !data.model || !(data.counts.confirmed || data.counts.completed)}>
              {busy && action.variables?.path === '/ask' ? '正在查询…' : '提问'}
            </button>
            {answers?.length === 0 && <p>已确认的记忆中没有找到依据。</p>}
            {answers?.map((a,i) => <div key={i} className="space-y-1 break-words border-t border-gray-100 pt-3">
              <p>{a.text}</p><Link className="text-indigo-700 hover:underline" to={'/?focus=' + a.source.id}>{a.source.subject || a.title} ↗</Link>
            </div>)}
          </form>
        </aside>}
      </div>
    </>
  )
}
