import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TestOrderListPage, testOrderRowTone, type TestOrder } from '../TestOrderListPage'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
}))

vi.mock('../../auth/useCurrentUser', () => ({
  useEffectivePermissions: () => ({
    data: {
      resources: {
        test_orders: {
          actions: { print: false, update: false, delete: false, notify: false, export: false, create: false },
          fields: {},
        },
      },
    },
  }),
}))

vi.mock('../../../lib/api', () => ({
  api: { get: vi.fn(), delete: vi.fn() },
}))

const today = new Date(2026, 5, 28, 9, 0, 0)

describe('test order list end-date highlight', () => {
  it('marks orders overdue, due today or due tomorrow as danger', () => {
    expect(testOrderRowTone({ planned_end_date: '2026-06-27', sample_status: 'received' }, today)).toBe('danger')
    expect(testOrderRowTone({ planned_end_date: '2026-06-28', sample_status: 'testing' }, today)).toBe('danger')
    expect(testOrderRowTone({ planned_end_date: '2026-06-29', sample_status: 'testing' }, today)).toBe('danger')
    expect(testOrderRowTone({ planned_end_date: '2026-06-30', sample_status: 'testing' }, today)).toBe('default')
  })

  it('does not highlight completed or printed orders, or orders without a planned end date', () => {
    expect(testOrderRowTone({ planned_end_date: '2026-06-01', sample_status: 'completed' }, today)).toBe('default')
    expect(testOrderRowTone({ planned_end_date: '2026-06-01', sample_status: 'printed' }, today)).toBe('default')
    expect(testOrderRowTone({ planned_end_date: null, sample_status: 'testing' }, today)).toBe('default')
  })

  it('uses only the planned end date, not urgency', () => {
    expect(testOrderRowTone({ planned_end_date: '2026-07-10', sample_status: 'testing' }, today)).toBe('default')
  })

  it('renders overdue rows with the red background class', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const order = testOrder()
    queryClient.setQueryData(
      ['test-orders', { search: '', sample_status: '', client_company: '', order_date_from: '', order_date_to: '' }, 1, 100],
      { data: [order], meta: { current_page: 1, per_page: 100, total: 1 } },
    )

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <TestOrderListPage />
      </QueryClientProvider>,
    )

    expect(html).toContain('data-tone="danger"')
    expect(html).toContain('bg-red-50')
  })
})

function testOrder(): TestOrder {
  return {
    id: 7,
    order_no: 'TO-20260628',
    contract_no: 'C-20260628',
    order_date: '2026-06-20',
    planned_end_date: '2020-01-01',
    urgency: 'normal',
    client_company: '中山市委托单位',
    report_forms: [],
    sample_status: 'testing',
    standards: [],
    samples: [],
  }
}
