import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ImagePlus, Loader2, X } from 'lucide-react'
import { api, type ModelImageCapability } from '@/lib/api'
import { ACCEPTED_IMAGE_TYPES, imageFilesFrom, prepareImage } from '@/lib/image-attachments'

export interface PendingImage {
  localId: string
  previewUrl: string
  status: 'uploading' | 'ready' | 'error'
  id?: string
  error?: string
}

const MAX_IMAGES_PER_MESSAGE = 8

export function modelCapabilityKey(storyId: string, role: string) {
  return ['model-capabilities', storyId, role] as const
}

/**
 * Paste / drop / pick images into a composer. Each image is uploaded as soon
 * as it lands so sending is instant; `readyIds` are the attachment ids to send.
 */
export function useImageAttachments({ storyId, role }: { storyId: string; role: string }) {
  const queryClient = useQueryClient()
  const [items, setItems] = useState<PendingImage[]>([])
  const urlsRef = useRef(new Set<string>())

  const { data: capability } = useQuery({
    queryKey: modelCapabilityKey(storyId, role),
    queryFn: () => api.attachments.capabilities(storyId, role),
    staleTime: 30_000,
    retry: false,
  })

  useEffect(() => {
    const urls = urlsRef.current
    return () => {
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
    }
  }, [])

  const countRef = useRef(0)
  countRef.current = items.length

  const addFiles = useCallback((files: File[]) => {
    const room = Math.max(0, MAX_IMAGES_PER_MESSAGE - countRef.current)
    const accepted = files.slice(0, room)
    if (accepted.length === 0) return
    countRef.current += accepted.length

    const fresh: PendingImage[] = accepted.map(file => {
      const previewUrl = URL.createObjectURL(file)
      urlsRef.current.add(previewUrl)
      return {
        localId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        previewUrl,
        status: 'uploading',
      }
    })
    setItems(current => [...current, ...fresh])

    fresh.forEach((item, i) => {
      void (async () => {
        try {
          const dataUrl = await prepareImage(accepted[i])
          const uploaded = await api.attachments.upload(storyId, dataUrl)
          setItems(list => list.map(it => it.localId === item.localId ? { ...it, status: 'ready', id: uploaded.id } : it))
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Upload failed'
          setItems(list => list.map(it => it.localId === item.localId ? { ...it, status: 'error', error: message } : it))
        }
      })()
    })
  }, [storyId])

  /** Paste handler for a textarea. Only intercepts when the clipboard holds images. */
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const files = imageFilesFrom(e.clipboardData)
    if (files.length === 0) return
    // Keep any text that came along with the image (e.g. copied from a web page).
    if (!e.clipboardData.getData('text/plain')) e.preventDefault()
    addFiles(files)
  }, [addFiles])

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (Array.from(e.dataTransfer.items ?? []).some(i => i.kind === 'file' && i.type.startsWith('image/'))) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    const files = imageFilesFrom(e.dataTransfer)
    if (files.length === 0) return
    e.preventDefault()
    addFiles(files)
  }, [addFiles])

  const remove = useCallback((localId: string) => {
    setItems(list => {
      const target = list.find(it => it.localId === localId)
      if (target) {
        URL.revokeObjectURL(target.previewUrl)
        urlsRef.current.delete(target.previewUrl)
      }
      return list.filter(it => it.localId !== localId)
    })
  }, [])

  /** Empties the tray after a send. */
  const clear = useCallback(() => {
    setItems(list => {
      for (const it of list) {
        URL.revokeObjectURL(it.previewUrl)
        urlsRef.current.delete(it.previewUrl)
      }
      return []
    })
  }, [])

  const allowImages = useCallback(async () => {
    if (!capability?.providerId) return
    await api.config.setModelImageSupport(capability.providerId, capability.modelId, true)
    await queryClient.invalidateQueries({ queryKey: ['model-capabilities', storyId] })
  }, [capability, queryClient, storyId])

  return {
    items,
    readyIds: items.filter(it => it.status === 'ready' && it.id).map(it => it.id!),
    isUploading: items.some(it => it.status === 'uploading'),
    hasImages: items.length > 0,
    capability,
    addFiles,
    handlePaste,
    handleDragOver,
    handleDrop,
    remove,
    clear,
    allowImages,
  }
}

