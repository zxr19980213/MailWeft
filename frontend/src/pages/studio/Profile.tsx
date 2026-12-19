import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, Search, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  card,
  Failure,
  heading,
  input,
  modelOf,
  note,
  original,
  Pending,
  primary,
  secondary,
  send,
  useLocal,
  type Scope,
} from './common'

type Directory = { people: { name: string; address: string; messages: number }[]; projects: string[] }
type Entry = { kind: 'person' | 'project'; term: string }
type History = {
  messages: {
    id: number
    subject: string
    sender_name: string
    sender_email: string
    snippet: string
    date: string
    sent: number
  }[]
  facts: { id: number; title: string; content: string; state: string; kind: string; due: string; eid: number }[]
  participants: string[]
  sent: number
}
type Insight = { type: string; id: number; text: string; quote: string }

export default function Profile({ aid, home, who }: Scope & { who: string }) {
  const query = useLocal<Directory>(aid, '/directory')
  const [kind, setKind] = useState<Entry['kind']>('person')
  const [term, setTerm] = useState(who)
  const [search, setSearch] = useState('')
  if (!query.data) return <Pending error={query.error} />
  const person = kind === 'person'
  const options = person
    ? query.data.people.map((p) => ({ key: p.address, name: p.name || p.address, desc: p.address }))
    : query.data.projects.map((key) => ({ key, name: key, desc: '已确认项目' }))
  const current = term || options[0]?.key || ''
  const visible = options.filter((o) => (o.name + ' ' + o.key).toLowerCase().includes(search.trim().toLowerCase()))
  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[16rem_minmax(0,1fr)]">
      <aside className={card + ' space-y-3'}>
        <div className="flex rounded-lg bg-gray-100 p-1">
          {(['person', 'project'] as const).map((k) => (
            <button
              className={
                'flex-1 rounded-md py-1.5 ' +
                (kind === k ? 'bg-white font-medium text-indigo-700 shadow-sm' : 'text-gray-500')
              }
              key={k}
              onClick={() => {
                setKind(k)
                setTerm('')
                setSearch('')
              }}
            >
              {k === 'person' ? '人物' : '项目'}
            </button>
          ))}
        </div>
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            if (search.trim()) setTerm(search.trim())
          }}
        >
          <input
            aria-label="画像查询"
            className={input + ' min-w-0'}
            placeholder={person ? '完整邮箱地址' : '项目关键词'}
            value={search}
            maxLength={254}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className={secondary} aria-label="查询往来">
            <Search size={15} />
          </button>
        </form>
        <p className={note}>
          {person ? '最近来信人 · 点击姓名，或输入完整地址查询。' : '已确认的项目 · 也可直接查主题和摘要关键词。'}
        </p>
        <div className="max-h-60 space-y-1 overflow-auto @3xl:max-h-[55vh]">
          {visible.map((o) => (
            <button
              key={o.key}
              onClick={() => setTerm(o.key)}
              className={
                'block w-full rounded-lg px-3 py-2 text-left ' +
                (current === o.key ? 'bg-indigo-50 text-indigo-800' : 'hover:bg-gray-50')
              }
            >
              <div className="truncate font-medium">{o.name}</div>
              {o.name !== o.desc && <div className={note + ' truncate'}>{o.desc}</div>}
            </button>
          ))}
        </div>
      </aside>
      {current ? (
        <Timeline key={kind + current} {...{ aid, home, kind, term: current }} />
      ) : (
        <div className={card}>
          {person
            ? '还没有联系人，试试输入对方的邮箱地址。'
            : '输入项目关键词，例如「春季发布」，即可查看相关往来。'}
        </div>
      )}
    </div>
  )
}

function Timeline({ aid, home, kind, term }: Scope & Entry) {
  const query = useQuery({
    queryKey: ['studio', aid, 'history', kind, term],
    gcTime: 0,
    queryFn: () => send<History>(aid, '/history', { kind, term }),
  })
  const summary = useMutation({
    mutationFn: () => send<{ insights: Insight[] }>(aid, '/insights', { kind, term, ...modelOf(home) }),
  })
  if (!query.data) return <Pending error={query.error} />
  const { messages, facts, participants, sent } = query.data
  const pending = facts.filter((f) => f.kind === 'task' && f.state === 'confirmed').length
  return (
    <div className="min-w-0 space-y-4 break-words">
      <section className={card + ' space-y-3'}>
        <h2 className="t-lg font-semibold text-gray-900">{term}</h2>
        <div className="flex flex-wrap gap-3 text-indigo-700">
          <span>收到 {messages.length - sent}</span>
          <span>发出 {sent}</span>
          <span>未完成任务 {pending}</span>
        </div>
        {kind === 'project' && participants.length > 0 && (
          <p className={note}>参与者　{participants.join(' · ')}</p>
        )}
        <p className={note}>
          取最近 60 封已同步往来。生成画像时将最近 20 封的信头、摘要和最多 12 条关联记忆交给模型。结论可点开核对。
        </p>
        <button
          className={primary}
          disabled={!home.model || !messages.length || summary.isPending}
          onClick={() => summary.mutate()}
        >
          <Sparkles size={15} />
          {summary.isPending ? '正在梳理…' : '梳理决定与待办'}
        </button>
        <Failure error={summary.error} />
        {summary.data?.insights.map((s, i) => (
          <Link to={original(s.id)} key={i} className="block rounded-xl bg-indigo-50 p-3 hover:bg-indigo-100">
            <strong className="mr-3 text-indigo-700">{s.type}</strong>
            {s.text}
            <p className={note + ' mt-1'}>「{s.quote}」 ↗</p>
          </Link>
        ))}
      </section>
      {!!facts.length && (
        <section className={card}>
          <h3 className={heading}>关联记忆</h3>
          {facts.map((f) => (
            <Link className="mt-3 block hover:text-indigo-700" key={f.id} to={original(f.eid)}>
              <span className="mr-2 text-indigo-700">
                {f.state === 'completed' ? '已完成' : f.kind === 'task' ? '待办' : '已确认'}
              </span>
              {f.title} {f.due}
              <p className={note}>{f.content}</p>
            </Link>
          ))}
        </section>
      )}
      <section className={card}>
        <h3 className={heading}>往来时间线</h3>
        {!messages.length && (
          <p className="mt-3 text-gray-500">没有匹配的收件或发件记录，请检查关键词和同步范围。</p>
        )}
        {messages.map((m) => {
          const Icon = m.sent ? ArrowUpRight : ArrowDownLeft
          return (
            <Link className="group mt-4 flex gap-3" key={m.id} to={original(m.id)}>
              <span
                className={
                  'h-fit rounded-full p-2 ' +
                  (m.sent ? 'bg-amber-50 text-amber-800' : 'bg-indigo-50 text-indigo-700')
                }
              >
                <Icon size={15} />
              </span>
              <div className="min-w-0">
                <div className={note}>
                  {m.sent ? '我' : m.sender_name || m.sender_email}　{m.date?.slice(0, 16)}
                </div>
                <h4 className="my-1 font-medium text-gray-900 group-hover:text-indigo-700">
                  {m.subject || '无主题'}
                </h4>
                <p className="line-clamp-2 text-gray-500">{m.snippet}</p>
              </div>
            </Link>
          )
        })}
      </section>
    </div>
  )
}
