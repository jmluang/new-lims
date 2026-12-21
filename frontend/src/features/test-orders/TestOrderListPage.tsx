import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChevronDown, Download, Edit3, Eye, Loader2, Plus, Search, Send, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { PermissionGate } from '../../components/app/PermissionGate'
import { api } from '../../lib/api'
import { zhText } from '../../lib/zh'
import { showToast, updateToast } from '../../lib/toast'
import { Button, DataTable, EmptyState, ErrorNotice, Field, LoadingState, Modal, PageShell, PaginationControls, Panel, StatusBadge } from '../system/shared'
import { type ApiCollection, errorMessage, inputClass, localDateInputValue, paginationParams } from '../system/utils'
import { fetchMessageRecipients, pushTestOrderMessage, type MessageRecipient } from '../messages/messages'
import { TestOrderPrintButton } from './TestOrderPrintButton'

export type TestOrderStandardItem = {
  id: number
  item_no: string
  item_name: string
}

export type TestOrderStandard = {
  id: number
  standard_id?: number | null
  standard_code: string
  standard_name: string
  report_language?: string | null
  qualifications?: string[]
  requirement?: string | null
  items?: TestOrderStandardItem[]
  sort_order: number
}

export type TestOrderSample = {
  id: number
  sample_name: string
  specification?: string | null
  model?: string | null
  input_voltage?: string | null
  rated_current?: string | null
  power?: string | null
  rated_frequency?: string | null
  quantity_unit?: string | null
  status: 'pending' | 'partially_received' | 'received' | 'rejected' | 'cancelled'
  sample_condition?: 'good' | 'abnormal' | null
  sample_condition_note?: string | null
  quantity: number
  detail_content?: string | null
  remark?: string | null
  sort_order: number
}

export type TestOrder = {
  id: number
  order_no: string
  contract_no?: string | null
  order_date: string
  planned_end_date?: string | null
  urgency?: 'normal' | 'urgent' | 'critical' | null
  client_customer_id?: number | null
  client_company: string
  client_address?: string | null
  client_contact?: string | null
  client_phone?: string | null
  client_email?: string | null
  manufacturer_customer_id?: number | null
  manufacturer_company?: string | null
  manufacturer_address?: string | null
  manufacturer_contact?: string | null
  manufacturer_phone?: string | null
  manufacturer_email?: string | null
  maker_customer_id?: number | null
  maker_company?: string | null
  maker_address?: string | null
  maker_contact?: string | null
  maker_phone?: string | null
  maker_email?: string | null
  report_forms?: string[]
  delivery_method?: string | null
  outsourcing_option?: string | null
  sample_return?: 'return' | 'destroy' | null
  remark?: string | null
  sample_status: 'not_received' | 'partially_received' | 'received' | 'testing' | 'outsourced' | 'completed' | 'printed'
  address_lab_name?: string | null
  address_contact?: string | null
  address_detail?: string | null
  address_phone?: string | null
  shipping_notes?: string | null
  client_signature?: string | null
  client_sign_date?: string | null
  dept_confirm?: string | null
  dept_confirm_date?: string | null
  lab_confirm?: string | null
  lab_confirm_date?: string | null
  standards: TestOrderStandard[]
  samples: TestOrderSample[]
}

type TestOrderFilters = {
  search: string
  sample_status: string
  client_company: string
  order_date_from: string
  order_date_to: string
}

const emptyFilters: TestOrderFilters = {
  search: '',
  sample_status: '',
  client_company: '',
  order_date_from: '',
  order_date_to: '',
}

const sampleStatuses: TestOrder['sample_status'][] = ['not_received', 'partially_received', 'received', 'testing', 'outsourced', 'completed', 'printed']