export type ImageAttachments = ReturnType<typeof useImageAttachments>

/** Thumbnails waiting to be sent, plus a quiet note when the model can't see them. */
export function AttachmentTray({ attachments, className = '' }: { attachments: ImageAttachments; className?: string }) {
  const { items, capability, remove, allowImages } = attachments
  const [allowing, setAllowing] = useState(false)
  if (items.length === 0) return null
  const blind = capability && !capability.images

  return (
    <div className={`space-y-1.5 ${className}`} data-component-id="attachment-tray">
      <div className="flex flex-wrap gap-1.5">
        {items.map(it => (
          <div
            key={it.localId}
            className="group relative size-12 shrink-0 overflow-hidden rounded-sm border border-border/50 bg-muted/30"
            title={it.error ?? undefined}
          >
            <img src={it.previewUrl} alt="" className={`size-full object-cover ${it.status !== 'ready' ? 'opacity-50' : ''}`} />
            {it.status === 'uploading' && (
              <Loader2 className="absolute inset-0 m-auto size-3.5 animate-spin text-foreground/70" />
            )}
            {it.status === 'error' && (
              <span className="absolute inset-x-0 bottom-0 bg-destructive/80 px-0.5 text-center text-[0.5rem] leading-tight text-destructive-foreground">
                failed
              </span>
            )}
            <button
              type="button"
              onClick={() => remove(it.localId)}
              aria-label="Remove image"
              className="absolute right-0.5 top-0.5 flex size-4 items-center justify-center rounded-full bg-background/85 text-foreground/70 opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
            >
              <X className="size-2.5" />
            </button>
          </div>
        ))}
      </div>
      {blind && (
        <p className="text-[0.625rem] italic leading-snug text-muted-foreground">
          <span className="font-mono not-italic">{capability.modelId}</span> isn't known to read images. It'll only be told one was attached.
          {capability.providerId && (
            <>
              {' '}
              <button
                type="button"
                disabled={allowing}
                onClick={async () => {
                  setAllowing(true)
                  try { await allowImages() } finally { setAllowing(false) }
                }}
                className="not-italic underline decoration-dotted underline-offset-2 hover:text-foreground disabled:opacity-50"
              >
                It can — send images to this model
              </button>
            </>
          )}
        </p>
      )}
    </div>
  )
}

/** Small icon button that opens the file picker. Shown only for models that read images. */
export function AttachImageButton({
  attachments,
  disabled,
  className = '',
}: {
  attachments: ImageAttachments
  disabled?: boolean
  className?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  if (!attachments.capability?.images) return null
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES}
        multiple
        hidden
        onChange={(e) => {
          attachments.addFiles(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        aria-label="Attach image"
        title="Attach image (or paste one)"
        className={`flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground disabled:opacity-40 ${className}`}
        data-component-id="attach-image-button"
      >
        <ImagePlus className="size-3.5" />
      </button>
    </>
  )
}

/** Images on a sent message. Click opens the full image. */
export function MessageImages({
  storyId,
  ids,
  className = '',
}: {
  storyId: string
  ids?: string[]
  className?: string
}) {
  if (!ids || ids.length === 0) return null
  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`}>
      {ids.map(id => {
        const full = api.attachments.url(storyId, id)
        return (
          <a key={id} href={full} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-sm border border-border/40">
            <img src={full} alt="Attached image" loading="lazy" className="max-h-40 max-w-[12rem] object-cover" />
          </a>
        )
      })}
    </div>
  )
}

export type { ModelImageCapability }
