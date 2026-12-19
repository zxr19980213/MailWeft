import { useMutation } from '@tanstack/react-query'
import { Feather } from 'lucide-react'
import { useState } from 'react'
import {
  card,
  Failure,
  grid,
  heading,
  input,
  modelOf,
  note,
  Pending,
  primary,
  secondary,
  send,
  useLocal,
  useRefresh,
  type Scope,
} from './common'

type Sample = { ref: string; text: string; date: string; subject: string }

export default function Style({ aid, home }: Scope) {
  const query = useLocal<{ samples: Sample[] }>(aid, '/samples')
  const [refs, select] = useState<string[]>([])
  const [draft, edit] = useState<string | null>(null)
  const current = home.style
  const refresh = useRefresh(aid)
  const learn = useMutation({
    mutationFn: () => send<{ text: string }>(aid, '/learn', { refs, ...modelOf(home) }),
    onSuccess: (result) => edit(result.text),
  })
  const change = useMutation({
    mutationFn: (payload: { text: string; enabled: boolean } | null) =>
      send(aid, '/style', payload || undefined, payload ? 'PUT' : 'DELETE'),
    onSuccess: () => {
      edit(null)
      learn.reset()
      return refresh()
    },
  })
  if (!query.data) return <Pending error={query.error} />
  const busy = learn.isPending || change.isPending
  const text = draft ?? current?.text ?? ''
  return (
    <div className={grid}>
      <section className={card}>
        <h2 className={heading}>挑选最像你写的邮件</h2>
        <p className="my-2">选择 2 至 10 封。只把勾选的下方正文片段交给模型，不包含邮件主题。</p>
        <p className={note}>已尝试去除引用、地址、链接和长数字。请逐封确认，避开机密信息、转发内容和代写稿。</p>
        <div className="my-4 flex flex-wrap items-center gap-3">
          <button
            className={primary}
            disabled={busy || !home.model || refs.length < 2}
            onClick={() => {
              change.reset()
              learn.mutate()
            }}
          >
            <Feather size={16} />
            {learn.isPending ? '正在提炼…' : '提炼写作习惯'}
          </button>
          <span className={note}>已选 {refs.length} / 10</span>
        </div>
        <Failure error={learn.error} />
        {query.data.samples.length < 2 && (
          <p className="my-3 rounded-xl bg-amber-50 p-3 text-amber-900">
            样本不足。请先同步「已发送」或在此邮箱手写并发出邮件。重复和过短的内容会被跳过。
          </p>
        )}
        <div className="max-h-[55vh] space-y-3 overflow-auto">
          {query.data.samples.map((s) => {
            const selected = refs.includes(s.ref)
            return (
              <label
                key={s.ref}
                className={
                  'flex cursor-pointer items-start gap-3 rounded-xl border p-4 ' +
                  (selected ? 'border-indigo-300 bg-indigo-50' : 'border-gray-200')
                }
              >
                <input
                  className="mt-1"
                  type="checkbox"
                  checked={selected}
                  disabled={busy || (!selected && refs.length >= 10)}
                  onChange={() => select(selected ? refs.filter((r) => r !== s.ref) : [...refs, s.ref])}
                />
                <div className="min-w-0 break-words">
                  <div className={note}>{s.date?.slice(0, 10)}</div>
                  <h3 className="my-1 font-medium text-gray-900">{s.subject || '无主题'}</h3>
                  <p className="whitespace-pre-wrap">{s.text}</p>
                </div>
              </label>
            )
          })}
        </div>
      </section>
      <section className={card + ' space-y-3'}>
        <h2 className={heading}>我的文风 · {current?.enabled ? '使用中' : current ? '已暂停' : '尚未启用'}</h2>
        <p className={note}>检查并编辑后，确认用于此邮箱的 AI 回复草稿。保留设置中的手写偏好。</p>
        {draft !== null && <p className="text-amber-800">待确认 · 尚未用于拟稿</p>}
        <textarea
          aria-label="文风指南"
          rows={10}
          className={input}
          maxLength={1200}
          disabled={busy}
          value={text}
          onChange={(e) => {
            edit(e.target.value)
            change.reset()
          }}
          placeholder="提炼的语气、结构、措辞和收尾习惯会显示在这里，也可以自己写。"
        />
        {draft !== null && current && (
          <details>
            <summary className="cursor-pointer text-gray-500">查看已保存版本</summary>
            <p className="whitespace-pre-wrap break-words">{current.text}</p>
          </details>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {draft !== null ? (
            <>
              <button
                className={primary}
                disabled={busy || !text.trim()}
                onClick={() => change.mutate({ text, enabled: true })}
              >
                确认用于拟稿
              </button>
              <button
                className={secondary}
                disabled={busy}
                onClick={() => {
                  edit(null)
                  learn.reset()
                }}
              >
                放弃修改
              </button>
            </>
          ) : (
            current && (
              <>
                <button
                  className={secondary}
                  disabled={busy}
                  onClick={() => change.mutate({ text, enabled: !current.enabled })}
                >
                  {current.enabled ? '暂停使用' : '恢复使用'}
                </button>
                <button
                  className="text-gray-500"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm('删除此邮箱已保存的文风？')) change.mutate(null)
                  }}
                >
                  删除文风
                </button>
              </>
            )
          )}
        </div>
        <Failure error={change.error} />
        {change.isSuccess && (
          <p className="text-indigo-700" role="status">
            文风设置已更新
          </p>
        )}
      </section>
    </div>
  )
}
