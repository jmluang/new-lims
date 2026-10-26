// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Customer } from '../../customers/CustomerListPage'
import { CustomerCompanySearchInput } from '../CustomerCompanySearchInput'
import { TestOrderForm } from '../TestOrderForm'
import { TestOrderEntrustForm } from '../TestOrderEntrustForm'
import type { TestOrder } from '../TestOrderListPage'

const get = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/api', () => ({ api: { get } }))

const initial: Customer = { id: 1, name: '同名客户', address: '旧客户地址', status: 'active' }
const remote: Customer = {
  id: 151, name: '同名客户', credit_code: 'UNSEEN-CREDIT', address: '远端客户地址', status: 'active',
  default_contact: { id: 10, name: '远端联系人', phone: '13900001234', email: 'contact@example.test', is_default: true, status: 'active' },
  contacts: [{ id: 10, customer_id: 151, name: '远端联系人', phone: '13900001234', email: 'contact@example.test', is_default: true, status: 'active' }],
}
const response = (customers: Customer[] = [remote], hasMore = false) => ({ data: { data: customers, meta: { has_more: hasMore } } })
let container: HTMLDivElement
let root: Root
const selected = vi.fn()

function Search({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState('')
  return <CustomerCompanySearchInput prefix="client" value={value} customers={[initial]} className="input" disabled={disabled} onChange={(value, customer) => { setValue(value); selected(value, customer) }} />
}
async function settle(action?: () => void, milliseconds = 0) {
  await act(async () => { action?.(); await vi.advanceTimersByTimeAsync(milliseconds) })
}
async function render(node: ReactNode) { await settle(() => root.render(node)) }
function input(prefix = '委托单位') { return container.querySelector<HTMLInputElement>(`input[aria-label="搜索选择${prefix}"]`)! }
async function type(value: string, prefix?: string) {
  await settle(() => {
    const element = input(prefix)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  get.mockReset().mockResolvedValue(response())
  selected.mockReset()
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => {
  await settle(() => root.unmount())
  container.remove(); vi.useRealTimers(); vi.unstubAllGlobals()
})

describe('server-backed customer search', () => {
  it('debounces the server keyword and selects the full customer even outside initial options', async () => {
    await render(<Search />)
    await type(' UNSEEN-CREDIT ')
    await settle(undefined, 249)
    expect(get).not.toHaveBeenCalled()
    expect(container.textContent).toContain('正在搜索客户')
    await settle(undefined, 1)
    expect(get).toHaveBeenCalledWith('/api/test-orders/customer-options', expect.objectContaining({ params: { search: 'UNSEEN-CREDIT', limit: 20 } }))
    await settle(() => container.querySelector<HTMLButtonElement>('[role="option"]')!.click())
    expect(selected).toHaveBeenLastCalledWith(remote.name, remote)
    expect(input().value).toBe(remote.name)
    expect(input().getAttribute('aria-expanded')).toBe('false')
  })

  it('aborts previous queries and ignores late responses and cleared input', async () => {
    const pending: Array<{ resolve: (value: ReturnType<typeof response>) => void }> = []
    get.mockImplementation(() => new Promise((resolve) => pending.push({ resolve })))
    await render(<Search />)
    await type('old'); await settle(undefined, 250)
    const signal = get.mock.calls[0][1].signal as AbortSignal
    await type('new'); await settle(undefined, 250)
    expect(signal.aborted).toBe(true)
    await settle(() => pending[1].resolve(response([{ ...remote, name: '新结果' }])))
    await settle(() => pending[0].resolve(response([{ ...remote, name: '旧结果' }])))
    expect(container.textContent).toContain('新结果')
    expect(container.textContent).not.toContain('旧结果')
    await type(''); await settle(undefined, 300)
    expect(get).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain(initial.name)
    expect(container.textContent).not.toContain('新结果')
  })

  it('shows a retryable error instead of a false no-match result and indicates truncated matches', async () => {
    get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response([remote], true))
    await render(<Search />)
    await type('name'); await settle(undefined, 250)
    expect(container.textContent).toContain('客户搜索失败')
    expect(container.textContent).not.toContain('未找到匹配公司')
    await settle(() => [...container.querySelectorAll('button')].find((button) => button.textContent === '点击重试')!.click(), 250)
    expect(container.textContent).toContain(remote.name)
    expect(container.textContent).toContain('仅显示前 20 条')
  })

  it('does not fetch for an empty or disabled picker and does not submit during a pending search', async () => {
    await render(<Search />)
    await settle(() => input().focus(), 300)
    expect(get).not.toHaveBeenCalled()
    await type('pending')
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    await settle(() => input().dispatchEvent(event))
    expect(event.defaultPrevented).toBe(true)
    await render(<Search disabled />)
    await settle(undefined, 300)
    expect(get).not.toHaveBeenCalled()
    expect(input().getAttribute('aria-expanded')).toBe('false')
  })

  it.each(['委托单位', '制造商', '生产厂'])('fills the exact remote identity, address and contacts for %s', async (party) => {
    await render(<TestOrderForm customers={[initial]} standards={[]} submitting={false} error={null} onSubmit={async () => {}} onCancel={() => {}} />)
    await type('UNSEEN-CREDIT', party); await settle(undefined, 250)
    await settle(() => container.querySelector<HTMLButtonElement>('[role="option"]')!.click())
    const prefix = { 委托单位: 'client', 制造商: 'manufacturer', 生产厂: 'maker' }[party]!
    expect(container.querySelector<HTMLInputElement>(`input[name="${prefix}_address"]`)!.value).toBe(remote.address)
    expect(container.querySelector<HTMLInputElement>(`input[name="${prefix}_contact"]`)!.value).toBe('远端联系人')
    expect(container.querySelector<HTMLInputElement>(`input[name="${prefix}_phone"]`)!.value).toBe('13900001234')
    expect(container.querySelector<HTMLInputElement>(`input[name="${prefix}_email"]`)!.value).toBe('contact@example.test')
    const selectedMaster = [...container.querySelectorAll<HTMLSelectElement>('select')].find((select) => select.value === String(remote.id))
    expect(selectedMaster).toBeDefined()
    expect([...container.querySelectorAll('option')].some((option) => option.value === '远端联系人')).toBe(true)
  })

  it('uses the remote customer snapshot in detail edit mode without resolving a duplicate name locally', async () => {
    const order = { id: 7, order_no: 'TO-7', standards: [], samples: [], client_customer_id: 1, client_company: initial.name, client_address: initial.address } as unknown as TestOrder
    await render(<TestOrderEntrustForm order={order} customers={[initial]} editable submitting={false} error={null} onSubmit={async () => {}} />)
    await type('UNSEEN-CREDIT'); await settle(undefined, 250)
    await settle(() => container.querySelector<HTMLButtonElement>('[role="option"]')!.click())
    expect(container.querySelector<HTMLInputElement>('[aria-label="委托单位地址（由所选公司同步）"]')!.value).toBe(remote.address)
    expect(container.querySelector<HTMLInputElement>('input[name="client_contact"]')!.value).toBe('远端联系人')
  })
})
