import { useEffect, useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type Fragment } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner, EmptyState } from '@/components/ui/async-view'
import { Trash2, Archive, Search } from 'lucide-react'
import { componentId } from '@/lib/dom-ids'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { cn } from '@/lib/utils'
import { useHelp } from '@/hooks/use-help'

interface ArchivePanelProps {
  storyId: string
  onSelect?: (fragment: Fragment) => void
}

const GROUP_LABELS: Record<string, [singular: string, plural: string]> = {
  prose: ['Passage', 'Passages'],
  character: ['Character', 'Characters'],
  guideline: ['Guideline', 'Guidelines'],
  knowledge: ['Knowledge', 'Knowledge'],
  summary: ['Summary', 'Summaries'],
  image: ['Image', 'Images'],
  icon: ['Icon', 'Icons'],
}

function labelFor(type: string, plural: boolean): string {
  const known = GROUP_LABELS[type]
  if (known) return known[plural ? 1 : 0]
  const cap = type.charAt(0).toUpperCase() + type.slice(1)
  return plural ? `${cap}s` : cap
}

/** Generated passages are named "[Mode] author direction" — split that apart. */
function splitProseName(name: string): { mode: string | null; direction: string } {
  const m = /^\[([^\]]+)\]\s*(.*)$/s.exec(name)
  return m ? { mode: m[1], direction: m[2] } : { mode: null, direction: name }
}

function excerpt(text: string, max = 220): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat
}

