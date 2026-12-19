import { useState } from 'react'
import { CalendarPlus, Download } from 'lucide-react'
import { Modal, toLocalInput } from './compose/ui'
import { privateTitle, reminderFile } from '../utils/reminder'

export default function CalendarReminder({ day, subject, close }: {
  day: string | null; subject: string; close: () => void
}) {
  const [title, rename] = useState(privateTitle)
  const [time, setTime] = useState(() => {
    const next = new Date(Date.now() + 60*60000)
    next.setMinutes(0,0,0)
    if (next.getTime() < Date.now()+11*60000) next.setHours(next.getHours()+1)
    return day && day + 'T09:00' > toLocalInput(next) ? day + 'T09:00' : toLocalInput(next)
  })
  const [error, fail] = useState('')
  function download() {
    const start = new Date(time)
    if (!Number.isFinite(start.getTime()) || toLocalInput(start) !== time || start.getTime() <= Date.now()+10*60000) {
      fail('请选择至少 11 分钟后的有效时间。')
      return
    }
    const link = document.createElement('a')
    link.download = 'MailWeft-' + time.slice(0,10) + '.ics'
    const url = URL.createObjectURL(new Blob([reminderFile(title,start)], {type:'text/calendar;charset=utf-8'}))
    link.href = url
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 30000)
    close()
  }
  const input = 'mt-1 block w-full rounded-lg border border-gray-200 px-3 py-2 focus:border-indigo-500'
  return <Modal title="导出日历提醒" onClose={close}>
    <form className="space-y-4 t-md" onSubmit={e => { e.preventDefault(); download() }}>
      <label className="block">日历标题
        <input required maxLength={180} className={input} value={title} onChange={e => rename(e.target.value)} />
      </label>
      <div className="flex gap-3 t-sm text-indigo-700">
        <button type="button" className="underline" onClick={() => rename(privateTitle)}>使用通用标题</button>
        {!!subject && <button type="button" className="underline" onClick={() => rename(subject.slice(0,180))}>填入当前事项标题</button>}
      </div>
      <label className="block">跟进时间（本机时区）
        <input type="datetime-local" required className={input} value={time} onChange={e => setTime(e.target.value)}/>
      </label>
      <p className="flex items-start gap-2 rounded-lg bg-indigo-50 p-3 t-sm text-indigo-800">
        <CalendarPlus size={17} className="shrink-0" />下载后用日历打开并确认导入。日程持续 15 分钟，建议提前 10 分钟提醒，实际提示取决于日历设置。
      </p>
      <p className="t-sm text-gray-500">只导出上面的标题和时间，不附正文或联系人。导入的日程可能同步至你的日历服务，后续调整雷达不会修改日历。</p>
      {error && <p role="alert" className="t-sm text-red-700">{error}</p>}
      <button className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white" disabled={!title.trim()}>
        <Download size={16}/>下载 .ics
      </button>
    </form>
  </Modal>
}
