import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Feather, Network, PanelsTopLeft, SunMedium, Workflow } from 'lucide-react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { usePageActive } from '../hooks/usePageActive'
import { input, ModelLabel, Pending, primary, useLocal, type Home } from './studio/common'
import Brief from './studio/Brief'
import Profile from './studio/Profile'
import Rules from './studio/Rules'
import Style from './studio/Style'

const tabs = [
  ['brief', '工作晨报', SunMedium, '从承诺、新回信和待办中挑出今天最值得关注的五件事。'],
  ['profile', '往来画像', Network, '按联系人或项目还原时间线，带着原文回顾决定和待办。'],
  ['rules', '自动规则', Workflow, '用一句话说明怎么处理新信，先拿历史邮件试一遍。'],
  ['style', '学习文风', Feather, '选几封自己写的邮件，提炼语气、结构和收尾习惯。'],
] as const

export default function StudioPage() {
  const active = usePageActive('/studio')
  return active ? <Workspace /> : null
}

function Workspace() {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.getAccounts })
  const list = accounts.data?.accounts || []
  const aid = Number(params.get('aid')) || list[0]?.id
  const tab = tabs.find((t) => t[0] === params.get('tab'))?.[0] || 'brief'
  function open(id: number, page: string) {
    setParams({ aid: String(id), tab: page })
  }
  return (
    <div className="@container h-full min-h-0 overflow-auto bg-slate-50 t-sm text-gray-700">
      <main className="mx-auto max-w-6xl space-y-5 p-4 @2xl:p-7">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-emerald-900 p-2.5 text-emerald-100">
              <PanelsTopLeft size={22} />
            </span>
            <div>
              <h1 className="t-lg font-semibold text-gray-950">智能工作台</h1>
              <p className="t-xs text-gray-500">按邮箱独立管理 · 仅生成建议，不自动发信</p>
            </div>
          </div>
          {!!list.length && (
            <select
              aria-label="工作台邮箱"
              className={input + ' max-w-64'}
              value={aid}
              onChange={(e) => open(Number(e.target.value), tab)}
            >
              {!list.some((a) => a.id === aid) && <option value={aid}>请选择邮箱</option>}
              {list.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email}
                </option>
              ))}
            </select>
          )}
        </header>
        {!accounts.data ? (
          <Pending error={accounts.error} />
        ) : !list.length ? (
          <div className="space-y-5">
            <div className="rounded-2xl bg-emerald-950 p-7 text-white">
              <h2 className="t-lg font-semibold">接入第一个邮箱，整理今天的工作</h2>
              <p className="mb-5 mt-2 text-emerald-100">
                连接后即可查看本地待办和往来。需要模型分析时，再为这个邮箱开启权限。
              </p>
              <Link className={primary} to="/settings">
                连接邮箱 <ArrowUpRight size={16} />
              </Link>
            </div>
            <section>
              <h2 className="font-medium text-gray-900">功能预览 · 以下截图使用虚构邮件和模拟模型</h2>
              <nav className="my-3 grid grid-cols-2 gap-2 @3xl:grid-cols-4">
                {tabs.map(([key, title, Icon]) => (
                  <button
                    key={key}
                    className={
                      'flex items-center justify-center gap-2 rounded-lg border p-3 ' +
                      (tab === key
                        ? 'border-indigo-300 bg-indigo-50 font-medium text-indigo-700'
                        : 'border-gray-200 bg-white')
                    }
                    aria-pressed={tab === key}
                    onClick={() => setParams({ tab: key })}
                  >
                    <Icon size={16} />
                    {title}
                  </button>
                ))}
              </nav>
              {tabs.map(
                ([key, title, , desc]) =>
                  key === tab && (
                    <figure key={key}>
                      <figcaption className="mb-4 text-gray-600">{desc}</figcaption>
                      <a
                        href={'/studio/preview-' + key + '.png'}
                        target="_blank"
                        rel="noreferrer"
                        title="打开大图"
                      >
                        <img
                          className="w-full cursor-zoom-in"
                          src={'/studio/preview-' + key + '.png'}
                          alt={title + '示例截图'}
                        />
                      </a>
                    </figure>
                  ),
              )}
            </section>
          </div>
        ) : !list.some((a) => a.id === aid) ? (
          <p>此邮箱已移除，请选择其他邮箱。</p>
        ) : (
          <>
            <nav className="flex gap-2 overflow-auto border-b border-gray-200">
              {tabs.map(([key, title, Icon]) => (
                <button
                  key={key}
                  aria-pressed={tab === key}
                  onClick={() => open(aid, key)}
                  className={
                    'flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-3 font-medium ' +
                    (tab === key
                      ? 'border-indigo-600 text-indigo-700'
                      : 'border-transparent text-gray-500 hover:text-gray-900')
                  }
                >
                  <Icon size={17} />
                  {title}
                </button>
              ))}
            </nav>
            <Panel key={aid + ':' + location.key} aid={aid} tab={tab} who={location.state?.who || ''} />
          </>
        )}
      </main>
    </div>
  )
}

function Panel({ aid, tab, who }: { aid: number; tab: string; who: string }) {
  const query = useLocal<Home>(aid, '')
  const home = query.data
  if (!home) return <Pending error={query.error} />
  const scope = { aid, home }
  return (
    <>
      <div className="t-xs text-gray-500">
        <ModelLabel {...home} />
      </div>
      {tab === 'profile' ? (
        <Profile {...scope} who={who} />
      ) : tab === 'style' ? (
        <Style {...scope} />
      ) : tab === 'rules' ? (
        <Rules {...scope} />
      ) : (
        <Brief {...scope} />
      )}
    </>
  )
}
