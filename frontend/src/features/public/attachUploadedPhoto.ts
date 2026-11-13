export type SamplePhotoDraft = {
  id: string | null
  preview: string
  uploading: boolean
}

export function attachUploadedPhoto<T extends { photos: SamplePhotoDraft[] }>(
  samples: T[],
  preview: string,
  id: string,
): { samples: T[]; attached: boolean } {
  let attached = false
  const next = samples.map((row) => ({
    ...row,
    photos: row.photos.map((photo) => {
      if (photo.preview !== preview) {
        return photo
      }
      attached = true
      return { ...photo, id, uploading: false }
    }),
  })) as T[]

  return { samples: next, attached }
}
