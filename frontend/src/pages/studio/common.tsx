import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { request } from '../../api/client'

export type Model = { endpoint: string; model: string }
export type Spec = {
  sender: string
  subject: string
  category: string
  intent: string
  importance: string
  needs_reply: boolean
}
export type Home = Model & {
  style: null | { text: string; enabled: number }
  rules: { id: number; spec: Spec; hits: number; enabled: boolean }[]
}
export type Scope = { aid: number; home: Home }
export function modelOf({ endpoint, model }: Model) {
  return { endpoint, model }
}
export function send<T = unknown>(aid: number, path: string, body?: unknown, method = 'POST') {
  return request<T>('/api/studio/' + aid + path, { method, body: JSON.stringify(body) })
}
export function useLocal<T>(aid: number, path: string, interval?: number) {
  return useQuery({
    queryKey: ['studio', aid, path],
    queryFn: () => request<T>('/api/studio/' + aid + path),
    gcTime: 0,
    refetchInterval: interval,
    refetchOnWindowFocus: path !== '/samples',
  })
}
export function useRefresh(aid: number, path = '') {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: ['studio', aid, path] })
}
export const card = 'min-w-0 rounded-2xl border border-gray-200 bg-white p-5'
export const input =
  'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 t-sm text-gray-800 focus:outline-indigo-500'
export const primary =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white t-sm hover:bg-indigo-700 disabled:opacity-45'
export const secondary =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 t-sm text-gray-700 hover:bg-gray-50 disabled:opacity-45'
export const note = 't-xs leading-relaxed text-gray-500'
export const heading = 't-md font-semibold text-gray-900'
export const grid = 'grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,1fr)_19rem] items-start'
export const original = (id: number) => '/?focus=' + id
export function Failure({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="my-2 rounded-lg bg-rose-50 p-3 t-sm text-rose-700">
      {error.message}
    </p>
  ) : null
}
export function Pending({ error }: { error: Error | null }) {
  return error ? <Failure error={error} /> : <div className={card + ' text-gray-500'}>正在读取本地记录…</div>
}
export function ModelLabel({ model, endpoint }: Model) {
  return model ? (
    <span className="break-all">
      模型 · {model}　{endpoint}
    </span>
  ) : (
    <Link className="underline" to="/settings">
      配置模型并允许 AI 读取此邮箱，解锁智能建议
    </Link>
  )
}
