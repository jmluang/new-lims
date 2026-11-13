import { describe, expect, it } from 'vitest'
import { attachUploadedPhoto } from '../attachUploadedPhoto'

describe('attachUploadedPhoto', () => {
  it('keeps an upload that is still on the form', () => {
    const result = attachUploadedPhoto([
      { photos: [{ id: null, preview: 'blob:1', uploading: true }] },
    ], 'blob:1', 'photo-1')

    expect(result.attached).toBe(true)
    expect(result.samples[0].photos[0]).toEqual({ id: 'photo-1', preview: 'blob:1', uploading: false })
  })

  it('does not treat a removed upload as attached', () => {
    const result = attachUploadedPhoto([
      { photos: [] },
    ], 'blob:1', 'photo-1')

    expect(result.attached).toBe(false)
  })
})
