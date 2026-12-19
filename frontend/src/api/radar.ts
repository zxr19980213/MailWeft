import { request } from './client'

export const buckets = { now: '现在处理', waiting: '等对方', later: '稍后处理', done: '已完成' }
export type Bucket = keyof typeof buckets
export type Plan = { mode: Bucket | 'reset'; revisit?: string; note?: string }
export type Follow = {
  account_id: number; mode: Bucket | null; revisit: string | null; note: string | null
  folder: string; trackable: number
}
export type Entry = Follow & {
  kind: 'mail' | 'task'; target: number; eid: number; account: string
  title: string; reason: string; evidence: string; subject: string; sender_name: string
  sender_email: string; due: string | null; date: string | null; bucket: Bucket
  draft_id: number | null; scheduled?: number; arrival: number | null; arrival_subject: string | null
  arrival_sender: string | null; starred: number; importance: string
}
export type Board = { today: string; counts: Record<Bucket, number>; items: Entry[] }
export type Filters = { bucket: Bucket; account_id: number | null; search: string; offset: number }
export const radar = {
  view: (filters: Filters) => request<Board>('/api/radar/view', { method: 'POST', body: JSON.stringify(filters) }),
  peek: (id: number) => request<Follow>('/api/radar/mail/' + id),
  save: (item: Pick<Entry, 'kind' | 'target' | 'account_id'>, plan: Plan) =>
    request('/api/radar/' + item.kind + '/' + item.target, {
      method: 'PUT', body: JSON.stringify({ account_id: item.account_id, ...plan }),
    }),
}

export function dayKey(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-')
}
export function after(today: string, days: number) {
  const date = new Date(today + 'T12:00:00')
  date.setDate(date.getDate() + days)
  return dayKey(date)
}
export function label(item: Entry, today: string) {
  if (item.bucket === 'done') return '已完成'
  if (item.arrival) return '收到回信'
  if (item.bucket !== 'now') return (item.revisit || item.due || '').slice(5).replace('-', '/') + ' 跟进'
  if (item.due && item.due < today) return '已逾期'
  if (item.due === today) return '今天截止'
  if (item.revisit && item.revisit <= today) return '该跟进了'
  if (item.starred || ['high','critical'].includes(item.importance)) return '重要'
  return item.kind === 'task' ? '承诺事项' : item.mode ? '主动跟进' : '待回复'
}
