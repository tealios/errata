import { useEffect, useRef, useState } from 'react'
import { onOpenSettings, takePendingSettingsSection } from '@/lib/settings-nav'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SettingsPanel } from './SettingsPanel'
import type { StoryMeta } from '@/lib/api'

interface SettingsViewProps {
  storyId: string
  story: StoryMeta
  visible: boolean
  onClose: () => void
  onTransitionEnd: () => void
  onManageProviders: () => void
  onOpenPluginPanel?: (pluginName: string) => void
  onTogglePluginSidebar?: (pluginName: string, visible: boolean) => void
  pluginSidebarVisibility?: Record<string, boolean>
}

interface TocItem {
  id: string
  label: string
  group: string
}

/**
 * Settings as a left-docked half-page overlay (covers the story sidebar), with a
 * sticky table of contents that scroll-spies the section in view. Used in place
 * of the inline detail panel because there are now too many settings to scroll.
 */
export function SettingsView({
  storyId,
  story,
  visible,
  onClose,
  onTransitionEnd,
  onManageProviders,
  onOpenPluginPanel,
  onTogglePluginSidebar,
  pluginSidebarVisibility,
}: SettingsViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // Suppress scroll-spy briefly after an explicit TOC click so a near-bottom
  // section (which can't scroll to the top band) stays the active one.
  const clickLockRef = useRef(0)
  const [toc, setToc] = useState<TocItem[]>([])
  const [activeId, setActiveId] = useState('')

  // Build the TOC from the rendered sections and scroll-spy the active one.
  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    let sections: HTMLElement[] = []

    const refreshToc = () => {
      sections = Array.from(root.querySelectorAll<HTMLElement>('[data-toc]'))
      setToc(sections.map((s) => ({ id: s.id, label: s.dataset.toc || s.id, group: s.dataset.tocGroup || '' })))
      setActiveId((prev) => {
        if (prev && sections.some((s) => s.id === prev)) return prev
        return sections[0]?.id || ''
      })
    }

    const atBottom = () => root.scrollTop + root.clientHeight >= root.scrollHeight - 4

    const resolveActive = () => {
      if (Date.now() < clickLockRef.current) return
      const lastId = sections[sections.length - 1]?.id
      // When scrolled to the very end, the last section is active.
      if (atBottom() && lastId) { setActiveId(lastId); return }
      // Otherwise: the last section whose top has passed the activation line.
      const line = root.getBoundingClientRect().top + 80
      let current = sections[0]?.id
      for (const s of sections) {
        if (s.getBoundingClientRect().top - 1 <= line) current = s.id
        else break
      }
      if (current) setActiveId(current)
    }

    refreshToc()
    resolveActive()
    root.addEventListener('scroll', resolveActive, { passive: true })
    const observer = new MutationObserver(() => {
      refreshToc()
      resolveActive()
    })
    observer.observe(root, { childList: true, subtree: true })
    return () => {
      root.removeEventListener('scroll', resolveActive)
      observer.disconnect()
    }
  }, [])

  // Escape to close; focus the panel when it opens.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (visible) panelRef.current?.focus()
  }, [visible])

  // Native smooth scroll is slow and its speed can't be set, so tween it by hand.
  const scrollAnimRef = useRef(0)
  const jump = (id: string, behavior: 'smooth' | 'instant' = 'smooth') => {
    const root = scrollRef.current
    const el = root?.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
    clickLockRef.current = Date.now() + 400
    setActiveId(id)
    if (!root || !el) return
    cancelAnimationFrame(scrollAnimRef.current)
    const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0
    const max = root.scrollHeight - root.clientHeight
    const to = Math.min(max, Math.max(0, el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - margin))
    const from = root.scrollTop
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (behavior === 'instant' || reduce || Math.abs(to - from) < 2) { root.scrollTop = to; return }
    const duration = 180
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      root.scrollTop = from + (to - from) * eased
      if (t < 1) scrollAnimRef.current = requestAnimationFrame(step)
    }
    scrollAnimRef.current = requestAnimationFrame(step)
  }

  // Opened from a link that names a section: land on it.
  useEffect(() => {
    if (!visible) return
    const land = (id: string) => requestAnimationFrame(() => jump(id, 'instant'))
    const pendingId = takePendingSettingsSection()
    if (pendingId) land(pendingId)
    // Already open: a later link should still move to its section.
    return onOpenSettings((id) => { takePendingSettingsSection(); land(id) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      data-cuelume-surface="bloom"
      data-cuelume-close="none"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close settings"
        onClick={onClose}
        className={cn(
          'fixed inset-0 z-40 cursor-default bg-background/60 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none',
          visible ? 'opacity-100' : 'opacity-0',
        )}
      />

      {/* Left-docked panel */}
      <div
        ref={panelRef}
        tabIndex={-1}
        onTransitionEnd={(e) => { if (e.target === e.currentTarget) onTransitionEnd() }}
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-full flex-col border-r border-border/50 bg-background pt-safe pb-safe pl-safe shadow-[8px_0_40px_-12px_rgba(0,0,0,0.35)] outline-none',
          'sm:w-[min(46rem,55vw)]',
          'transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          visible ? 'translate-x-0' : '-translate-x-full',
        )}
        data-component-id="settings-view-root"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-border/50 px-6 py-4">
          <h2 className="font-display text-lg">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Body: TOC + scrollable content */}
        <div className="flex min-h-0 flex-1">
          <nav
            aria-label="Settings sections"
            className="hidden w-44 shrink-0 overflow-y-auto border-r border-border/30 p-2.5 sm:block"
          >
            {toc.map((item, i) => (
              <div key={item.id}>
                {item.group && item.group !== toc[i - 1]?.group && (
                  <div className="px-2.5 pb-1 pt-3.5 text-[0.5625rem] font-medium uppercase tracking-[0.13em] text-muted-foreground/55 first:pt-1">
                    {item.group}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => jump(item.id)}
                  aria-current={activeId === item.id ? 'true' : undefined}
                  data-cuelume-toggle="page"
                  className={cn(
                    'block w-full rounded-md px-2.5 py-1.5 text-left text-[0.8125rem] transition-colors',
                    activeId === item.id
                      ? 'bg-primary/10 font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground/90',
                  )}
                >
                  {item.label}
                </button>
              </div>
            ))}
          </nav>

          <div
            ref={scrollRef}
            className="min-w-0 flex-1 snap-y snap-proximity overflow-y-auto"
            data-slot="settings-scroll"
          >
            <SettingsPanel
              storyId={storyId}
              story={story}
              onManageProviders={onManageProviders}
              onOpenPluginPanel={onOpenPluginPanel}
              onTogglePluginSidebar={onTogglePluginSidebar}
              pluginSidebarVisibility={pluginSidebarVisibility}
            />
            {/* Small tail so the final section's top can still reach the
                activation line; the min-h-[80vh] sections supply the rest of the
                height the TOC jump + scroll-spy need. */}
            <div aria-hidden className="h-[12vh]" />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