function TestOrderSampleStatusSelect({ order, pending, onChange }: {
  order: TestOrder
  pending: boolean
  onChange: (status: TestOrder['sample_status']) => void
}) {
  return (
    <PermissionGate resource="test_orders" action="update" fallback={<StatusBadge status={order.sample_status} />}>
      <span className={`relative inline-flex shrink-0 items-center gap-1 rounded-md p-1 transition-colors focus-within:ring-2 focus-within:ring-emerald-500 ${pending ? 'opacity-60' : 'hover:bg-white/70'}`}>
        <StatusBadge status={order.sample_status} />
        {pending ? <Loader2 className="size-3.5 animate-spin text-slate-500" aria-hidden="true" /> : <ChevronDown className="size-3.5 text-slate-500" aria-hidden="true" />}
        <select
          aria-label={`${order.order_no} 样品状态`}
          aria-busy={pending}
          title={pending ? '正在保存样品状态' : '点击修改样品状态，选择后自动保存'}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait"
          value={order.sample_status}
          disabled={pending}
          onChange={event => onChange(event.target.value as TestOrder['sample_status'])}
        >
          {sampleStatuses.map(status => <option key={status} value={status}>{zhText(status)}</option>)}
        </select>
      </span>
    </PermissionGate>
  )
}

