import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StatusBadge } from '../../system/shared'

const testOrderStatusPalettes = {
  not_received: 'slate',
  partially_received: 'amber',
  received: 'sky',
  testing: 'indigo',
  outsourced: 'violet',
  completed: 'emerald',
  printed: 'teal',
} as const

describe('test order status badge', () => {
  it.each(Object.entries(testOrderStatusPalettes))('uses the %s workflow palette', (status, palette) => {
    const markup = renderToStaticMarkup(<StatusBadge status={status} />)

    expect(markup).toContain(`border-${palette}-200`)
    expect(markup).toContain(`bg-${palette}-`)
    expect(markup).toContain(`text-${palette}-700`)
  })

  it('labels every workflow status in Chinese', () => {
    const labels = {
      not_received: '未收样',
      partially_received: '部分收样',
      received: '已收样',
      testing: '检测中',
      outsourced: '委外检测',
      completed: '已完成',
      printed: '已打印',
    } as const

    for (const [status, label] of Object.entries(labels)) {
      expect(renderToStaticMarkup(<StatusBadge status={status} />)).toContain(label)
    }
  })

  it('gives every workflow status a distinct color', () => {
    expect(new Set(Object.values(testOrderStatusPalettes)).size).toBe(Object.keys(testOrderStatusPalettes).length)
  })
})
