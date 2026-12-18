import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TestOrderListPage, testOrderTestItems, type TestOrder } from '../TestOrderListPage'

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

describe('test order list test items', () => {
  it('shows the standard library label for every execution standard', () => {
    const order = testOrder()

    expect(testOrderTestItems(order)).toEqual([
      'GB/T 7000.1-2023 灯具 第1部分',
      'GB/T 17743-2021 电磁兼容',
    ])
  })

  it('offers all seven sample statuses in the list filter', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(
      ['test-orders', { search: '', sample_status: '', client_company: '', order_date_from: '', order_date_to: '' }, 1, 100],
      { data: [], meta: { current_page: 1, per_page: 100, total: 0 } },
    )

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <TestOrderListPage />
      </QueryClientProvider>,
    )

    for (const label of ['未收样', '部分收样', '已收样', '检测中', '委外检测', '已完成', '已打印']) {
      expect(html).toContain(label)
    }
  })

  it('shows the test items column right after the client company', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(
      ['test-orders', { search: '', sample_status: '', client_company: '', order_date_from: '', order_date_to: '' }, 1, 100],
      { data: [testOrder()], meta: { current_page: 1, per_page: 100, total: 1 } },
    )

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <TestOrderListPage />
      </QueryClientProvider>,
    )

    expect(html).toContain('测试项目')
    expect(html).toContain('GB/T 7000.1-2023 灯具 第1部分')
    expect(html).toContain('GB/T 17743-2021 电磁兼容')
    expect(html).toContain('title="GB/T 7000.1-2023 灯具 第1部分"')
    expect(html).toContain('title="GB/T 17743-2021 电磁兼容"')
    expect(html).toContain('truncate')
    expect(html).toContain('bg-slate-100/80')
    expect(html).toContain('whitespace-nowrap')
    expect(html).not.toContain('接地电阻')
    expect(html).not.toContain('不应作为测试项目')
    expect(html.indexOf('委托单位')).toBeLessThan(html.indexOf('测试项目'))
    expect(html.indexOf('测试项目')).toBeLessThan(html.indexOf('委托日期'))
  })
})

function testOrder(): TestOrder {
  return {
    id: 7,
    order_no: 'TO-20260628',
    contract_no: 'C-20260628',
    order_date: '2026-06-28',
    planned_end_date: '2026-07-01',
    urgency: 'normal',
    client_company: '中山市委托单位',
    report_forms: [],
    sample_status: 'not_received',
    standards: [
      {
        id: 1,
        standard_id: 11,
        standard_code: 'GB/T 7000.1-2023',
        standard_name: '灯具 第1部分',
        requirement: '不应作为测试项目',
        items: [
          { id: 1, item_no: '1', item_name: '接地电阻' },
          { id: 2, item_no: '2', item_name: '绝缘电阻' },
        ],
        sort_order: 0,
      },
      {
        id: 2,
        standard_id: 12,
        standard_code: 'GB/T 17743-2021',
        standard_name: '电磁兼容',
        requirement: '也不应作为测试项目',
        items: [
          { id: 3, item_no: '1', item_name: '外观检查' },
          { id: 4, item_no: '2', item_name: '接地电阻' },
        ],
        sort_order: 1,
      },
    ],
    samples: [
      {
        id: 1,
        sample_name: 'LED路灯',
        model: 'MYM-300',
        quantity: 1,
        status: 'pending',
        detail_content: '外观检查\n接地电阻',
        sort_order: 0,
      },
    ],
  }
}
