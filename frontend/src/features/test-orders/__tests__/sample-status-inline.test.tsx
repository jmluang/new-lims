// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearToasts, getToasts } from '../../../lib/toast'
import { TestOrderListPage, type TestOrder } from '../TestOrderListPage'

const state = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), allowed: true }))
vi.mock('../../../lib/api', () => ({ api: state }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../../auth/useCurrentUser', () => ({
  useEffectivePermissions: () => ({ data: { resources: { test_orders: { actions: { update: state.allowed }, fields: {} } } } }),
}))

const filters = { search: '', sample_status: '', client_company: '', order_date_from: '', order_date_to: '' }
const listKey = ['test-orders', filters, 1, 100]
const order: TestOrder = {
  id: 7, order_no: 'TO-7', order_date: '2026-12-21', client_company: '测试客户',
  sample_status: 'testing', planned_end_date: '2020-01-01', standards: [], samples: [],
}
let cleanup: (() => Promise<void>) | undefined
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  state.allowed = true
  state.get.mockReset()
  state.put.mockReset()
  clearToasts()
})
afterEach(async () => { await cleanup?.(); cleanup = undefined; clearToasts(); vi.unstubAllGlobals() })

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(listKey, { data: [order], meta: { total: 1, per_page: 100, current_page: 1 } })
  client.setQueryData(['test-order', 7], { data: order })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const settle = async (action: () => void = () => {}) => act(async () => { action(); await new Promise(resolve => setTimeout(resolve, 20)) })
  cleanup = async () => { await act(async () => root.unmount()); client.clear(); container.remove() }
  await settle(() => root.render(<QueryClientProvider client={client}><TestOrderListPage /></QueryClientProvider>))
  const selects = () => [...container.querySelectorAll<HTMLSelectElement>('select[aria-label="TO-7 样品状态"]')]
  return {
    client, container, selects, settle,
    change: async (value: string, index = 0) => {
      await settle(() => { const select = selects()[index]; select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })) })
      await settle()
    },
  }
}

describe('inline sample status', () => {
  it('provides all seven statuses in desktop and mobile views', async () => {
    const f = await mount()
    expect(f.selects()).toHaveLength(2)
    expect([...f.selects()[0].options].map(option => option.value)).toEqual(['not_received', 'partially_received', 'received', 'testing', 'outsourced', 'completed', 'printed'])
  })

  it.each([0, 1])('saves only sample_status from view %s and refreshes caches and row highlight', async index => {
    const saved = { ...order, sample_status: 'completed' }
    state.put.mockResolvedValue({ data: { data: saved } })
    state.get.mockResolvedValue({ data: { data: [saved], meta: { total: 1 } } })
    const f = await mount()
    expect(f.container.querySelector('tr[data-tone="danger"]')).not.toBeNull()
    await f.change('completed', index)
    expect(state.put).toHaveBeenCalledExactlyOnceWith('/api/test-orders/7', { sample_status: 'completed' })
    expect(f.selects().map(select => select.value)).toEqual(['completed', 'completed'])
    expect(f.client.getQueryData(['test-order', 7])).toEqual({ data: saved })
    expect(f.client.getQueryState(['test-order', 7])?.isInvalidated).toBe(true)
    expect(f.container.querySelector('tr[data-tone="danger"]')).toBeNull()
    expect(getToasts()).toMatchObject([{ variant: 'success', title: '样品状态已保存' }])
  })

  it('locks both controls for the same order while saving and ignores duplicate events', async () => {
    let complete!: (value: unknown) => void
    state.put.mockImplementation(() => new Promise(resolve => { complete = resolve }))
    const f = await mount()
    await f.change('received')
    expect(f.selects().every(select => select.disabled && select.getAttribute('aria-busy') === 'true')).toBe(true)
    expect(getToasts()[0].variant).toBe('loading')
    await f.change('completed', 1)
    expect(state.put).toHaveBeenCalledTimes(1)
    state.get.mockResolvedValue({ data: { data: [{ ...order, sample_status: 'received' }] } })
    await f.settle(() => complete({ data: { data: { ...order, sample_status: 'received' } } }))
    await f.settle()
    expect(f.selects().every(select => !select.disabled)).toBe(true)
  })

  it('keeps the old state on failure, reports the error and permits retry', async () => {
    state.put.mockRejectedValue({ response: { status: 403, data: { permission: 'test_orders.update' } } })
    const f = await mount()
    await f.change('received')
    expect(f.selects().map(select => select.value)).toEqual(['testing', 'testing'])
    expect(f.selects().every(select => !select.disabled)).toBe(true)
    expect(getToasts()[0]).toMatchObject({ variant: 'error', title: '样品状态保存失败' })
    expect(getToasts()[0].description).toContain('没有权限')
    expect(f.client.getQueryData(['test-order', 7])).toEqual({ data: order })
    state.put.mockResolvedValue({ data: { data: { ...order, sample_status: 'received' } } })
    state.get.mockResolvedValue({ data: { data: [{ ...order, sample_status: 'received' }] } })
    await f.change('received')
    expect(state.put).toHaveBeenCalledTimes(2)
    expect(f.selects()[0].value).toBe('received')
  })

  it('does not submit unchanged values', async () => {
    const f = await mount()
    await f.change('testing')
    expect(state.put).not.toHaveBeenCalled()
    expect(getToasts()).toHaveLength(0)
  })

  it('retains the confirmed save when the subsequent list refresh fails', async () => {
    state.put.mockResolvedValue({ data: { data: { ...order, sample_status: 'received' } } })
    state.get.mockRejectedValue(new Error('offline'))
    const f = await mount()
    await f.change('received')
    expect(getToasts()[0].variant).toBe('success')
    expect(f.selects()[0].value).toBe('received')
  })

  it('shows read-only badges without update permission', async () => {
    state.allowed = false
    const f = await mount()
    expect(f.selects()).toHaveLength(0)
    expect(f.container.textContent).toContain('检测中')
    expect(state.put).not.toHaveBeenCalled()
  })
})
