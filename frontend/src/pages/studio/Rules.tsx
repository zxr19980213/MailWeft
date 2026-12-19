import { useMutation } from '@tanstack/react-query'
import { ScanSearch, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useCategories } from '../../api/useMeta'
import {
  card,
  Failure,
  grid,
  heading,
  input,
  modelOf,
  note,
  original,
  primary,
  secondary,
  send,
  useRefresh,
  type Scope,
  type Spec,
} from './common'

const empty: Spec = {
  sender: '',
  subject: '',
  category: 'work',
  intent: '',
  importance: 'normal',
  needs_reply: false,
}
const levels: Record<string, string> = { low: '低', normal: '普通', high: '重要', critical: '紧急' }
const example = '把 @example.org 的周报归为工作，意图是进度汇报，重要，不用回复'
type Preview = {
  scanned: number
  matched: number
  protected: number
  examples: { id: number; subject: string; sender_email: string }[]
}

export default function Rules({ aid, home }: Scope) {
  const categories = useCategories()
  const [instruction, write] = useState('')
  const [spec, setSpec] = useState(empty)
  const refresh = useRefresh(aid)
  const preview = useMutation({ mutationFn: () => send<Preview>(aid, '/preview', spec) })
  const parse = useMutation({
    mutationFn: () => send<{ spec: Spec }>(aid, '/parse', { instruction, ...modelOf(home) }),
    onSuccess: ({ spec }) => {
      setSpec(spec)
      preview.reset()
    },
  })
  const save = useMutation({
    mutationFn: () => send(aid, '/rules', spec),
    onSuccess: () => {
      setSpec(empty)
      write('')
      preview.reset()
      parse.reset()
      return refresh()
    },
  })
  const change = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled?: boolean }) =>
      enabled === undefined
        ? send(aid, '/rules/' + id, undefined, 'DELETE')
        : send(aid, '/rules/' + id + '?enabled=' + enabled, undefined, 'PUT'),
    onSuccess: refresh,
  })
  const busy = parse.isPending || preview.isPending || save.isPending
  function edit(patch: Partial<Spec>) {
    setSpec({ ...spec, ...patch })
    preview.reset()
    save.reset()
    parse.reset()
  }
  const result = preview.data
  return (
    <div className={grid}>
      <section className={card + ' space-y-5'}>
        <div className="space-y-2">
          <h2 className={heading}>新邮件来了，怎么处理？</h2>
          <textarea
            aria-label="规则要求"
            maxLength={320}
            className={input}
            rows={3}
            disabled={busy}
            placeholder={example}
            value={instruction}
            onChange={(e) => {
              write(e.target.value)
              preview.reset()
              parse.reset()
              save.reset()
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button
              className={primary}
              disabled={busy || !home.model || instruction.trim().length < 2}
              onClick={() => {
                preview.reset()
                parse.mutate()
              }}
            >
              <Sparkles size={16} />
              {parse.isPending ? '解析中…' : '解析要求'}
            </button>
            <span className={note}>仅将上方要求和分类字典交给模型，也可直接手填。</span>
          </div>
          <Failure error={parse.error} />
        </div>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 border-t border-gray-100 pt-4 @xl:grid-cols-2">
          <div className="@xl:col-span-2">
            <h3 className={heading}>核对匹配条件</h3>
            <p className={note}>至少填写一项。两项都填时，必须同时满足。</p>
          </div>
          <label>
            发件人
            <input
              className={input + ' mt-1'}
              maxLength={254}
              value={spec.sender}
              placeholder="完整地址或 @域名"
              onChange={(e) => edit({ sender: e.target.value })}
            />
          </label>
          <label>
            主题包含
            <input
              className={input + ' mt-1'}
              maxLength={90}
              value={spec.subject}
              placeholder="连续的关键词"
              onChange={(e) => edit({ subject: e.target.value })}
            />
          </label>
          <label>
            分类
            <select
              className={input + ' mt-1'}
              value={spec.category}
              onChange={(e) => edit({ category: e.target.value })}
            >
              {categories.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            意图
            <input
              className={input + ' mt-1'}
              maxLength={32}
              value={spec.intent}
              placeholder="例如 进度汇报"
              onChange={(e) => edit({ intent: e.target.value })}
            />
          </label>
          <label>
            重要性
            <select
              className={input + ' mt-1'}
              value={spec.importance}
              onChange={(e) => edit({ importance: e.target.value })}
            >
              {Object.entries(levels).map(([key, value]) => (
                <option key={key} value={key}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 pt-4">
            <input
              type="checkbox"
              checked={spec.needs_reply}
              onChange={(e) => edit({ needs_reply: e.target.checked })}
            />
            标记为需要回复
          </label>
        </fieldset>
        <button
          className={secondary}
          disabled={busy || !spec.intent.trim() || !(spec.subject.trim() || spec.sender.trim())}
          onClick={() => preview.mutate()}
        >
          <ScanSearch size={16} />
          预览历史命中
        </button>
        <Failure error={preview.error || save.error} />
        {save.isSuccess && (
          <p role="status" className="text-indigo-700">
            已启用，将在新邮件同步时生效。
          </p>
        )}
        {result && (
          <div className="space-y-3 rounded-xl bg-indigo-50 p-4">
            <p className="font-medium text-indigo-900">
              最近 {result.scanned} 封中匹配 {result.matched} 封 · 跳过已纠正或名单保护 {result.protected} 封
            </p>
            {result.examples.map((m) => (
              <Link key={m.id} className="block truncate hover:underline" to={original(m.id)}>
                {m.subject} · {m.sender_email} ↗
              </Link>
            ))}
            <p className={note}>只影响此邮箱后续同步的新收件。不会改写旧邮件、移动、删除或发信。</p>
            <button className={primary} disabled={busy} onClick={() => save.mutate()}>
              确认并启用规则
            </button>
          </div>
        )}
      </section>
      <aside className={card + ' space-y-4'}>
        <h2 className={heading}>长期规则 · {home.rules.length}</h2>
        <p className={note}>发件人名单优先。多条规则同时命中时，采用最新启用中的一条。命中后在本地处理。</p>
        <Failure error={change.error} />
        {home.rules.map(({ id, spec: s, hits, enabled }) => (
          <article key={id} className="space-y-2 break-words border-t border-gray-100 pt-4">
            <div className={note}>
              #{id}　{enabled ? '已开启' : '已暂停'}　·　命中 {hits} 封
            </div>
            <p className="font-medium text-gray-900">
              {[s.sender, s.subject && '主题含「' + s.subject + '」'].filter(Boolean).join(' 且 ')}
            </p>
            <div>
              {categories.find((c) => c.key === s.category)?.label} · {s.intent} · {levels[s.importance]} ·{' '}
              {s.needs_reply ? '需回复' : '无需回复'}
            </div>
            <div className="flex gap-4">
              <button
                className="text-indigo-700"
                disabled={change.isPending}
                onClick={() => change.mutate({ id, enabled: !enabled })}
              >
                {enabled ? '暂停规则' : '恢复规则'}
              </button>
              <button
                className="text-gray-500"
                disabled={change.isPending}
                onClick={() => {
                  if (window.confirm('删除这条规则？已处理的邮件保持原样。')) change.mutate({ id })
                }}
              >
                删除规则
              </button>
            </div>
          </article>
        ))}
        {!home.rules.length && (
          <p className="rounded-xl bg-gray-50 p-4">
            还没有规则。试试把每周收到的进度汇报归到工作，减少不必要的回复提醒。
          </p>
        )}
      </aside>
    </div>
  )
}
