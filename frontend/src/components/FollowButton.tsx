import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Radar } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { after, dayKey, radar, type Follow, type Plan } from '../api/radar'
import { Modal } from './compose/ui'

const field = 'rounded-lg border border-gray-200 bg-white px-3 py-2 outline-none focus:border-indigo-500'

export function FollowForm({ value, today, task = false, busy, submit, initial }: {
  value: Follow; today: string; task?: boolean; busy: boolean; submit: (plan: Plan) => void; initial?: Plan['mode']
}) {
  const [mode, setMode] = useState(initial ?? (value.mode === 'done' ? 'now' : value.mode ?? (value.folder === 'INBOX' ? 'now' : 'waiting')))
  const [date, setDate] = useState(value.revisit && value.revisit > today ? value.revisit : after(today, mode === 'waiting' ? 3 : 1))
  const [note, setNote] = useState(value.note || '')
  const timed = mode === 'later' || mode === 'waiting'
  const monday = 8 - (new Date(today + 'T12:00:00').getDay() || 7)
  return <form className="space-y-4 t-md" onSubmit={e => { e.preventDefault(); submit({ mode, note, revisit: timed ? date : undefined }) }}>
    <div className="flex gap-1 rounded-xl bg-gray-100 p-1">
      {(['now', 'later', 'waiting'] as const).map(m => (m !== 'waiting' || !task) &&
        <button type="button" key={m} aria-pressed={m === mode} onClick={() => {
          setMode(m)
          if (!value.revisit) setDate(after(today, m === 'waiting' ? 3 : 1))
        }} className={'flex-1 rounded-lg py-2 ' + (m === mode ? 'bg-white font-semibold text-indigo-700 shadow-sm' : 'text-gray-600')}>
          {{now: '现在处理', later: '稍后处理', waiting: '等对方'}[m]}
        </button>)}
    </div>
    {timed && <div className="space-y-2">
      <label className="flex items-center justify-between">跟进日期
        <input className={field} required type="date" min={after(today,1)} value={date} onChange={e => setDate(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2 t-sm">
        {[1,3,monday,7].map((n,i) => <button className="rounded-full bg-indigo-50 px-3 py-1.5 text-indigo-700" key={i} type="button"
          onClick={() => setDate(after(today,n))}>{['明天','三天后','下周一','一周后'][i]}</button>)}
      </div>
      <p className="t-sm leading-relaxed text-gray-500">{mode === 'waiting'
        ? value.trackable ? '新同步的来信直接引用原信时，会提前回到「现在处理」。再次保存将从此刻重新等待。' : '原信缺少邮件编号，仅按日期跟进。'
        : '到期后自动回到「现在处理」。'}{task && ' 原任务的截止日期不变。'}</p>
    </div>}
    <label className="block">下一步做什么？
      <textarea rows={2} maxLength={180} className={field + ' mt-2 block w-full'} placeholder="可选，例如周五前确认报价是否通过" value={note} onChange={e => setNote(e.target.value)} />
    </label>
    <div className="flex items-center justify-end gap-3">
      {value.mode && <button type="button" className="mr-auto t-sm text-gray-500 hover:text-red-600" disabled={busy}
        title="清除跟进备注和日程，恢复系统判断" onClick={() => submit({ mode:'reset' })}>清除手动安排</button>}
      <button disabled={busy} className="rounded-lg bg-indigo-600 px-5 py-2 font-medium text-white hover:bg-indigo-700 disabled:opacity-50">保存跟进</button>
    </div>
  </form>
}

export function FollowButton({ eid, className }: { eid: number; className: string }) {
  const [open, toggle] = useState(false)
  const client = useQueryClient()
  const query = useQuery({ queryKey:['radar','mail',eid], queryFn: () => radar.peek(eid) })
  const action = useMutation({
    mutationFn: (plan: Plan) => radar.save({ kind:'mail', target:eid, account_id:query.data!.account_id }, plan),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey:['radar'] })
      toggle(false)
    },
  })
  return <>
    <button className={className} onClick={() => toggle(true)}><Radar size={14} className="text-indigo-600" />
      {query.data?.mode ? '调整跟进' : '加入跟进'}</button>
    {open && <Modal title="安排跟进" onClose={() => toggle(false)}>
      {query.data && <FollowForm value={query.data} today={dayKey()} busy={action.isPending} submit={plan => action.mutate(plan)} />}
      {(query.error || action.error) && <p role="alert" className="mt-2 t-sm text-red-700">{query.error?.message || action.error?.message}</p>}
      <Link className="mt-4 inline-flex items-center gap-1 t-sm text-indigo-700 hover:underline" to="/radar" onClick={() => toggle(false)}>打开跟进雷达 ↗</Link>
    </Modal>}
  </>
}
