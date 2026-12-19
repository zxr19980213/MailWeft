import { describe, expect, it } from 'vitest'
import { privateTitle, reminderFile } from './reminder'
import { after } from '../api/radar'

describe('Follow-up reminder', () => {
  it('exports UTC instants across midnight and a private display alarm', () => {
    const file = reminderFile('', new Date('2027-01-01T07:55:00+08:00'))
    expect(file).toContain('DTSTART:20261231T235500Z\r\nDTEND:20270101T001000Z')
    expect(file).toContain('SUMMARY:' + privateTitle)
    expect(file).toContain('TRIGGER:-PT10M')
    expect(file).not.toContain('ATTENDEE')
    expect(file).toMatch(/END:VCALENDAR\r\n$/)
  })
  it('escapes punctuation and prevents injected fields without cutting Chinese characters', () => {
    const file = reminderFile('访谈,校对;\\\r\nURL:demo' + '林溪'.repeat(36), new Date())
    expect(file).not.toContain('\r\nURL:')
    expect(file.replace(/\r\n /g,'')).toContain('访谈\\,校对\\;\\\\  URL:demo' + '林溪'.repeat(36))
    for (const line of file.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
  })
  it('uses calendar dates when deferring across month boundaries', () => {
    expect(after('2028-02-28',1)).toBe('2028-02-29')
    expect(after('2026-12-31',1)).toBe('2027-01-01')
  })
})
