import { useMutation } from '@tanstack/react-query'
import { ArrowUpRight, Clock3, Sparkles, SunMedium } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  card,
  Failure,
  grid,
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
  useRefresh,
  type Model,
  type Scope,
} from './common'

type Report = {
  counts: { now: number; waiting: number; later: number }
  items: {
    ref: string
    eid: number
    title: string
    kind: string
    due: string
    revisit: string
    reason: string
    excerpt: string
    action?: string
    risk?: string
  }[]
  available: number
  generated: string | null
  brief_model: string | null
  stale: boolean
  ai: boolean
  schedule: null | (Model & { morning: string; error: string })
}

export default function Brief({ aid, home }: Scope) {
  const query = useLocal<Report>(aid, '/brief', 60000)
  const refresh = useRefresh(aid, '/brief')
  const [time, setTime] = useState('')
  const change = useMutation({
    mutationFn: (action: 'generate' | 'clear' | 'save' | 'stop') => {
      if (action === 'save')
        return send(
          aid,
          '/schedule',
          { ...modelOf(home), morning: time || query.data?.schedule?.morning || '08:30' },
          'PUT',
        )
      if (action === 'generate') return send(aid, '/brief', modelOf(home))
      return send(aid, action === 'clear' ? '/brief' : '/schedule', undefined, 'DELETE')
    },
    onSuccess: refresh,
  })
  if (!query.data) return <Pending error={query.error} />
  const { counts, items, generated, brief_model, stale, ai, available, schedule } = query.data
  const paused = schedule && (schedule.endpoint !== home.endpoint || schedule.model !== home.model)
  const busy = change.isPending
  return (
    <div className={grid}>
      <section className="min-w-0 space-y-3">
        <div className="relative isolate overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-950 to-teal-800 p-6 text-white">
          <SunMedium
            className="absolute -right-6 -top-12 -z-10 text-amber-200 opacity-20"
            size={224}
            strokeWidth={0.65}
          />
          <p className="mb-2 t-xs tracking-wider text-emerald-100">
            {new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}　/　
            {ai ? 'AI 晨报 · ' + generated?.slice(11) + ' · ' + brief_model : '本地清单'}
          </p>
          <h2 className="t-lg font-semibold">
            {items.length ? '今天优先关注 ' + items.length + ' 件事' : '暂时没有需要跟进的事'}
          </h2>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-emerald-100">
            <span>待处理　{counts.now}</span>
            <span>等回复　{counts.waiting}</span>
            <span>稍后跟进　{counts.later}</span>
          </div>
        </div>
        {stale && <p className={note}>已隐藏状态变化的建议，重新生成可更新今天的排序。</p>}
        {items.map((item, i) => (
          <article className={card + ' flex gap-4'} key={item.ref}>
            <span className="t-lg font-semibold tabular-nums text-indigo-600">0{i + 1}</span>
            <div className="min-w-0 flex-1 break-words">
              <div className={note}>
                {item.kind}　{item.due && '截止 ' + item.due} {item.revisit && '跟进 ' + item.revisit}
              </div>
              <Link className={heading + ' my-1 block hover:text-indigo-700'} to={original(item.eid)}>
                {item.title || '查看原信'} <ArrowUpRight className="inline" size={15} />
              </Link>
              <p>{item.action || item.reason || item.excerpt}</p>
              {item.risk && (
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 t-xs text-amber-900">留意　{item.risk}</p>
              )}
            </div>
          </article>
        ))}
        <Link className="inline-flex items-center gap-1 text-indigo-700" to="/radar">
          去跟进雷达处理全部事项 <ArrowUpRight size={15} />
        </Link>
      </section>
      <aside className="space-y-4">
        <section className={card + ' space-y-3'}>
          <h3 className={heading}>从待办到行动</h3>
          <p>挑出最多五项，给出下一步建议，标出风险和未兑现的承诺。</p>
          <p className={note}>
            生成时将本邮箱最多 20 项的标题、日期、备注和摘录交给上方模型。仅保留最近一期，建议请对照原信。
          </p>
          <button
            className={primary + ' w-full'}
            disabled={busy || !home.model || !available}
            onClick={() => change.mutate('generate')}
          >
            <Sparkles size={15} />
            {busy && change.variables === 'generate' ? '正在生成…' : generated ? '重新生成晨报' : '生成 AI 晨报'}
          </button>
          {generated && (
            <button className={note + ' hover:underline'} disabled={busy} onClick={() => change.mutate('clear')}>
              清除本期晨报
            </button>
          )}
        </section>
        <section className={card + ' space-y-3'}>
          <h3 className={heading + ' flex items-center gap-2'}>
            <Clock3 size={16} />
            每日自动生成
          </h3>
          <p className={note}>
            {paused
              ? '模型或权限变化，已暂停。请重新确认。'
              : schedule
                ? '已开启 · 每天 ' + schedule.morning
                : '默认关闭'}
            。服务运行时按本地时间生成，通过站内通知提醒。
          </p>
          <input
            type="time"
            aria-label="晨报时间"
            className={input}
            value={time || schedule?.morning || '08:30'}
            onChange={(e) => setTime(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <button
              className={secondary}
              disabled={busy || !home.model || (!!schedule && !paused && (!time || time === schedule.morning))}
              onClick={() => change.mutate('save')}
            >
              {paused ? '重新确认开启' : schedule ? '更新时间' : '开启每日晨报'}
            </button>
            {schedule && (
              <button className={secondary} disabled={busy} onClick={() => change.mutate('stop')}>
                关闭晨报
              </button>
            )}
          </div>
          {schedule?.error && <p className="text-rose-700">{schedule.error}</p>}
        </section>
        <Failure error={change.error || query.error} />
      </aside>
    </div>
  )
}