function timeAgo(dateStr: string): string {
  const mins = Math.floor((Date.now() - new Date(dateStr).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`
  return new Date(dateStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

const RESTORE_NOTES: Record<string, string> = {
  original: 'Passage restored to its place in the story.',
  variant: 'Restored as a variation of its passage.',
  end: 'Passage restored to the end of the story.',
  'in-chain': 'Passage restored.',
}

export function ArchivePanel({ storyId, onSelect }: ArchivePanelProps) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const { openHelp } = useHelp()
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), 5000)
    return () => clearTimeout(t)
  }, [note])

  const { data: archivedFragments, isLoading } = useQuery({
    queryKey: ['fragments-archived', storyId],
    queryFn: () => api.fragments.listArchived(storyId),
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['fragments-archived', storyId] })
    queryClient.invalidateQueries({ queryKey: ['fragments', storyId] })
    queryClient.invalidateQueries({ queryKey: ['proseChain', storyId] })
  }

  const restoreMutation = useMutation({
    mutationFn: (fragment: Fragment) => api.fragments.restore(storyId, fragment.id),
    onSuccess: (restored, fragment) => {
      invalidate()
      setNote(
        restored.restoredTo
          ? RESTORE_NOTES[restored.restoredTo]
          : `${labelFor(fragment.type, false)} “${fragment.name}” restored.`,
      )
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await api.fragments.delete(storyId, id)
    },
    onSuccess: (_, ids) => {
      invalidate()
      setNote(ids.length === 1 ? 'Deleted for good.' : `${ids.length} fragments deleted for good.`)
    },
  })

  const total = archivedFragments?.length ?? 0

  const allGroups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const matches = (archivedFragments ?? []).filter((f) => {
      if (!q) return true
      return [f.name, f.id, f.type, f.description, f.content].some((s) => s?.toLowerCase().includes(q))
    })
    const byType = new Map<string, Fragment[]>()
    for (const f of matches) {
      const list = byType.get(f.type) ?? []
      list.push(f)
      byType.set(f.type, list)
    }
    for (const list of byType.values()) {
      // updatedAt is stamped on archive, so this is "most recently archived first"
      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    }
    // Passages first — they pile up fastest — then the rest by size.
    return [...byType.entries()].sort(([a, la], [b, lb]) => {
      if (a === 'prose') return -1
      if (b === 'prose') return 1
      return lb.length - la.length || a.localeCompare(b)
    })
  }, [archivedFragments, search])

  // A filter whose kind has emptied out (restored / deleted) falls back to All.
  useEffect(() => {
    if (typeFilter && !(archivedFragments ?? []).some((f) => f.type === typeFilter)) setTypeFilter(null)
  }, [archivedFragments, typeFilter])

  const kinds = useMemo(() => {
    const counts = new Map<string, number>()
    for (const f of archivedFragments ?? []) counts.set(f.type, (counts.get(f.type) ?? 0) + 1)
    return [...counts.entries()].sort(([a, ca], [b, cb]) => {
      if (a === 'prose') return -1
      if (b === 'prose') return 1
      return cb - ca || a.localeCompare(b)
    })
  }, [archivedFragments])

  const groups = typeFilter ? allGroups.filter(([type]) => type === typeFilter) : allGroups
  const matchCount = (type: string | null) =>
    type ? (allGroups.find(([t]) => t === type)?.[1].length ?? 0) : allGroups.reduce((n, [, l]) => n + l.length, 0)

  const deleteOne = async (fragment: Fragment) => {
    const ok = await confirm({
      title: `Delete this ${labelFor(fragment.type, false).toLowerCase()} for good?`,
      description: 'It leaves the archive and cannot be brought back.',
      confirmText: 'Delete',
      destructive: true,
    })
    if (ok) deleteMutation.mutate([fragment.id])
  }

  const deleteGroup = async (type: string, list: Fragment[]) => {
    const label = labelFor(type, list.length !== 1).toLowerCase()
    const ok = await confirm({
      title: `Delete ${list.length} archived ${label} for good?`,
      description: search.trim()
        ? 'Only the ones matching your search. This cannot be undone.'
        : 'This cannot be undone.',
      confirmText: 'Delete all',
      destructive: true,
    })
    if (ok) deleteMutation.mutate(list.map((f) => f.id))
  }

  const busy = restoreMutation.isPending || deleteMutation.isPending

  return (
    <div className="flex flex-col h-full" data-component-id="archive-panel-root">
      <div className="px-3 pt-3 pb-2 space-y-2">
        <button
          type="button"
          onClick={() => openHelp('fragments#archive')}
          className="text-[0.6875rem] text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground/40 transition-colors"
          data-component-id="archive-help-link"
        >
          How the archive works
        </button>
        {kinds.length > 1 && (
          <div
            role="tablist"
            aria-label="Filter by kind"
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border/40"
            data-component-id="archive-filters"
          >
            {[null, ...kinds.map(([t]) => t)].map((type) => {
              const active = typeFilter === type
              const n = matchCount(type)
              return (
                <button
                  key={type ?? 'all'}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTypeFilter(type)}
                  className={cn(
                    '-mb-px border-b pb-1 text-[0.75rem] transition-colors focus-visible:outline-none focus-visible:text-foreground',
                    active
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                    n === 0 && !active && 'opacity-50',
                  )}
                  data-component-id={componentId('archive-filter', type ?? 'all')}
                >
                  {type ? labelFor(type, true) : 'All'}
                  <span className="ml-1 tabular-nums text-[0.625rem] text-muted-foreground">{n}</span>
                </button>
              )
            })}
          </div>
        )}
        {total > 4 && (
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground/60 pointer-events-none" />
            <Input
              placeholder={`Search ${total} archived…`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 pl-8 text-xs bg-transparent"
              data-component-id="archive-search"
            />
          </div>
        )}
        {note && (
          <p
            role="status"
            className="font-display italic text-[0.8125rem] text-primary leading-snug"
            data-component-id="archive-note"
          >
            {note}
          </p>
        )}
      </div>

      <ScrollArea className="flex-1 min-h-0" data-component-id="archive-scroll">
        <div className="px-3 pb-4">
          {isLoading && (
            <div className="flex items-center justify-center py-8">
              <Spinner size="sm" />
            </div>
          )}

          {!isLoading && groups.length === 0 && (
            <EmptyState
              icon={<Archive className="size-5" />}
              title={search.trim() || typeFilter ? 'Nothing matches' : 'Nothing archived'}
              hint={search.trim()
                ? 'Search looks through names, descriptions and the text itself.'
                : 'Removed passages and archived fragments rest here until you restore or delete them.'}
              className="py-10"
            />
          )}

          {groups.map(([type, list]) => (
            <section key={type} className="mt-3 first:mt-1" data-component-id={componentId('archive-group', type)}>
              <header className="flex items-baseline justify-between gap-2 border-b border-border/40 pb-1 mb-1">
                <h3 className="font-display text-[0.9375rem] text-foreground/85">
                  {labelFor(type, true)}
                  <span className="ml-1.5 font-sans text-[0.6875rem] tabular-nums text-muted-foreground">{list.length}</span>
                </h3>
                {list.length > 1 && (
                  <button
                    type="button"
                    onClick={() => deleteGroup(type, list)}
                    disabled={busy}
                    className="text-[0.6875rem] text-muted-foreground hover:text-destructive disabled:opacity-50 transition-colors"
                    data-component-id={componentId('archive-group', type, 'delete-all')}
                  >
                    Delete all
                  </button>
                )}
              </header>

              <ul className="divide-y divide-border/25">
                {list.map((fragment) => (
                  <ArchiveRow
                    key={fragment.id}
                    fragment={fragment}
                    busy={busy}
                    onOpen={onSelect}
                    onRestore={() => restoreMutation.mutate(fragment)}
                    onDelete={() => deleteOne(fragment)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}

function ArchiveRow({
  fragment,
  busy,
  onOpen,
  onRestore,
  onDelete,
}: {
  fragment: Fragment
  busy: boolean
  onOpen?: (fragment: Fragment) => void
  onRestore: () => void
  onDelete: () => void
}) {
  const isProse = fragment.type === 'prose'
  const { mode, direction } = isProse ? splitProseName(fragment.name) : { mode: null, direction: fragment.name }
  const body = isProse ? excerpt(fragment.content) : null

  return (
    <li className="group relative py-2.5" data-component-id={componentId('archive', fragment.id, 'item')}>
      <button
        type="button"
        onClick={() => onOpen?.(fragment)}
        disabled={!onOpen}
        title={isProse && direction ? `Direction: ${direction}` : undefined}
        className="block w-full text-left rounded-sm -mx-1 px-1 py-0.5 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring transition-colors disabled:cursor-default disabled:hover:bg-transparent"
        data-component-id={componentId('archive', fragment.id, 'open')}
      >
        {isProse ? (
          <p className="font-prose text-[0.8125rem] leading-snug text-foreground/85 line-clamp-3">
            {body || <span className="italic text-muted-foreground">Empty passage</span>}
          </p>
        ) : (
          <>
            <p className="text-sm font-medium truncate">{fragment.name}</p>
            {fragment.description && (
              <p className="text-[0.75rem] text-muted-foreground leading-snug line-clamp-2 mt-0.5">
                {fragment.description}
              </p>
            )}
          </>
        )}
      </button>

      <div className="flex items-center gap-2 mt-1.5">
        <p className="flex-1 min-w-0 truncate text-[0.6875rem] text-muted-foreground">
          {mode && <span className="italic">{mode}</span>}
          {mode && <span aria-hidden> · </span>}
          <span>archived {timeAgo(fragment.updatedAt)}</span>
          <span aria-hidden> · </span>
          <span className="font-mono text-muted-foreground/70">{fragment.id}</span>
        </p>
        <div className="flex items-center gap-0.5 shrink-0 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[0.6875rem] text-primary hover:text-primary"
            onClick={onRestore}
            disabled={busy}
            data-component-id={componentId('archive', fragment.id, 'restore')}
          >
            Restore
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-6 text-muted-foreground hover:text-destructive"
            onClick={onDelete}
            disabled={busy}
            title="Delete for good"
            aria-label="Delete for good"
            data-component-id={componentId('archive', fragment.id, 'delete')}
          >
            <Trash2 className="size-3" />
          </Button>
        </div>
      </div>
    </li>
  )
}
