// Local iCalendar file. Pass only the text explicitly chosen for the calendar.
function stamp(d: Date) {
  return d.toISOString().slice(0,19).replace(/[-:]/g,'') + 'Z'
}

function fold(line: string) {
  const encoder = new TextEncoder()
  let bytes = 0
  let text = ''
  for (const ch of line) {
    const len = encoder.encode(ch).length
    if (bytes + len > 75) {
      text += '\r\n '
      bytes = 1
    }
    text += ch
    bytes += len
  }
  return text
}

export const privateTitle = 'MailWeft · 查看跟进雷达'

export function reminderFile(title: string, start: Date) {
  const summary = (title.trim() || privateTitle).replace(/[\u0000-\u001f\u007f]/g,' ').replace(/[\\;,]/g, c => '\\' + c)
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MailWeft//Follow-up//ZH', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT', 'UID:' + crypto.randomUUID() + '@mailweft.local', 'DTSTAMP:' + stamp(new Date()),
    'DTSTART:' + stamp(start), 'DTEND:' + stamp(new Date(start.getTime() + 15*60000)),
    'SUMMARY:' + summary, 'TRANSP:TRANSPARENT', 'CLASS:PRIVATE',
    'BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', 'DESCRIPTION:' + privateTitle,
    'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n')
}