export function TestOrderListPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [filters, setFilters] = useState<TestOrderFilters>(emptyFilters)
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(100)
  const [notifyOrder, setNotifyOrder] = useState<TestOrder | null>(null)
  const [recipientUserId, setRecipientUserId] = useState('')
  const savingStatusIds = useRef(new Set<number>())
  const [pendingStatusIds, setPendingStatusIds] = useState(new Set<number>())
  const ordersQuery = useQuery({
    queryKey: ['test-orders', filters, page, perPage],
    queryFn: async () => {
      const response = await api.get<ApiCollection<TestOrder>>('/api/test-orders', { params: cleanParams({ ...filters, ...paginationParams(page, perPage) }) })

      return response.data
    },
  })
  const deleteOrder = useMutation({
    mutationFn: async (order: TestOrder) => {
      await api.delete(`/api/test-orders/${order.id}`)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['test-orders'] }),
  })
  const recipientsQuery = useQuery({
    queryKey: ['test-order-message-recipients'],
    queryFn: fetchMessageRecipients,
    enabled: notifyOrder !== null,
  })
  const pushMessage = useMutation({
    mutationFn: async (input: { orderId: number; recipientUserId: number }) => {
      await pushTestOrderMessage(input.orderId, input.recipientUserId)
    },
    onSuccess: async () => {
      setNotifyOrder(null)
      setRecipientUserId('')
      await queryClient.invalidateQueries({ queryKey: ['messages'] })
    },
  })
  const orders = ordersQuery.data?.data ?? []

  async function saveSampleStatus(order: TestOrder, status: TestOrder['sample_status']) {
    if (status === order.sample_status || savingStatusIds.current.has(order.id)) return
    savingStatusIds.current.add(order.id)
    setPendingStatusIds(new Set(savingStatusIds.current))
    const toastId = showToast({ variant: 'loading', title: '正在保存样品状态', description: order.order_no })
    try {
      const response = await api.put<{ data: TestOrder }>(`/api/test-orders/${order.id}`, { sample_status: status })
      const saved = response.data.data
      // Prevent an older list response from overwriting the confirmed status.
      await queryClient.cancelQueries({ queryKey: ['test-orders'] })
      queryClient.setQueriesData<ApiCollection<TestOrder>>({ queryKey: ['test-orders'] }, current => current ? {
        ...current,
        data: current.data.map(row => row.id === saved.id ? { ...row, sample_status: saved.sample_status } : row),
      } : current)
      queryClient.setQueryData(['test-order', saved.id], { data: saved })
      updateToast(toastId, { variant: 'success', title: '样品状态已保存', description: `${order.order_no} · ${zhText(saved.sample_status)}` })
      // Refresh failures must not be reported as a failed save after the server accepted it.
      await Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: ['test-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['test-order', saved.id], exact: true }),
        queryClient.invalidateQueries({ queryKey: ['test-order-history', saved.id], exact: true }),
      ])
    } catch (error) {
      updateToast(toastId, { variant: 'error', title: '样品状态保存失败', description: `${order.order_no} · ${errorMessage(error, '请稍后重试')}` })
    } finally {
      savingStatusIds.current.delete(order.id)
      setPendingStatusIds(new Set(savingStatusIds.current))
    }
  }

  async function exportOrders() {
    const response = await api.get<{ headers: string[]; data: Record<string, unknown>[] }>('/api/test-orders/export', {
      params: cleanParams(filters),
    })
    const blob = new Blob([JSON.stringify(response.data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')

    link.href = url
    link.download = `test-orders-${localDateInputValue()}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <PageShell
      title="Test Orders"
      description="Manage commission test orders, execution standards and expected sample rows."
      actions={
        <>
          <PermissionGate resource="test_orders" action="export">
            <Button variant="secondary" onClick={() => void exportOrders()}>
              <Download className="size-4" aria-hidden="true" />
              Export
            </Button>
          </PermissionGate>
          <PermissionGate resource="test_orders" action="create">
            <Button variant="primary" onClick={() => void navigate({ to: '/test-orders/new' })}>
              <Plus className="size-4" aria-hidden="true" />
              New test order
            </Button>
          </PermissionGate>
        </>
      }
    >
      <Panel title="Filters">
        <div className="grid gap-3 md:grid-cols-5">
          <Field label="Search">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" aria-hidden="true" />
              <input
                className={`${inputClass} pl-9`}
                value={filters.search}
                onChange={(event) => setFilters({ ...filters, search: event.target.value })}
                placeholder={zhText('order, contract, client') ?? undefined}
              />
            </div>
          </Field>
          <Field label="Sample status">
            <select className={inputClass} value={filters.sample_status} onChange={(event) => setFilters({ ...filters, sample_status: event.target.value })}>
              <option value="">{zhText('All')}</option>
              {['not_received', 'partially_received', 'received', 'testing', 'outsourced', 'completed', 'printed'].map((status) => (
                <option value={status} key={status}>
                  {zhText(status)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Client company">
            <input className={inputClass} value={filters.client_company} onChange={(event) => setFilters({ ...filters, client_company: event.target.value })} />
          </Field>
          <Field label="Order from">
            <input className={inputClass} type="date" value={filters.order_date_from} onChange={(event) => setFilters({ ...filters, order_date_from: event.target.value })} />
          </Field>
          <Field label="Order to">
            <input className={inputClass} type="date" value={filters.order_date_to} onChange={(event) => setFilters({ ...filters, order_date_to: event.target.value })} />
          </Field>
        </div>
      </Panel>

      {ordersQuery.isError ? <ErrorNotice error={ordersQuery.error} fallback="Unable to load test orders" /> : null}
      {deleteOrder.error ? <ErrorNotice error={deleteOrder.error} fallback="Unable to delete test order" /> : null}
      {ordersQuery.isPending ? <LoadingState label="Loading test orders" /> : null}
      {!ordersQuery.isPending && orders.length === 0 ? <EmptyState title="No test orders found" description="Adjust filters or create a new commission order." /> : null}
      {orders.length > 0 ? (
        <>
          <DataTable>
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Order no</th>
                <th className="px-3 py-2 font-medium">Contract no</th>
                <th className="px-3 py-2 font-medium">Client company</th>
                <th className="px-3 py-2 font-medium">Order test items</th>
                <th className="px-3 py-2 font-medium">Order date</th>
                <th className="w-px whitespace-nowrap px-3 py-2 font-medium">Sample status</th>
                <th className="px-3 py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {orders.map((order) => {
                const tone = testOrderRowTone(order)
                const testItems = testOrderTestItems(order)

                return (
                  <tr className={testOrderRowClass(tone)} data-tone={tone} key={order.id}>
                    <td className="px-3 py-3 text-sm font-medium text-slate-900">{order.order_no}</td>
                    <td className="px-3 py-3 text-sm text-slate-700">{order.contract_no ?? '-'}</td>
                    <td className="px-3 py-3 text-sm text-slate-700">{order.client_company}</td>
                    <td className="px-3 py-3 text-sm text-slate-700">
                      <TestOrderTestItemsCell items={testItems} />
                    </td>
                    <td className="px-3 py-3 text-sm text-slate-700">{order.order_date}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-sm text-slate-700">
                      <TestOrderSampleStatusSelect order={order} pending={pendingStatusIds.has(order.id)} onChange={status => void saveSampleStatus(order, status)} />
                    </td>
                    <td className="px-3 py-3">
                      <TestOrderActions order={order} onDelete={(target) => deleteOrder.mutate(target)} onNotify={startNotify} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </DataTable>
          <div className="space-y-3 md:hidden">
            {orders.map((order) => {
              const tone = testOrderRowTone(order)
              const testItems = testOrderTestItems(order)

              return (
                <article className={testOrderCardClass(tone)} data-tone={tone} key={order.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-slate-950">{order.order_no}</h2>
                      <p className="truncate text-xs text-slate-500">{order.client_company}</p>
                      <div className="mt-1 text-xs text-slate-500">
                        {zhText('Order test items')}：<TestOrderTestItemsCell items={testItems} compact />
                      </div>
                    </div>
                    <TestOrderSampleStatusSelect order={order} pending={pendingStatusIds.has(order.id)} onChange={status => void saveSampleStatus(order, status)} />
                  </div>
                  <div className="mt-3">
                    <TestOrderActions order={order} onDelete={(target) => deleteOrder.mutate(target)} onNotify={startNotify} />
                  </div>
                </article>
              )
            })}
          </div>
        </>
      ) : null}
      <PaginationControls
        meta={ordersQuery.data?.meta}
        page={page}
        perPage={perPage}
        onPageChange={setPage}
        onPerPageChange={(nextPerPage) => {
          setPerPage(nextPerPage)
          setPage(1)
        }}
      />
      <TestOrderNotifyModal
        error={pushMessage.error}
        isPending={pushMessage.isPending}
        onClose={() => {
          setNotifyOrder(null)
          setRecipientUserId('')
        }}
        onConfirm={() => confirmNotify()}
        order={notifyOrder}
        recipientUserId={recipientUserId}
        recipients={recipientsQuery.data ?? []}
        recipientsError={recipientsQuery.error}
        recipientsLoading={recipientsQuery.isPending}
        setRecipientUserId={setRecipientUserId}
      />
    </PageShell>
  )

  function startNotify(order: TestOrder) {
    setNotifyOrder(order)
    setRecipientUserId('')
  }

  function confirmNotify() {
    if (!notifyOrder || !recipientUserId) {
      return
    }

    pushMessage.mutate({ orderId: notifyOrder.id, recipientUserId: Number(recipientUserId) })
  }
}

function TestOrderActions({ order, onDelete, onNotify }: { order: TestOrder; onDelete: (order: TestOrder) => void; onNotify: (order: TestOrder) => void }) {
  const navigate = useNavigate()

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => void navigate({ to: '/test-orders/$testOrderId', params: { testOrderId: String(order.id) } })}>
        <Eye className="size-4" aria-hidden="true" />
        View
      </Button>
      <PermissionGate resource="test_orders" action="update">
        <Button variant="secondary" onClick={() => void navigate({ to: '/test-orders/$testOrderId/edit', params: { testOrderId: String(order.id) } })}>
          <Edit3 className="size-4" aria-hidden="true" />
          Edit
        </Button>
      </PermissionGate>
      <PermissionGate resource="test_orders" action="notify">
        <Button variant="secondary" onClick={() => onNotify(order)}>
          <Send className="size-4" aria-hidden="true" />
          推送消息
        </Button>
      </PermissionGate>
      <PermissionGate resource="test_orders" action="print">
        <TestOrderPrintButton order={order} />
      </PermissionGate>
      <PermissionGate resource="test_orders" action="delete">
        <Button variant="danger" onClick={() => onDelete(order)}>
          <Trash2 className="size-4" aria-hidden="true" />
          Delete
        </Button>
      </PermissionGate>
    </div>
  )
}

function TestOrderNotifyModal({
  error,
  isPending,
  onClose,
  onConfirm,
  order,
  recipientUserId,
  recipients,
  recipientsError,
  recipientsLoading,
  setRecipientUserId,
}: {
  error: unknown
  isPending: boolean
  onClose: () => void
  onConfirm: () => void
  order: TestOrder | null
  recipientUserId: string
  recipients: MessageRecipient[]
  recipientsError: unknown
  recipientsLoading: boolean
  setRecipientUserId: (value: string) => void
}) {
  return (
    <Modal open={order !== null} title={order ? `推送消息 - ${order.order_no}` : '推送消息'} description="提醒指定后台用户及时处理该委托试验单。" onClose={onClose}>
      <div className="space-y-4">
        {error ? <ErrorNotice error={error} fallback="推送消息失败" /> : null}
        {recipientsError ? <ErrorNotice error={recipientsError} fallback="无法加载后台用户" /> : null}
        <div className="rounded-md border border-emerald-900/10 bg-emerald-50/60 px-3 py-2 text-sm leading-6 text-emerald-900">
          消息内容：请及时处理委托试验单 {order?.order_no ?? ''}。
        </div>
        <Field label="接收用户">
          <select className={inputClass} value={recipientUserId} onChange={(event) => setRecipientUserId(event.target.value)} disabled={recipientsLoading || isPending}>
            <option value="">{recipientsLoading ? '正在加载用户' : '请选择接收用户'}</option>
            {recipients.map((recipient) => (
              <option value={recipient.id} key={recipient.id}>
                {recipient.name}（{recipient.email}）
              </option>
            ))}
          </select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={isPending}>
            取消
          </Button>
          <Button variant="primary" onClick={onConfirm} disabled={isPending || !recipientUserId}>
            确认推送
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function TestOrderTestItemsCell({ items, compact = false }: { items: string[]; compact?: boolean }) {
  if (items.length === 0) {
    return <>-</>
  }

  const visibleItems = items.slice(0, 2)
  const hiddenCount = items.length - visibleItems.length

  return (
    <span className={compact ? 'inline-flex max-w-full flex-col items-start gap-1 align-top' : 'flex w-48 max-w-[12rem] flex-col items-start gap-1'}>
      {visibleItems.map((item) => (
        <span
          className="block max-w-full truncate rounded-md border border-slate-200 bg-slate-100/80 px-2 py-0.5 text-xs font-medium text-slate-700"
          key={item}
          title={item}
        >
          {item}
        </span>
      ))}
      {hiddenCount > 0 ? (
        <span className="text-xs text-slate-500" title={items.slice(visibleItems.length).join('\n')}>
          还有 {hiddenCount} 个标准
        </span>
      ) : null}
    </span>
  )
}

export type TestOrderRowTone = 'danger' | 'warning' | 'default'

export function testOrderRowTone(
  order: Pick<TestOrder, 'planned_end_date' | 'sample_status'>,
  today = new Date(),
): TestOrderRowTone {
  if (order.sample_status === 'completed' || order.sample_status === 'printed') {
    return 'default'
  }

  if (!order.planned_end_date) {
    return 'default'
  }

  const tomorrowValue = localDateInputValue(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1))

  if (order.planned_end_date <= tomorrowValue) {
    return 'danger'
  }

  return 'default'
}

export function testOrderRowClass(tone: TestOrderRowTone) {
  if (tone === 'danger') {
    return 'bg-red-50 text-red-900 [&_td]:text-red-900 hover:bg-red-100/60'
  }

  if (tone === 'warning') {
    return 'bg-amber-50 text-amber-900 [&_td]:text-amber-900 hover:bg-amber-100/60'
  }

  return ''
}

export function testOrderCardClass(tone: TestOrderRowTone) {
  if (tone === 'danger') {
    return 'rounded-lg border border-red-200 bg-red-50 p-4 shadow-sm'
  }

  if (tone === 'warning') {
    return 'rounded-lg border border-amber-200 bg-amber-50 p-4 shadow-sm'
  }

  return 'rounded-lg border border-slate-200 bg-white p-4 shadow-sm'
}

export function testOrderTestItems(order: Pick<TestOrder, 'standards'>) {
  const seen = new Set<string>()
  const items: string[] = []

  order.standards.forEach((standard) => {
    const label = [standard.standard_code, standard.standard_name].filter(Boolean).join(' ').trim()
    if (!label || seen.has(label)) return
    seen.add(label)
    items.push(label)
  })

  return items
}

function cleanParams(filters: Record<string, string | number>) {
  return Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ''))
}
