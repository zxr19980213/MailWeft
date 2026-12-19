import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { BookmarkCheck, PencilLine } from 'lucide-react'
import { api } from '../api/client'
import { useCategories } from '../api/useMeta'
import type { EmailDetail } from '../types'

export default function Handling({ mail }: { mail: EmailDetail }) {
  const categories = useCategories()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [category, setCategory] = useState<string>(mail.category)
  const [intent, setIntent] = useState(mail.intent || '')
  const [reply, setReply] = useState(mail.needs_reply)
  const [remember, setRemember] = useState(!!mail.remember_handling)
  const [note, setNote] = useState(mail.handling_note || '')
  const save = useMutation({
    mutationFn: () => api.correctEmail(mail.id, { category, intent, needs_reply: reply, remember, note }),
    onSuccess: async () => {
      await Promise.all(['email', 'emails', 'digest', 'radar'].map(key => client.invalidateQueries({ queryKey: [key] })))
      setEditing(false)
    },
  })
  const field = 'rounded-md border border-gray-300 bg-white px-2 py-1.5 outline-none focus:border-indigo-500'
  return (
    <div className="mt-3 rounded-lg border border-indigo-100 bg-indigo-50/40 px-3 py-2 t-sm text-slate-700">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong>{categories.find(c => c.key === mail.category)?.label || '尚未分类'}</strong>
        {mail.intent && <span>{mail.intent}</span>}
        {mail.category && <span className={mail.needs_reply ? 'font-semibold text-amber-700' : 'text-gray-500'}>
          {mail.needs_reply ? '需要回复' : '无需回复'}
        </span>}
        <span className="text-gray-500">{mail.reply_reason}</span>
        {mail.remember_handling && <span className="inline-flex items-center gap-1 text-teal-700"><BookmarkCheck size={14}/>已记住</span>}
        {!editing && <button className="ml-auto inline-flex items-center gap-1 text-indigo-700 hover:underline"
          onClick={() => {
            setCategory(mail.category)
            setIntent(mail.intent || '')
            setReply(mail.needs_reply)
            setRemember(!!mail.remember_handling)
            setNote(mail.handling_note || '')
            setEditing(true)
          }}><PencilLine size={14}/>调整判断</button>}
      </div>
      {!editing && mail.handling_note && <p className="mt-1 break-words">{mail.handling_note}</p>}
      {editing && <div className="mt-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="邮件分类" className={field} value={category} onChange={e => {
            setCategory(e.target.value)
            if (e.target.value === 'spam') setReply(false)
          }}>
            <option value="">选择分类</option>
            {categories.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
          <input className={field + ' min-w-0 flex-1'} aria-label="来信意图" placeholder="来信意图，如请求评审" maxLength={32}
            value={intent} onChange={e => setIntent(e.target.value)} />
          <label><input type="checkbox" disabled={category === 'spam'} checked={reply}
            onChange={e => setReply(e.target.checked)}/> 需要回复</label>
        </div>
        <label className="block"><input type="checkbox" checked={remember} disabled={!mail.sender_email}
          onChange={e => setRemember(e.target.checked)}/> 记住这次处理，供此账号下同一发件人的分类和回信参考</label>
        {remember && <>
          <textarea className={field + ' block w-full'} maxLength={240} rows={2} aria-label="处理经验"
            placeholder="可选，例如「周报只做记录，明确点名让我评审时才需要回复」"
            value={note} onChange={e => setNote(e.target.value)}/>
          <p className="t-xs text-gray-500">后续会把主题、判断和备注交给所选模型。取消勾选并保存可清除这条经验。</p>
        </>}
        <div className="flex items-center gap-3">
          <button className="rounded-md bg-indigo-600 px-3 py-1.5 text-white disabled:opacity-40"
            disabled={!category || !intent.trim() || save.isPending} onClick={() => save.mutate()}>保存判断</button>
          <button disabled={save.isPending} onClick={() => setEditing(false)}>取消</button>
          {save.isError && <span className="text-red-600">{save.error.message}</span>}
        </div>
      </div>}
      {!!mail.examples?.length && <details className="mt-2">
        <summary className="cursor-pointer text-indigo-700">同一发件人的处理经验 · {mail.examples.length}</summary>
        {mail.examples.map(e => <div key={e.id} className="mt-1 break-words">
          <button className="text-left text-indigo-700 hover:underline" onClick={() => navigate('/?focus=' + e.id)}>
            {e.subject || '（无主题）'}
          </button> · {e.intent} · {e.needs_reply ? '需要回复' : '无需回复'} {e.note}
        </div>)}
      </details>}
    </div>
  )
}
