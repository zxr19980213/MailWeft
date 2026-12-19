import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpRight, CalendarClock, CalendarPlus, Check, CheckCheck, ChevronLeft, ChevronRight, CircleCheck,
  Clock3, Crosshair, FilePenLine, Focus, Hourglass, Inbox, Mail, Radar, RefreshCw, Reply,
  RotateCcw, Search, SlidersHorizontal, Sparkles, X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { after, buckets, label, radar, type Bucket, type Entry, type Filters, type Plan } from '../api/radar'
import { useShortcutsEnabled } from '../api/useSettings'
import { useCompose } from '../components/compose/ComposeContext'
import { Modal } from '../components/compose/ui'
import CalendarReminder from '../components/CalendarReminder'
import { FollowForm } from '../components/FollowButton'
import { useFlash } from '../hooks/useFlash'
import { usePageActive } from '../hooks/usePageActive'
import { changeDemo, demoView, examples, sampleAccounts } from './radarDemo'

const icons = { now:Crosshair, waiting:Hourglass, later:Clock3, done:CircleCheck }
const white = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 t-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40'
const solid = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 t-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50'
const simple = 'inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 t-sm text-gray-600 hover:bg-gray-100 disabled:opacity-40'
const idOf = (item: Entry) => item.kind + item.target
const defaultFilters: Filters = {bucket:'now', account_id:null, search:'', offset:0}
function tone(item: Entry, today: string) {
  if (item.bucket === 'now' && item.due && item.due < today) return 'bg-rose-50 text-rose-700'
  if (item.arrival) return 'bg-indigo-100 text-indigo-800'
  if (item.starred || item.due === today || ['high','critical'].includes(item.importance)) return 'bg-amber-50 text-amber-800'
  return 'bg-slate-100 text-slate-600'
}

function ScopeArt() {
  return <svg className="pointer-events-none absolute -right-6 -top-16 h-64 w-64 opacity-80" viewBox="0 0 240 240" aria-hidden="true">
    <g fill="none" stroke="#aaf6da" strokeOpacity=".23">
      {[28,54,80,106].map(r => <circle key={r} cx="120" cy="120" r={r} />)}
      <path d="M10 120h220M120 10v220M43 43l154 154M43 197L197 43" strokeDasharray="3 5" />
    </g>
    <g className="origin-center motion-safe:animate-[spin_18s_linear_infinite]">
      <path d="M120 120L120 14A106 106 0 0 1 212 67Z" fill="#79e9bf" opacity=".13" />
      <path d="M120 120L212 67" stroke="#aaf6da" opacity=".75" />
    </g>
    {[[88,78],[168,132],[128,196],[120,120]].map(([x,y],i) =>
      <g key={x} fill={i === 1 ? '#ffce89' : '#94f4d4'}><circle cx={x} cy={y} r={9} opacity=".16" /><circle cx={x} cy={y} r={3.5} /></g>)}
  </svg>
}

export default function RadarPage() {
  const [params] = useSearchParams()
  const demo = params.get('demo') === '1'
  return <Workspace key={String(demo)} demo={demo} />
}

