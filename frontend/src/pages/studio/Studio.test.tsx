import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { request } from '../../api/client'
import Rules from './Rules'
import Style from './Style'
import Brief from './Brief'
import Profile from './Profile'

vi.mock('../../api/client', () => ({ request: vi.fn() }))
vi.mock('../../api/useMeta', () => ({ useCategories: () => [{ key: 'work', label: '工作' }] }))
const api = vi.mocked(request)
const model = { endpoint: 'http://localhost/v1', model: 'test' }
const home = { ...model, rules: [], style: null }
const props = { aid: 8, home }
function mount(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}
afterEach(() => {
  cleanup()
  api.mockReset()
})

it('requires a fresh preview after the user changes a parsed rule', async () => {
  const spec = {
    subject: '周报',
    sender: '',
    intent: '进度汇报',
    needs_reply: false,
    importance: 'normal',
    category: 'work',
  }
  api.mockResolvedValueOnce({ spec }).mockResolvedValueOnce({ matched: 1, scanned: 5, protected: 0, examples: [] })
  const user = mount(<Rules {...props} />)
  await user.type(screen.getByLabelText('规则要求'), '周报是工作邮件')
  await user.click(screen.getByText('解析要求'))
  expect(await screen.findByDisplayValue('进度汇报')).toBeInTheDocument()
  await user.click(screen.getByText('预览历史命中'))
  expect(await screen.findByText('确认并启用规则')).toBeEnabled()
  await user.type(screen.getByLabelText('主题包含'), '告')
  expect(screen.queryByText('确认并启用规则')).toBeNull()
  expect(api.mock.calls.map((call) => call[0])).toEqual(['/api/studio/8/parse', '/api/studio/8/preview'])
})

it('only sends the selected sample references and waits for an edited approval', async () => {
  api
    .mockResolvedValueOnce({
      samples: ['a', 'b', 'c'].map((ref) => ({ ref, subject: ref, text: '样本' + ref, date: '' })),
    })
    .mockResolvedValueOnce({ text: '先写结论' })
    .mockResolvedValueOnce({ ok: true })
  const user = mount(<Style {...props} />)
  const choices = await screen.findAllByRole('checkbox')
  await user.click(choices[0])
  expect(screen.getByText('提炼写作习惯')).toBeDisabled()
  await user.click(choices[2])
  await user.click(screen.getByText('提炼写作习惯'))
  const candidate = await screen.findByDisplayValue('先写结论')
  expect(api).toHaveBeenCalledTimes(2)
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({ ...model, refs: ['a', 'c'] })
  await user.type(candidate, '，语气简洁')
  await user.click(screen.getByText('确认用于拟稿'))
  expect(api.mock.calls[2][0]).toBe('/api/studio/8/style')
  expect(JSON.parse(String(api.mock.calls[2][1]?.body))).toEqual({ text: '先写结论，语气简洁', enabled: true })
})

it('shows a paused schedule when the configured model changed', async () => {
  api.mockResolvedValueOnce({
    counts: { now: 0, later: 0, waiting: 0 },
    items: [],
    available: 0,
    schedule: { ...model, model: 'previous', morning: '09:00' },
  })
  mount(<Brief {...props} />)
  expect(await screen.findByText('重新确认开启')).toBeEnabled()
  expect(screen.getByText('生成 AI 晨报')).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(1)
})

it('opens an exact address from the reader without automatically invoking the model', async () => {
  api.mockImplementation(async (url) =>
    url.endsWith('directory')
      ? { people: [], projects: [] }
      : { messages: [], facts: [], participants: [], sent: 0 },
  )
  mount(<Profile {...props} who="lin@example.org" />)
  expect(await screen.findByText('lin@example.org')).toBeInTheDocument()
  expect(screen.getByText('梳理决定与待办')).toBeDisabled()
  expect(api.mock.calls.map((call) => call[0])).toEqual(['/api/studio/8/directory', '/api/studio/8/history'])
})
