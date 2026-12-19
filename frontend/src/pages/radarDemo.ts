// Examples exist only in component state. They never become email or draft IDs.
import { after, dayKey, type Board, type Entry, type Filters, type Plan } from '../api/radar'

export const sampleAccounts = [{id:-1, email:'studio@example.org'}, {id:-2, email:'home@example.org'}]

export function examples(): Entry[] {
  const today = dayKey()
  const create = (id: number, name: string, title: string, evidence: string, props: Partial<Entry>): Entry => ({
    kind:'mail', target:-id, eid:-id, account:sampleAccounts[0].email, account_id:-1,
    sender_name:name, sender_email:'team' + id + '@example.org', subject:title, title,
    folder:'INBOX', trackable:1, evidence, reason:'对方在等你确认', note:null,
    mode:null, bucket:'now', due:null, revisit:null, date:after(today,-id),
    draft_id:null, arrival:null, arrival_subject:null, arrival_sender:null, starred:0, importance:'', ...props,
  })
  return [
    create(1,'林溪','确认春季展览的最终展位','我们暂时保留了靠窗的两个展位，请在周五前确认位置和用电需求，方便我们安排布展。',{
      kind:'task', due:after(today,-1), subject:'春季展览 · 展位图与进场须知', reason:'向林溪确认展位和设备用电需求。',
      note:'对照新版平面图，和设计师确认投影位置。'}),
    create(2,'程宇','样书打样与印刷报价','报价按 500 册和 1,000 册分别核算，稍后把两版预算发给你。',{
      mode:'waiting', revisit:after(today,2), arrival:-10, arrival_sender:'yu@example.org', arrival_subject:'Re: 样书打样与印刷报价 · 两版预算已附上', reason:'核对两种印量的单价差异。'}),
    create(3,'唐宁','下一轮用户访谈时间','本周有两位受访者可以参加，周三上午和周四下午你更方便哪个时间？',{starred:1, reason:'唐宁需要你选择访谈场次。'}),
    create(4,'树影书店','签售活动 · 请确认同行人数','我们需要提前安排座位，请回复是否有朋友同行。',{account:sampleAccounts[1].email, account_id:-2}),
    create(5,'顾夏','独立出版工作坊邀请','期待你分享一下从构思到成书的过程，方便回复一下分享主题吗？',{}),
    create(6,'远山工作室','展厅灯光方案','请查收附件中的场地尺寸与配电图。',{bucket:'waiting',mode:'waiting',revisit:after(today,1),note:'没有进展就再问一次安装时间。'}),
    create(7,'沈舟','海报排版确认','再校对一轮英文版海报。',{bucket:'waiting',mode:'waiting',revisit:after(today,3)}),
    create(8,'叶青','整理读者反馈','下周的例会前汇总读者的建议。',{bucket:'later',kind:'task',due:after(today,4)}),
    create(9,'郁言','场地勘察记录','勘察总结已收到，谢谢。',{bucket:'done',mode:'done'}),
  ]
}

export function demoView(rows: Entry[], filters: Filters): Board {
  const counts = {now:0, waiting:0, later:0, done:0}
  const items = rows.filter(row => {
    if (filters.account_id && row.account_id !== filters.account_id) return false
    if (![row.title,row.sender_name,row.sender_email,row.reason,row.subject,row.note].join(' ').toLowerCase().includes(filters.search.trim().toLowerCase())) return false
    counts[row.bucket]++
    return row.bucket === filters.bucket
  })
  return { today:dayKey(), counts, items }
}

export function changeDemo(row: Entry, plan: Plan): Entry {
  if (plan.mode === 'reset') return examples().find(s => s.target === row.target)!
  return { ...row, bucket:plan.mode, mode:plan.mode, revisit:plan.revisit || null, arrival:null, note:plan.note ?? row.note }
}
