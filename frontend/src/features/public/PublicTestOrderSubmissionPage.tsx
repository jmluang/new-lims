import { useMutation } from '@tanstack/react-query'
import { Camera, CheckCircle2, Loader2, Plus, Send, Trash2 } from 'lucide-react'
import { useRef, useState, type PointerEvent } from 'react'
import { api } from '../../lib/api'
import { Button, ErrorNotice, Field } from '../system/shared'
import { inputClass } from '../system/utils'

type SamplePhoto = {
  id: string | null
  preview: string
  uploading: boolean
}

type SampleRow = {
  sample_name: string
  specification: string
  model: string
  input_voltage: string
  power: string
  photos: SamplePhoto[]
}

type SubmissionResult = {
  id: number
  submission_no: string
  client_company: string
  samples_count: number
  status: string
}

const emptySample: SampleRow = {
  sample_name: '',
  specification: '',
  model: '',
  input_voltage: '',
  power: '',
  photos: [],
}

const maxSamplePhotos = 10
const maxSamplePhotoBytes = 10 * 1024 * 1024

const compactInputClass = inputClass.replace('h-9', 'h-8').replace('text-sm', 'text-sm')

export function PublicTestOrderSubmissionPage() {
  const [clientCompany, setClientCompany] = useState('')
  const [clientAddress, setClientAddress] = useState('')
  const [manufacturerCompany, setManufacturerCompany] = useState('')
  const [manufacturerAddress, setManufacturerAddress] = useState('')
  const [clientPhone, setClientPhone] = useState('')
  const [clientContact, setClientContact] = useState('')
  const [signature, setSignature] = useState<Blob | null>(null)
  const [signatureError, setSignatureError] = useState('')
  const [photoError, setPhotoError] = useState('')
  const [samples, setSamples] = useState<SampleRow[]>([{ ...emptySample }])
  const [result, setResult] = useState<SubmissionResult | null>(null)

  const submit = useMutation({
    mutationFn: async () => {
      const form = new FormData()
      form.append('client_company', clientCompany)
      form.append('client_address', clientAddress)
      form.append('manufacturer_company', manufacturerCompany)
      form.append('manufacturer_address', manufacturerAddress)
      form.append('client_contact', clientContact)
      form.append('client_phone', clientPhone)
      if (signature) {
        form.append('confirmation_signature', signature, 'signature.png')
      }
      samples.forEach((sample, index) => {
        form.append(`samples[${index}][sample_name]`, sample.sample_name)
        form.append(`samples[${index}][specification]`, sample.specification)
        form.append(`samples[${index}][model]`, sample.model)
        form.append(`samples[${index}][input_voltage]`, sample.input_voltage)
        form.append(`samples[${index}][power]`, sample.power)
        sample.photos.forEach((photo, photoIndex) => {
          if (photo.id) {
            form.append(`samples[${index}][photo_ids][${photoIndex}]`, photo.id)
          }
        })
      })
      const response = await api.post<{ data: SubmissionResult }>('/api/public/test-order-submissions', form)

      return response.data.data
    },
    onSuccess: (data) => setResult(data),
  })

  function updateSample(index: number, patch: Partial<SampleRow>) {
    setSamples((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)))
  }

  async function addSamplePhotos(index: number, files: File[]) {
    const currentCount = samples[index]?.photos.length ?? 0
    const accepted: Array<{ file: File; preview: string }> = []
    let error = ''
    files.forEach((file) => {
      if (currentCount + accepted.length >= maxSamplePhotos) {
        error = '每个样品最多 10 张照片'
        return
      }
      if (file.size > maxSamplePhotoBytes) {
        error = '每张照片不能超过 10MB'
        return
      }
      accepted.push({ file, preview: URL.createObjectURL(file) })
    })
    setPhotoError(error)
    if (accepted.length === 0) {
      return
    }
    setSamples((current) => current.map((row, rowIndex) => (
      rowIndex === index
        ? { ...row, photos: [...row.photos, ...accepted.map(({ preview }) => ({ id: null, preview, uploading: true }))] }
        : row
    )))
    await Promise.all(accepted.map(async ({ file, preview }) => {
      const form = new FormData()
      form.append('photo', file)
      try {
        const response = await api.post<{ data: { id: string } }>('/api/public/test-order-submissions/photos', form)
        const id = response.data.data.id
        let attached = false
        setSamples((current) => current.map((row) => ({
          ...row,
          photos: row.photos.map((photo) => {
            if (photo.preview !== preview) {
              return photo
            }
            attached = true
            return { ...photo, id, uploading: false }
          }),
        })))
        if (!attached) {
          await api.delete(`/api/public/test-order-submissions/photos/${id}`)
        }
      } catch {
        setPhotoError('照片上传失败，请重试')
        setSamples((current) => current.map((row) => ({
          ...row,
          photos: row.photos.filter((photo) => photo.preview !== preview),
        })))
        URL.revokeObjectURL(preview)
      }
    }))
  }

  function discardPhoto(photo: SamplePhoto) {
    URL.revokeObjectURL(photo.preview)
    if (photo.id) {
      void api.delete(`/api/public/test-order-submissions/photos/${photo.id}`)
    }
  }

  function removeSamplePhoto(index: number, photoIndex: number) {
    setSamples((current) => current.map((row, rowIndex) => {
      if (rowIndex !== index) {
        return row
      }
      const removed = row.photos[photoIndex]
      if (removed) {
        discardPhoto(removed)
      }

      return { ...row, photos: row.photos.filter((_, currentIndex) => currentIndex !== photoIndex) }
    }))
  }

  function removeSample(index: number) {
    setSamples((current) => current.filter((row, rowIndex) => {
      if (rowIndex === index) {
        row.photos.forEach(discardPhoto)
        return false
      }

      return true
    }))
  }

  if (result) {
    return (
      <main className="min-h-screen bg-gradient-to-b from-emerald-50 via-white to-white px-4 py-8 text-slate-900 sm:px-6 lg:px-8">
        <section className="mx-auto max-w-xl rounded-2xl border border-emerald-100 bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="size-8" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-2xl font-semibold">资料提交成功</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">我们已收到您的委托资料，工作人员会尽快处理。</p>
          <div className="mt-5 rounded-xl bg-slate-50 p-4 text-left text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-slate-500">提交编号</span>
              <span className="font-medium text-slate-900">{result.submission_no}</span>
            </div>
            <div className="mt-2 flex justify-between gap-4">
              <span className="text-slate-500">委托方</span>
              <span className="font-medium text-slate-900">{result.client_company}</span>
            </div>
            <div className="mt-2 flex justify-between gap-4">
              <span className="text-slate-500">样品数量</span>
              <span className="font-medium text-slate-900">{result.samples_count}</span>
            </div>
          </div>
          <Button className="mt-6 w-full" variant="primary" onClick={() => window.location.reload()}>
            继续填写
          </Button>
        </section>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-gradient-to-b from-emerald-50 via-white to-white px-3 py-3 text-slate-900 sm:px-6 sm:py-5 lg:px-8">
      <form
        className="mx-auto max-w-3xl space-y-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (!signature) {
            setSignatureError('请签字确认')
            return
          }
          if (samples.some((sample) => sample.photos.some((photo) => photo.uploading))) {
            setPhotoError('照片还在上传，请稍候')
            return
          }
          setSignatureError('')
          setPhotoError('')
          submit.mutate()
        }}
      >
        <header className="rounded-xl bg-emerald-700 px-4 py-4 text-white shadow-sm sm:px-6 sm:py-5">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-emerald-100">LIMS 委托资料</p>
          <h1 className="mt-1 text-xl font-semibold sm:text-2xl">客户资料填写</h1>
        </header>

        {submit.error ? <ErrorNotice error={submit.error} fallback="资料提交失败" /> : null}

        <section className="relative rounded-xl border border-emerald-100 bg-white p-3 shadow-sm sm:p-4">
          <div className="grid grid-cols-1 gap-2 sm:gap-3">
            <Field label="联系电话">
              <input className={compactInputClass} inputMode="tel" value={clientPhone} onChange={(event) => setClientPhone(event.target.value)} placeholder="请优先填写" required />
            </Field>
            <Field label="联系人">
              <input className={compactInputClass} value={clientContact} onChange={(event) => setClientContact(event.target.value)} placeholder="联系人姓名" />
            </Field>
            <Field label="公司名称">
              <input className={compactInputClass} value={clientCompany} onChange={(event) => setClientCompany(event.target.value)} required />
            </Field>
            <Field label="公司地址">
              <input className={compactInputClass} value={clientAddress} onChange={(event) => setClientAddress(event.target.value)} />
            </Field>
            <Field label="制造商名称">
              <input className={compactInputClass} value={manufacturerCompany} onChange={(event) => setManufacturerCompany(event.target.value)} />
            </Field>
            <Field label="制造商地址">
              <input className={compactInputClass} value={manufacturerAddress} onChange={(event) => setManufacturerAddress(event.target.value)} />
            </Field>
          </div>
        </section>

        <section className="rounded-xl border border-emerald-100 bg-white p-3 shadow-sm sm:p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">样品信息</h2>
            </div>
            <Button className="h-8 px-2.5" variant="secondary" onClick={() => setSamples((current) => (current.length >= 20 ? current : [...current, { ...emptySample }]))} disabled={samples.length >= 20}>
              <Plus className="size-4" aria-hidden="true" />
              添加
            </Button>
          </div>

          <div className="space-y-2.5">
            {samples.map((sample, index) => (
              <article className="rounded-lg border border-slate-200 bg-slate-50/70 p-3" key={index}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-slate-900">样品 #{index + 1}</h3>
                  <Button className="h-8 px-2.5" variant="ghost" onClick={() => removeSample(index)} disabled={samples.length === 1}>
                    <Trash2 className="size-4" aria-hidden="true" />
                    删除
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-3">
                  <Field label="样品名称" className="col-span-2 sm:col-span-1">
                    <input className={compactInputClass} value={sample.sample_name} onChange={(event) => updateSample(index, { sample_name: event.target.value })} required />
                  </Field>
                  <Field label="规格">
                    <input className={compactInputClass} value={sample.specification} onChange={(event) => updateSample(index, { specification: event.target.value })} />
                  </Field>
                  <Field label="型号">
                    <input className={compactInputClass} value={sample.model} onChange={(event) => updateSample(index, { model: event.target.value })} />
                  </Field>
                  <Field label="输入电压">
                    <input className={compactInputClass} value={sample.input_voltage} onChange={(event) => updateSample(index, { input_voltage: event.target.value })} placeholder="如 220V" />
                  </Field>
                  <Field label="功率">
                    <input className={compactInputClass} value={sample.power} onChange={(event) => updateSample(index, { power: event.target.value })} placeholder="如 60W" />
                  </Field>
                  <Field label="样品照片" className="col-span-2 sm:col-span-5">
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-700">
                          <Camera className="size-4" aria-hidden="true" />
                          拍照上传
                          <input
                            accept="image/*"
                            capture="environment"
                            className="sr-only"
                            multiple
                            type="file"
                            onChange={(event) => {
                              addSamplePhotos(index, [...(event.target.files ?? [])])
                              event.target.value = ''
                            }}
                          />
                        </label>
                        <span className="text-xs text-slate-500">{sample.photos.length}/10，每张 10MB</span>
                      </div>
                      {sample.photos.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {sample.photos.map((photo, photoIndex) => (
                            <div className="relative" key={photo.preview}>
                              <img alt={`样品 ${index + 1} 照片 ${photoIndex + 1}`} className="h-12 w-12 rounded object-cover" src={photo.preview} />
                              {photo.uploading ? <span className="absolute inset-0 flex items-center justify-center rounded bg-white/70 text-[10px] text-slate-600">上传中</span> : null}
                              <button className="absolute -right-1 -top-1 rounded bg-white px-1 text-[10px] text-slate-500 shadow" type="button" onClick={() => removeSamplePhoto(index, photoIndex)}>移除</button>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </Field>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-emerald-100 bg-white p-3 shadow-sm sm:p-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold">委托确认</h2>
            <span className="text-xs text-slate-500">签字</span>
          </div>
          <p className="mb-2 text-sm text-slate-600">确认上述资料正确无误。</p>
          <SignaturePad onChange={setSignature} />
          {signatureError ? <p className="mt-2 text-sm text-red-600">{signatureError}</p> : null}
          {photoError ? <p className="mt-2 text-sm text-red-600">{photoError}</p> : null}
        </section>

        <div className="pt-1">
          <Button className="h-10 w-full text-base sm:w-auto sm:px-6" variant="primary" type="submit" disabled={submit.isPending}>
            {submit.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
            提交资料
          </Button>
        </div>
      </form>
    </main>
  )
}

function SignaturePad({ onChange }: { onChange: (blob: Blob | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const dirty = useRef(false)

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current
    if (!canvas) {
      return { x: 0, y: 0 }
    }
    const rect = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
    }
  }

  function exportSignature() {
    const canvas = canvasRef.current
    if (!canvas || !dirty.current) {
      onChange(null)
      return
    }
    canvas.toBlob((blob) => onChange(blob), 'image/png')
  }

  return (
    <div>
      <canvas
        ref={canvasRef}
        width={900}
        height={220}
        className="h-28 w-full touch-none rounded-lg border border-slate-300 bg-white"
        onPointerDown={(event) => {
          const canvas = canvasRef.current
          const context = canvas?.getContext('2d')
          if (!canvas || !context) {
            return
          }
          drawing.current = true
          const start = point(event)
          context.beginPath()
          context.moveTo(start.x, start.y)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (!drawing.current) {
            return
          }
          const context = canvasRef.current?.getContext('2d')
          if (!context) {
            return
          }
          const next = point(event)
          context.lineWidth = 3
          context.lineCap = 'round'
          context.strokeStyle = '#0f172a'
          context.lineTo(next.x, next.y)
          context.stroke()
          dirty.current = true
        }}
        onPointerUp={() => {
          drawing.current = false
          exportSignature()
        }}
        onPointerCancel={() => {
          drawing.current = false
          exportSignature()
        }}
      />
      <button
        className="mt-2 text-sm text-slate-500"
        type="button"
        onClick={() => {
          const canvas = canvasRef.current
          const context = canvas?.getContext('2d')
          if (!canvas || !context) {
            return
          }
          context.clearRect(0, 0, canvas.width, canvas.height)
          dirty.current = false
          onChange(null)
        }}
      >
        清除签字
      </button>
    </div>
  )
}