function Workspace({demo}: {demo: boolean}) {
  const compose = useCompose()
  const active = !!usePageActive('/radar') && !compose.activeTabId
  const shortcuts = useShortcutsEnabled()
  const client = useQueryClient()
  const [filters, setFilters] = useState(defaultFilters)
  const [selected, select] = useState('')
  const [focus, setFocus] = useState(false)
  const [sessionCount, count] = useState(0)
  const [calendar, setCalendar] = useState<Entry | null>(null)
  const [editing, edit] = useState<{row:Entry; mode?:Plan['mode']} | null>(null)
  const [notice, tell] = useFlash(3500)
  const [samples, setSamples] = useState<Entry[]>(() => demo ? examples() : [])
  const [search, type] = useState('')
  const currentButton = useRef<HTMLButtonElement>(null)
  const accounts = demo ? sampleAccounts : compose.accounts
  const query = useQuery({
    queryKey:['radar','view',filters], queryFn:() => radar.view(filters),
    enabled:active && !demo, gcTime:0, refetchInterval: active ? 60000 : false,
  })
  const data = demo ? demoView(samples, filters) : query.data
  const rows = data?.items ?? []
  const item = rows.find(r => idOf(r) === selected) ?? rows[0]
  const index = rows.indexOf(item)
  const today = data?.today ?? ''
  const total = data?.counts[filters.bucket] ?? 0
  const update = (next: Partial<Filters>) => {
    setFilters(old => ({ ...old, offset:0, ...next }))
    select('')
  }
  useEffect(() => {
    if (search === filters.search) return
    const timer = window.setTimeout(() => update({search}), 200)
    return () => window.clearTimeout(timer)
  }, [search, filters.search])
  useEffect(() => {
    if (data && !rows.length && filters.offset) update({offset: Math.max(0, filters.offset - 40)})
  }, [data, filters.offset, rows.length])
  const save = useMutation({
    mutationFn: async ({row,plan}: {row: Entry; plan: Plan}) => {
      if (demo) setSamples(prev => prev.map(s => s.target === row.target ? changeDemo(s,plan) : s))
      else await radar.save(row,plan)
    },
    onSuccess: async (_, {row,plan}) => {
      edit(null)
      if (!demo) await Promise.all(['radar','memory'].map(key => client.invalidateQueries({queryKey:[key]})))
      const oldIndex = rows.findIndex(r => idOf(r) === idOf(row))
      if (oldIndex >= 0) {
        const next = rows[oldIndex+1] ?? rows[oldIndex-1]
        select(next ? idOf(next) : '')
      }
      if (focus && plan.mode !== row.bucket) count(n => n+1)
      tell(({done:'已完成，可在「已完成」中重新打开', now:'已放回现在处理', reset:'已清除手动安排', waiting:'已开始等待回信', later:'已移至稍后处理'})[plan.mode])
    },
  })
  const reply = useMutation({
    mutationFn: async (row:Entry) => {
      if (demo) return
      if (row.draft_id) {
        const {draft} = await api.getUserDraft(row.draft_id)
        if (draft.account_id !== row.account_id || draft.in_reply_to !== row.eid || !['editing','pending_review'].includes(draft.status)) throw Error('草稿状态有变化，请刷新')
        compose.openDraft(draft)
      } else {
        const mail = await api.getEmail(row.eid,false)
        if (mail.account_id !== row.account_id || !compose.accounts.some(a => a.id === mail.account_id)) throw Error('邮箱已变动，请刷新')
        await compose.openReply('reply',mail)
      }
    },
  })
  const busy = save.isPending || reply.isPending
  const apply = (plan:Plan) => !busy && item && save.mutate({row:item,plan})
  function step(delta:number) {
    const target = rows[index + delta]
    if (target) {
      select(idOf(target))
      requestAnimationFrame(() => currentButton.current?.scrollIntoView({block:'nearest'}))
    } else if (delta > 0 && total > filters.offset + rows.length) update({offset:filters.offset+40})
    else if (delta < 0 && filters.offset > 0) update({offset:filters.offset-40})
  }
  useEffect(() => {
    if (!active || !shortcuts || !item || editing || calendar || busy) return
    function handle(event:KeyboardEvent) {
      if (event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const t = event.target as HTMLElement
      if (t.isContentEditable || ['INPUT','SELECT','TEXTAREA'].includes(t.tagName)) return
      if (event.key === 'j') step(1)
      else if (event.key === 'k') step(-1)
      else if (event.key === 'Escape') setFocus(false)
      else if (focus && event.key === 'e' && item.bucket !== 'done') apply({mode:'done'})
      else if (focus && event.key === 's' && item.bucket !== 'done') apply({mode:'later',revisit:after(today,1)})
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown',handle)
    return () => window.removeEventListener('keydown',handle)
  })
  const error = query.error || save.error || reply.error
  return <div className={'mx-auto space-y-4 p-4 t-md sm:p-6 ' + (focus ? 'max-w-3xl' : 'max-w-6xl')}>
    {demo && <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-4 py-2 t-sm text-amber-900">
      <Sparkles size={15} />体验模式 · 虚构邮件，所有操作仅在此页生效
      <button className="ml-auto underline" onClick={() => { setSamples(examples()); update(defaultFilters); type(''); tell('已重置示例') }}>重置示例</button>
      <Link className="font-semibold underline" to="/radar">退出体验</Link>
    </div>}
    {focus ? <div className="flex items-center justify-between rounded-xl bg-indigo-800 p-4 text-white">
      <span className="inline-flex items-center gap-2 font-semibold"><Focus size={18} />专注处理 · 本轮已安排 {sessionCount} 项</span>
      <button className="inline-flex items-center gap-1 t-sm" onClick={() => setFocus(false)}><X size={16}/>退出专注</button>
    </div> : <>
      <div className="grid gap-3 lg:grid-cols-[1fr_1.55fr]">
        <header className="relative isolate overflow-hidden rounded-2xl bg-gradient-to-br from-[#0c4039] to-[#147361] p-5 text-white">
          <ScopeArt />
          <div className="relative space-y-2">
            <p className="t-xs font-medium tracking-wider text-emerald-100">{new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})}</p>
            <h1 className="flex items-center gap-2 t-lg font-semibold"><Radar size={20}/>跟进雷达</h1>
            <p className="t-sm text-emerald-50">待回复来信、已确认任务与手动跟进</p>
          </div>
        </header>
        <nav aria-label="跟进状态" className="grid grid-cols-4 gap-1 rounded-2xl border border-gray-200 bg-white p-2 sm:gap-2">
          {(Object.keys(buckets) as Bucket[]).map(k => {
            const Icon = icons[k]
            return <button key={k} aria-pressed={filters.bucket === k} onClick={() => update({bucket:k})}
              className={'flex flex-col items-center justify-center gap-1.5 rounded-xl py-3 transition-colors ' +
                (filters.bucket === k ? 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200' : 'text-gray-500 hover:bg-gray-50')}>
              <Icon size={17}/><strong className="t-lg tabular-nums">{data?.counts[k] ?? '–'}</strong>
              <span className="t-sm font-medium">{buckets[k]}</span>
            </button>
          })}
        </nav>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="跟进邮箱" className={white+' max-w-full'} value={filters.account_id || ''} onChange={e => update({account_id:Number(e.target.value) || null})}>
          <option value="">全部邮箱</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.email}</option>)}
        </select>
        <label className={white+' min-w-40 flex-1 sm:max-w-sm'}><Search size={16} className="shrink-0 text-gray-400"/>
          <input type="search" aria-label="搜索跟进" className="min-w-0 flex-1 outline-none" maxLength={100} value={search} onChange={e => type(e.target.value)} placeholder="搜索联系人、主题或备注"/>
        </label>
        <div className="ml-auto flex items-center gap-1">
          {!demo && <button aria-label="刷新雷达" className={simple} onClick={() => void query.refetch()}><RefreshCw size={15} className={query.isFetching ? 'animate-spin' : ''}/></button>}
          {!demo && <Link className={simple} to="/radar?demo=1">体验示例</Link>}
          <button className={solid} disabled={!item || filters.bucket === 'done'} onClick={() => { setFocus(true); count(0) }}><Focus size={15}/>专注处理</button>
        </div>
      </div>
    </>}
    {error && !editing && <p role="alert" className="rounded-lg bg-rose-50 p-3 t-sm text-rose-700">{error.message}</p>}
    {notice && <div role="status" className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-2 t-sm text-white shadow-lg">{notice}</div>}
    {!data && !error && <p className="py-8 text-center text-gray-500">正在整理跟进事项…</p>}
    {data && !item && <section className="rounded-2xl border border-gray-200 bg-white px-4 py-12 text-center">
      <CheckCheck className="mx-auto mb-4 text-indigo-500" size={36}/>
      <h2 className="t-lg font-semibold">{search ? '没有匹配的跟进事项' : focus ? '本组已经处理完毕' : !accounts.length ? '把散落在不同邮箱的待办放在一起' : '「'+buckets[filters.bucket]+'」暂时没有事项'}</h2>
      <p className="mx-auto my-3 max-w-lg leading-relaxed text-gray-500">在邮件里点「加入跟进」，或在「邮件记忆」中确认任务。等回信时，可以提前安排下次查看的日期。</p>
      <div className="flex flex-wrap justify-center gap-2">
        {!demo && <Link className={solid} to="/radar?demo=1"><Sparkles size={15}/>用示例邮件试一试</Link>}
        {focus ? <button className={white} onClick={() => setFocus(false)}>返回雷达</button> :
          !demo && <Link to={accounts.length ? '/' : '/settings'} className={white}>{accounts.length ? '回到收件箱' : '连接邮箱'}</Link>}
        {search && <button className={white} onClick={() => type('')}>清空搜索</button>}
      </div>
    </section>}
    {item && <div className={focus ? '' : 'grid items-start gap-4 lg:grid-cols-[1.06fr_1fr]'}>
      {!focus && <section className="min-w-0 overflow-hidden rounded-2xl border border-gray-200 bg-white">
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3 t-sm">
          <strong>{buckets[filters.bucket]} · {total}</strong>
          <span className="text-gray-500">{filters.bucket === 'now' ? '逾期和新回信优先' : filters.bucket === 'done' ? '最近完成优先' : '按跟进日期排序'}</span>
        </div>
        <div className="max-h-96 overflow-y-auto lg:max-h-[55vh]">
          {rows.map(row => {
            const current = idOf(row) === idOf(item)
            return <button key={idOf(row)} aria-pressed={current} ref={current ? currentButton : null} onClick={() => select(idOf(row))}
              className={'block w-full border-b border-gray-100 px-4 py-3 text-left last:border-0 ' + (current ? 'bg-indigo-50/80 shadow-[inset_3px_0_0_#16876e]' : 'hover:bg-gray-50')}>
              <span className="flex items-center gap-2">
                <span className={'shrink-0 rounded-md px-1.5 py-0.5 t-xs font-medium '+tone(row,today)}>{label(row,today)}</span>
                <span className="truncate font-semibold">{row.title || '（无主题）'}</span>
              </span>
              <span className="mt-1.5 block truncate t-sm text-gray-600">{row.note || row.reason || row.evidence || '查看原信'}</span>
              <span className="mt-1.5 flex items-center gap-1.5 t-xs text-gray-500">
                {row.kind==='task' ? <CircleCheck size={13}/> : <Mail size={13}/>}
                <span className="truncate">{row.sender_name || row.sender_email} · {row.account}</span>
                {row.draft_id && <FilePenLine className="ml-auto" size={14}/>}
              </span>
            </button>
          })}
        </div>
        {total>40 && <div className="flex justify-between border-t border-gray-100 px-3 py-2">
          <button className={simple} disabled={!filters.offset} onClick={() => update({offset:filters.offset-40})}>上一页</button>
          <button className={simple} disabled={total<=filters.offset+40} onClick={() => update({offset:filters.offset+40})}>下一页</button>
        </div>}
      </section>}
      <article className="min-w-0 space-y-4 break-words rounded-2xl border border-gray-200 bg-white p-5">
        <div className="flex items-center gap-2 t-sm text-gray-500">
          <span className={'rounded-md px-2 py-1 font-medium '+tone(item,today)}>{label(item,today)}</span>
          {item.kind === 'task' ? '已确认任务' : '邮件跟进'}
          <div className="ml-auto flex items-center gap-1 tabular-nums">
            <button aria-label="上一项" disabled={!index && !filters.offset} className={simple} onClick={() => step(-1)}><ChevronLeft size={17}/></button>
            {filters.offset+index+1} / {total}
            <button aria-label="下一项" disabled={filters.offset+index+1>=total} className={simple} onClick={() => step(1)}><ChevronRight size={17}/></button>
          </div>
        </div>
        <div>
          <h2 className="t-lg font-semibold">{item.title || '（无主题）'}</h2>
          {item.reason && <p className="mt-2 text-gray-600">{item.reason}</p>}
          {(item.due || item.revisit) && <div className="mt-2 flex flex-wrap items-center gap-2 t-sm text-gray-500">
            <CalendarClock size={15}/>{item.due && <span>截止 {item.due}</span>}{item.revisit && <span>跟进 {item.revisit}</span>}
          </div>}
        </div>
        {item.note && <div className="rounded-lg bg-amber-50 px-3 py-2.5 t-sm text-amber-900"><strong>跟进备注　</strong>{item.note}</div>}
        <section className="space-y-2 rounded-xl bg-gray-50 p-4 t-sm text-gray-600">
          <div className="flex flex-wrap justify-between gap-2">
            <strong className="text-gray-800">{item.sender_name || item.sender_email}</strong><span>{item.date?.slice(0,10)}</span>
          </div>
          <p className="flex items-center gap-1.5 t-xs text-gray-500"><Inbox size={14}/>{item.account}</p>
          {item.evidence && <p className="whitespace-pre-wrap leading-relaxed">{item.evidence}</p>}
          {!demo && <Link className="inline-flex items-center gap-1 text-indigo-700 hover:underline" to={'/?focus='+item.eid}>
            <ArrowUpRight size={15} className="shrink-0"/>查看原信 · {item.subject || '无主题'}</Link>}
        </section>
        {item.arrival && <div className="rounded-xl bg-indigo-50 p-3 t-sm text-indigo-800">
          <p className="font-medium">收到直接回复 · {item.arrival_sender}</p>
          {demo ? item.arrival_subject : <Link className="underline" to={'/?focus='+item.arrival}>{item.arrival_subject || '查看回信'} ↗</Link>}
        </div>}
        <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-4">
          {item.bucket === 'done' ? <button className={solid} disabled={busy} onClick={() => apply({mode:'now'})}><RotateCcw size={15}/>重新打开</button> : <>
            <button className={solid} disabled={busy} onClick={() => apply({mode:'done'})}><Check size={15}/>{item.kind==='task'?'完成任务':'完成跟进'}</button>
            {item.bucket !== 'now' && <button className={white} disabled={busy} onClick={() => apply({mode:'now'})}>现在处理</button>}
            {item.bucket === 'now' && <button className={white} disabled={busy} onClick={() => apply({mode:'later',revisit:after(today,1)})}><Clock3 size={15}/>明天再看</button>}
            {item.kind === 'mail' && item.bucket !== 'waiting' && <button className={white} disabled={busy} onClick={() => edit({row:item,mode:'waiting'})}><Hourglass size={15}/>等对方</button>}
            <button className={white} disabled={busy} onClick={() => edit({row:item})}><SlidersHorizontal size={15}/>安排</button>
            <button className={white} onClick={() => setCalendar(item)}><CalendarPlus size={15}/>日历提醒</button>
            {item.scheduled === 1 && <Link className={white} to="/drafts">已有定时回复 ↗</Link>}
            {!demo && !item.scheduled && !item.arrival && item.folder==='INBOX' && item.sender_email.toLowerCase()!==item.account.toLowerCase() &&
              <button className={white} disabled={busy} onClick={() => reply.mutate(item)}><Reply size={15}/>{item.draft_id?'继续草稿':'写回复'}</button>}
          </>}
        </div>
        <p className="t-xs text-gray-500">{item.kind==='task' ? '完成状态与「邮件记忆」同步。' : '完成跟进只更新本地雷达，不发送邮件、不更改已读状态。'}</p>
        {shortcuts && <p className="t-xs text-gray-500">J / K 切换事项{focus && '　E 完成　S 明天再看　Esc 退出'}</p>}
      </article>
    </div>}
    {calendar && <CalendarReminder day={calendar.revisit || calendar.due} subject={calendar.title} close={() => setCalendar(null)} />}
    {editing && <Modal title="安排跟进" onClose={() => { edit(null); save.reset() }}>
      <p className="mb-3 truncate font-medium">{editing.row.title}</p>
      <FollowForm value={editing.row} today={today} busy={busy} task={editing.row.kind==='task'} initial={editing.mode}
        submit={plan => save.mutate({row:editing.row,plan})} />
      {save.error && <p role="alert" className="mt-2 t-sm text-red-700">{save.error.message}</p>}
    </Modal>}
  </div>
}
