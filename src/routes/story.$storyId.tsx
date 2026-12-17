import { createFileRoute, Link } from '@tanstack/react-router'
import { onOpenSettings } from '@/lib/settings-nav'
import { onOpenImageStudio, openImageStudio } from '@/lib/illustrate'
import { ImageStudio } from '@/components/illustration/ImageStudio'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { api, type Fragment } from '@/lib/api'
import type { FragmentPrefill } from '@/components/fragments/FragmentEditor'
import { Button } from '@/components/ui/button'
import { SidebarProvider, SidebarInset, SidebarTrigger } from '@/components/ui/sidebar'
import { FragmentEditor } from '@/components/fragments/FragmentEditor'
import { FragmentExportPanel } from '@/components/fragments/FragmentExportPanel'
import { DebugPanel } from '@/components/generation/DebugPanel'
import { ProviderPanel } from '@/components/settings/ProviderManager'
import { ProseChainView } from '@/components/prose/ProseChainView'
import { ProseWritingPanel } from '@/components/prose/ProseWritingPanel'
import { StoryWizard } from '@/components/wizard/StoryWizard'
import { StorySidebar, type SidebarSection } from '@/components/sidebar/StorySidebar'
import { DetailPanel } from '@/components/sidebar/DetailPanel'
import { componentId } from '@/lib/dom-ids'
import {
  deactivateAllClientPluginRuntimes,
  syncClientPluginRuntimes,
  notifyPluginPanelOpen,
  notifyPluginPanelClose,
} from '@/lib/plugin-panels'
import { FragmentImportDialog } from '@/components/fragments/FragmentImportDialog'
import { TavernCardImportDialog } from '@/components/fragments/TavernCardImportDialog'
import { CharacterCardImportDialog } from '@/components/fragments/CharacterCardImportDialog'
import { LorebookImportDialog } from '@/components/fragments/LorebookImportDialog'
import {
  parseErrataExport,
  readFileAsText,
  downloadTextFile,
  type ErrataExportData,
} from '@/lib/fragment-clipboard'
import {
  isTavernCardPng,
  extractParsedCard,
  parseCardJson,
  parseSillyTavernLorebook,
  type ParsedCharacterCard,
  type ParsedLorebook,
} from '@/lib/importers/tavern-card'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Upload, BookOpen, MessageSquare, List } from 'lucide-react'
import { useIsMobile } from '@/hooks/use-mobile'
import { TimelineTabs } from '@/components/prose/TimelineTabs'
import { CharacterChatView } from '@/components/character-chat/CharacterChatView'
import { AgentActivityIndicator } from '@/components/AgentActivityIndicator'
import { useTimelineBar } from '@/lib/theme'
import { initClientPluginPanels } from '@/lib/plugin-panel-init'
import { ErratanetIntroPrompt } from '@/components/erratanet/ErratanetIntroPrompt'

export const Route = createFileRoute('/story/$storyId')({
  component: StoryEditorPage,
})

function StoryEditorPage() {
  const { storyId } = Route.useParams()
  const isMobile = useIsMobile()
  const queryClient = useQueryClient()
  const pluginSidebarPrefsKey = `errata:plugin-sidebar:${storyId}`
  const [mainView, setMainView] = useState<'prose' | 'character-chat' | 'image-studio'>('prose')
  const [activeSection, setActiveSection] = useState<SidebarSection>(null)
  const [selectedFragment, setSelectedFragment] = useState<Fragment | null>(null)
  const [editorMode, setEditorMode] = useState<'view' | 'edit'>('view')
  const [showWizard, setShowWizard] = useState<boolean | null>(null)
  const [debugLogId, setDebugLogId] = useState<string | null>(null)
  const [showProviders, setShowProviders] = useState(false)
  const [showImportDialog, setShowImportDialog] = useState(false)
  const [importInitialData, setImportInitialData] = useState<ErrataExportData | null>(null)
  const [showTavernImport, setShowTavernImport] = useState(false)
  const [tavernImportBuffers, setTavernImportBuffers] = useState<ArrayBuffer[]>([])
  const [showCardImport, setShowCardImport] = useState(false)
  const [cardImportData, setCardImportData] = useState<ParsedCharacterCard | null>(null)
  const [cardImportImageUrl, setCardImportImageUrl] = useState<string | null>(null)
  const [showLorebookImport, setShowLorebookImport] = useState(false)
  const [lorebookImportData, setLorebookImportData] = useState<ParsedLorebook | null>(null)
  const [showExportPanel, setShowExportPanel] = useState(false)
  const [pluginSidebarVisibility, setPluginSidebarVisibility] = useState<Record<string, boolean>>({})
  const [pluginCloseReturnSection, setPluginCloseReturnSection] = useState<SidebarSection>(null)
  const [editingProseId, setEditingProseId] = useState<string | null>(null)
  const [editSelectionText, setEditSelectionText] = useState<string | null>(null)
  const [askLibrarianFragmentId, setAskLibrarianFragmentId] = useState<string | null>(null)
  const [askLibrarianPrefill, setAskLibrarianPrefill] = useState<string | null>(null)
  const [fileDragOver, setFileDragOver] = useState(false)
  const [pendingAgentConfigImport, setPendingAgentConfigImport] = useState<{ agentName: string; displayName?: string; config: unknown } | null>(null)
  const [timelineBarVisible, setTimelineBarVisible] = useTimelineBar()
  const OUTLINE_OPEN_KEY = 'errata:passages-panel-open'
  const [outlineOpen, setOutlineOpen] = useState(() => {
    if (typeof window === 'undefined') return true
    const saved = localStorage.getItem(OUTLINE_OPEN_KEY)
    if (saved === '0') return false
    if (saved === '1') return true
    return true
  })
  useEffect(() => {
    if (typeof window === 'undefined') return
    localStorage.setItem(OUTLINE_OPEN_KEY, outlineOpen ? '1' : '0')
  }, [outlineOpen])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (params.get('openrouter_oauth') === '1') {
      setShowProviders(true)
      notifyPluginPanelOpen({ panel: 'providers' }, { storyId })
    }
  }, [storyId])

  const dragCounter = useRef(0)

  const { data: story, isLoading } = useQuery({
    queryKey: ['story', storyId],
    queryFn: () => api.stories.get(storyId),
  })

  // Only used to check if story has any fragments (for wizard auto-show).
  // Uses a distinct query key to avoid being caught in fragment invalidation storms.
  const { data: fragmentCount } = useQuery({
    queryKey: ['fragment-count', storyId],
    queryFn: async () => {
      const list = await api.fragments.list(storyId)
      return list.length
    },
    staleTime: 30_000,
  })

  const { data: plugins } = useQuery({
    queryKey: ['plugins'],
    queryFn: () => api.plugins.list(),
  })

  const { data: branchesIndex } = useQuery({
    queryKey: ['branches', storyId],
    queryFn: () => api.branches.list(storyId),
  })

  useEffect(() => {
    initClientPluginPanels()
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const raw = localStorage.getItem(pluginSidebarPrefsKey)
      setPluginSidebarVisibility(raw ? JSON.parse(raw) : {})
    } catch {
      setPluginSidebarVisibility({})
    }
  }, [pluginSidebarPrefsKey])

  const setPluginSidebarVisible = useCallback((pluginName: string, visible: boolean) => {
    setPluginSidebarVisibility((prev) => {
      const next = { ...prev, [pluginName]: visible }
      localStorage.setItem(pluginSidebarPrefsKey, JSON.stringify(next))
      return next
    })
  }, [pluginSidebarPrefsKey])

  const enabledPanelPlugins = useMemo(() => {
    if (!plugins || !story) return []
    const enabled = story.settings.enabledPlugins
    return plugins
      .filter((p) => p.panel && enabled.includes(p.name))
      .map((p) => ({
        name: p.name,
        title: p.panel!.title,
        mode: p.panel?.mode,
        url: p.panel?.url,
        showInSidebar: pluginSidebarVisibility[p.name] ?? (p.panel?.showInSidebar !== false),
        icon: p.panel?.icon,
      }))
  }, [plugins, story, pluginSidebarVisibility])

  const sidebarPanelPlugins = useMemo(
    () => enabledPanelPlugins.filter((plugin) => plugin.showInSidebar !== false),
    [enabledPanelPlugins],
  )

  useEffect(() => {
    localStorage.setItem(`errata:last-accessed:${storyId}`, new Date().toISOString())
  }, [storyId])

  // Check for pending card import (from homepage drag-drop)
  useEffect(() => {
    const raw = sessionStorage.getItem('errata:pending-card-import')
    if (!raw) return
    sessionStorage.removeItem('errata:pending-card-import')
    try {
      const pending = JSON.parse(raw) as { type: 'json' | 'png'; cardJson: string; imageDataUrl?: string }
      const parsed = parseCardJson(pending.cardJson)
      if (parsed) {
        setCardImportData(parsed)
        setCardImportImageUrl(pending.type === 'png' ? pending.imageDataUrl ?? null : null)
        setShowCardImport(true)
      }
    } catch {
      // Invalid pending data, ignore
    }
  }, [storyId])

  useEffect(() => {
    if (!story?.name) return
    const previousTitle = document.title
    document.title = story.name
    return () => {
      document.title = previousTitle
    }
  }, [story?.name])

  useEffect(() => {
    if (!story) return
    syncClientPluginRuntimes(story.settings.enabledPlugins ?? [], { storyId })
  }, [story?.settings.enabledPlugins, storyId])

  useEffect(() => {
    return () => {
      deactivateAllClientPluginRuntimes()
    }
  }, [])

  // Generic plugin query invalidation — plugins dispatch this event to
  // invalidate TanStack Query caches without needing React context.
  // Also broadcasts to plugin iframes so they can re-fetch their own data.
  useEffect(() => {
    const handler = (e: Event) => {
      const { queryKeys } = (e as CustomEvent).detail
      for (const key of queryKeys) {
        queryClient.invalidateQueries({ queryKey: key })
      }
      const iframes = document.querySelectorAll<HTMLIFrameElement>('iframe[data-component-id*="panel-iframe"]')
      for (const iframe of iframes) {
        iframe.contentWindow?.postMessage({ type: 'errata:data-changed', queryKeys }, '*')
      }
    }
    window.addEventListener('errata:plugin:invalidate', handler)
    return () => window.removeEventListener('errata:plugin:invalidate', handler)
  }, [queryClient])

  // Links elsewhere in the app ("change in Settings") open Settings at a section.
  useEffect(() => onOpenSettings(() => setActiveSection('settings')), [])
  // The image studio takes the whole area beside the left navigation: close
  // the side panel and any open editor so nothing sits on top of it.
  useEffect(() => onOpenImageStudio(() => {
    setMainView('image-studio')
    setActiveSection(null)
    setSelectedFragment(null)
    setEditorMode('view')
  }), [])

  // Auto-show wizard when story has no fragments
  if (showWizard === null && fragmentCount !== undefined) {
    if (fragmentCount === 0) {
      setShowWizard(true)
    } else {
      setShowWizard(false)
    }
  }

  const handleSelectFragment = (fragment: Fragment) => {
    setSelectedFragment(fragment)
    setEditorMode('edit')
    if (isMobile) setActiveSection(null) // Close detail panel on mobile so editor is visible
    notifyPluginPanelOpen({ panel: 'fragment-editor', fragment, mode: 'edit' }, { storyId })
  }

  const handleCreateFragment = async (type: string, prefill?: FragmentPrefill) => {
    let created: Fragment
    try {
      created = await api.fragments.create(storyId, {
        type,
        name: prefill?.name ?? '',
        description: prefill?.description ?? '',
        content: prefill?.content ?? '',
      })
    } catch {
      return
    }
    queryClient.invalidateQueries({
      queryKey: ['fragments', storyId],
      predicate: (q) => {
        const typeSlot = q.queryKey[2]
        return typeSlot === undefined || typeSlot === type
      },
    })
    setSelectedFragment(created)
    setEditorMode('edit')
    if (isMobile) setActiveSection(null)
    notifyPluginPanelOpen({ panel: 'fragment-editor', fragment: created, mode: 'edit' }, { storyId })
  }

  const handleEditorClose = () => {
    setSelectedFragment(null)
    setEditorMode('view')
    notifyPluginPanelClose({ panel: 'fragment-editor' }, { storyId })
  }

  const handleDebugLog = (logId: string) => {
    setDebugLogId(logId || '__browse__')
    setSelectedFragment(null)
    setEditorMode('view')
    notifyPluginPanelOpen({ panel: 'debug' }, { storyId })
  }

  const handleLaunchWizard = useCallback(() => {
    setShowWizard(true)
    notifyPluginPanelOpen({ panel: 'wizard' }, { storyId })
  }, [storyId])

  const handleSectionChange = useCallback((section: SidebarSection) => {
    setPluginCloseReturnSection(null)
    setActiveSection(section)
    if (section === null) {
      // "Story" is also the way back out of full-view screens like Image Generation.
      setMainView((v) => (v === 'image-studio' ? 'prose' : v))
      setSelectedFragment((prev) => {
        if (prev || editorMode !== 'view') {
          notifyPluginPanelClose({ panel: 'fragment-editor' }, { storyId })
        }
        return null
      })
      setEditorMode('view')
      setDebugLogId((prev) => {
        if (prev) notifyPluginPanelClose({ panel: 'debug' }, { storyId })
        return null
      })
    }
  }, [editorMode, storyId])

  const handleOpenPluginPanelFromSettings = useCallback((pluginName: string) => {
    setPluginCloseReturnSection('settings')
    setActiveSection(`plugin-${pluginName}`)
  }, [])

  const handleDetailPanelClose = useCallback(() => {
    if (activeSection?.startsWith('plugin-') && pluginCloseReturnSection) {
      setActiveSection(pluginCloseReturnSection)
    } else {
      setActiveSection(null)
    }
    setPluginCloseReturnSection(null)
  }, [activeSection, pluginCloseReturnSection])

  const handleOpenImport = useCallback(() => {
    setImportInitialData(null)
    setShowImportDialog(true)
  }, [])

  const handleOpenTavernImport = useCallback(() => {
    setTavernImportBuffers([])
    setShowTavernImport(true)
  }, [])

  const handleOpenLorebookImport = useCallback(() => {
    setLorebookImportData(null)
    setShowLorebookImport(true)
  }, [])

  const handleJsonCardDetected = useCallback((data: ParsedCharacterCard) => {
    setShowTavernImport(false)
    setCardImportData(data)
    setCardImportImageUrl(null)
    setShowCardImport(true)
  }, [])

  const handleExportProse = useCallback(async () => {
    const [chain, fragments] = await Promise.all([
      api.proseChain.get(storyId),
      api.fragments.list(storyId, 'prose'),
    ])
    const fragmentById = new Map(fragments.map(f => [f.id, f]))
    const activeIds = chain.entries.map(e => e.active)
    const contents = activeIds
      .map(id => fragmentById.get(id)?.content)
      .filter((c): c is string => !!c)
    const text = contents.join('\n\n')
    const safeName = (story?.name ?? 'story').replace(/[^a-zA-Z0-9_-]/g, '_')
    downloadTextFile(text, `${safeName}.txt`)
  }, [storyId, story?.name])

  // Listen for paste events — if errata data is on clipboard, offer to import
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      // Don't intercept paste inside inputs/textareas/contenteditable
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return

      const text = e.clipboardData?.getData('text/plain')
      if (!text) return

      const parsed = parseErrataExport(text)
      if (parsed) {
        e.preventDefault()
        setImportInitialData(parsed)
        setShowImportDialog(true)
      }
    }

    document.addEventListener('paste', handlePaste)
    return () => document.removeEventListener('paste', handlePaste)
  }, [])

  // Global drag-and-drop for .json file import and PNG character card import
  useEffect(() => {
    const hasFiles = (e: DragEvent) => {
      if (!e.dataTransfer) return false
      for (let i = 0; i < e.dataTransfer.types.length; i++) {
        if (e.dataTransfer.types[i] === 'Files') return true
      }
      return false
    }

    const handleDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragCounter.current++
      if (dragCounter.current === 1) {
        setFileDragOver(true)
      }
    }

    const handleDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragCounter.current--
      if (dragCounter.current === 0) {
        setFileDragOver(false)
      }
    }

    const handleDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
    }

    // Parse JSON text once and route to the right importer based on shape
    const routeJsonImport = async (text: string) => {
      // Try tavern card JSON
      const cardParsed = parseCardJson(text)
      if (cardParsed) {
        setCardImportData(cardParsed)
        setCardImportImageUrl(null)
        setShowCardImport(true)
        return
      }

      // Try SillyTavern standalone lorebook
      const lorebookParsed = parseSillyTavernLorebook(text)
      if (lorebookParsed) {
        setLorebookImportData(lorebookParsed)
        setShowLorebookImport(true)
        return
      }

      // Try Errata fragment export (_errata marker)
      const errataExport = parseErrataExport(text)
      if (errataExport) {
        setImportInitialData(errataExport)
        setShowImportDialog(true)
        return
      }

      // Try agent block config (agentName + config fields)
      try {
        const json = JSON.parse(text)
        if (json && typeof json.agentName === 'string' && json.config) {
          setPendingAgentConfigImport(json)
        }
      } catch {
        // not valid JSON
      }
    }

    const handleDrop = async (e: DragEvent) => {
      e.preventDefault()
      dragCounter.current = 0
      setFileDragOver(false)

      const files = e.dataTransfer?.files
      if (!files || files.length === 0) return

      // Collect all PNG tavern card buffers from the drop
      const cardBuffers: ArrayBuffer[] = []
      let nonCardFile: File | null = null

      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        if (file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')) {
          try {
            const buffer = await file.arrayBuffer()
            if (isTavernCardPng(buffer)) {
              cardBuffers.push(buffer)
              continue
            }
          } catch {
            // Not a valid tavern card PNG
          }
        }
        if (!nonCardFile) nonCardFile = file
      }

      if (cardBuffers.length > 0) {
        // Check if the first card has a character_book — route to full import dialog
        const parsed = extractParsedCard(cardBuffers[0])
        if (parsed && parsed.book && parsed.book.entries.length > 0) {
          // PNG with lorebook → CharacterCardImportDialog
          const bytes = new Uint8Array(cardBuffers[0])
          let binary = ''
          for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i])
          }
          setCardImportImageUrl(`data:image/png;base64,${btoa(binary)}`)
          setCardImportData(parsed)
          setShowCardImport(true)
        } else {
          // PNG without lorebook → existing TavernCardImportDialog
          setTavernImportBuffers(cardBuffers)
          setShowTavernImport(true)
        }
        return
      }

      // Fall through to JSON/text file import
      if (nonCardFile) {
        try {
          const text = await readFileAsText(nonCardFile)
          await routeJsonImport(text)
        } catch {
          // Not a valid file, ignore
        }
      }
    }

    document.addEventListener('dragenter', handleDragEnter)
    document.addEventListener('dragleave', handleDragLeave)
    document.addEventListener('dragover', handleDragOver)
    document.addEventListener('drop', handleDrop)
    return () => {
      document.removeEventListener('dragenter', handleDragEnter)
      document.removeEventListener('dragleave', handleDragLeave)
      document.removeEventListener('dragover', handleDragOver)
      document.removeEventListener('drop', handleDrop)
    }
  }, [storyId, queryClient])

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p className="text-sm text-muted-foreground italic">Loading story...</p>
      </div>
    )
  }

  if (!story) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4">
        <p className="text-sm text-muted-foreground italic">Story not found.</p>
        <Link to="/">
          <Button variant="outline" size="sm">Back to stories</Button>
        </Link>
      </div>
    )
  }

  const isEditingFragment = editorMode !== 'view' || selectedFragment

  return (
    <SidebarProvider className="!min-h-svh !max-h-svh overflow-hidden p-safe" data-component-id="story-editor-root">
      <StorySidebar
        storyId={storyId}
        story={story}
        activeSection={activeSection}
        onSectionChange={handleSectionChange}
        onLaunchWizard={handleLaunchWizard}
        enabledPanelPlugins={sidebarPanelPlugins}
        imageStudioActive={mainView === 'image-studio'}
        onOpenImageStudio={() => openImageStudio(storyId)}
      />

      {/* Detail Panel */}
      <DetailPanel
        storyId={storyId}
        story={story}
        section={activeSection}
        onClose={handleDetailPanelClose}
        onSelectFragment={handleSelectFragment}
        onCreateFragment={handleCreateFragment}
        selectedFragmentId={selectedFragment?.id}
        onManageProviders={() => {
          // Close the settings overlay so the providers panel isn't stuck behind
          // its blurred backdrop.
          setActiveSection(null)
          setShowProviders(true)
          notifyPluginPanelOpen({ panel: 'providers' }, { storyId })
        }}
        onOpenPluginPanel={handleOpenPluginPanelFromSettings}
        onTogglePluginSidebar={setPluginSidebarVisible}
        pluginSidebarVisibility={pluginSidebarVisibility}
        onLaunchWizard={handleLaunchWizard}
        onImportFragment={handleOpenImport}
        onImportCard={handleOpenTavernImport}
        onImportLorebook={handleOpenLorebookImport}
        onExport={() => {
          setShowExportPanel(true)
          notifyPluginPanelOpen({ panel: 'export' }, { storyId })
        }}
        onDownloadStory={() => api.stories.exportAsZip(storyId)}
        onExportProse={handleExportProse}
        enabledPanelPlugins={enabledPanelPlugins}
        askLibrarianFragmentId={askLibrarianFragmentId}
        askLibrarianPrefill={askLibrarianPrefill}
        onAskLibrarianConsumed={() => { setAskLibrarianFragmentId(null); setAskLibrarianPrefill(null) }}
      />

      {/* Main Content */}
      <SidebarInset className="overflow-hidden min-h-0 relative" data-component-id="main-prose-pane">
        {/* Mobile sidebar trigger — visible only below md breakpoint */}
        <div className="md:hidden absolute top-3 left-3 z-20">
          <SidebarTrigger className="size-9 bg-background/80 backdrop-blur-sm border border-border/40 shadow-sm" />
        </div>

        {/* Mobile view entry — jump to character chat (prose view only; the
            chat surface has its own header with a control back to prose). The
            desktop Prose/Chat toggle is hidden below md, so without this the
            chat view is unreachable on touch. */}
        {mainView === 'prose' && (
          <div className="md:hidden absolute top-3 right-3 z-20">
            <Button
              variant="ghost"
              size="icon"
              className="size-9 bg-background/80 backdrop-blur-sm border border-border/40 shadow-sm"
              onClick={() => setMainView('character-chat')}
              title="Character chat"
              aria-label="Open character chat"
            >
              <MessageSquare className="size-4" />
            </Button>
          </div>
        )}

        {/* Floating agent activity wisps */}
        <AgentActivityIndicator storyId={storyId} />

        {/* Timeline tabs — shown when multiple timelines exist and bar is visible */}
        {timelineBarVisible && branchesIndex && branchesIndex.branches.length > 1 && (
          <TimelineTabs
            storyId={storyId}
            branches={branchesIndex.branches}
            activeBranchId={branchesIndex.activeBranchId}
            onHide={() => setTimelineBarVisible(false)}
          />
        )}

        {/* Unified view + outline toolbar — hidden in character chat (has its own header) */}
        {mainView === 'prose' && <div className={`hidden md:flex absolute top-3 right-0 z-20 items-center gap-1 ${
          outlineOpen ? 'w-56 px-3' : ''
        }`}>
          {/* Outline collapse — before view group when expanded */}
          {outlineOpen && (
            <button
              onClick={() => setOutlineOpen(false)}
              title="Collapse outline"
              data-component-id="prose-outline-toggle"
              className="flex items-center justify-center size-7 rounded-md bg-accent text-foreground hover:bg-accent/80 transition-colors duration-200"
            >
              <List className="size-3.5" />
            </button>
          )}

          {/* View toggle group */}
          <div className={`flex items-center gap-0.5 bg-background/80 backdrop-blur-sm border border-border/40 rounded-lg p-0.5 shadow-sm ${
            outlineOpen ? 'flex-1' : ''
          }`}>
            {outlineOpen ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-7 flex-1 gap-1.5 text-xs"
                  onClick={() => setMainView('prose')}
                  title="Prose view"
                >
                  <BookOpen className="size-3.5" />
                  Story
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 flex-1 gap-1.5 text-xs"
                  onClick={() => setMainView('character-chat')}
                  title="Character chat"
                >
                  <MessageSquare className="size-3.5" />
                  Chat
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="secondary"
                  size="icon"
                  className="size-7"
                  onClick={() => setMainView('prose')}
                  title="Prose view"
                >
                  <BookOpen className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  onClick={() => setMainView('character-chat')}
                  title="Character chat"
                >
                  <MessageSquare className="size-3.5" />
                </Button>
              </>
            )}
          </div>

          {/* Outline expand — after view group when collapsed, centered in the w-7 rail */}
          {!outlineOpen && (
            <div className="w-7 flex justify-center">
              <button
                onClick={() => setOutlineOpen(true)}
                title="Expand outline"
                data-component-id="prose-outline-toggle"
                className="flex items-center justify-center size-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors duration-200"
              >
                <List className="size-3.5" />
              </button>
            </div>
          )}
        </div>}

        {/* Main view */}
        {mainView === 'prose' ? (
          <ProseChainView
            storyId={storyId}
            coverImage={story.coverImage}
            outlineOpen={outlineOpen}
            onSelectFragment={handleSelectFragment}
            onEditProse={(fragmentId, selectedText) => {
              setEditingProseId(fragmentId)
              setEditSelectionText(selectedText ?? null)
            }}
            onDebugLog={handleDebugLog}
            onLaunchWizard={handleLaunchWizard}
            onAskLibrarian={(fragmentId, prefill) => {
              setActiveSection('agent-activity')
              setAskLibrarianFragmentId(fragmentId)
              setAskLibrarianPrefill(prefill ?? null)
            }}
          />
        ) : mainView === 'image-studio' ? (
          <ImageStudio storyId={storyId} />
        ) : (
          <CharacterChatView
            storyId={storyId}
            onClose={() => setMainView('prose')}
          />
        )}

        {/* Overlay panels render on top */}
        {showWizard && (
          <div className="absolute inset-0 z-30 bg-background" data-component-id="overlay-story-wizard">
            <StoryWizard storyId={storyId} onComplete={() => {
              setShowWizard(false)
              notifyPluginPanelClose({ panel: 'wizard' }, { storyId })
            }} />
          </div>
        )}
        {debugLogId && (
          <div className="absolute inset-0 z-30 bg-background" data-component-id="overlay-debug-panel">
            <DebugPanel
              storyId={storyId}
              fragmentId={debugLogId === '__browse__' ? undefined : debugLogId}
              onClose={() => {
                setDebugLogId(null)
                notifyPluginPanelClose({ panel: 'debug' }, { storyId })
              }}
            />
          </div>
        )}
        {showProviders && (
          <div className="absolute inset-0 z-30 bg-background" data-component-id="overlay-provider-panel">
            <ProviderPanel onClose={() => {
              setShowProviders(false)
              notifyPluginPanelClose({ panel: 'providers' }, { storyId })
            }} />
          </div>
        )}
        {showExportPanel && (
          <div className="absolute inset-0 z-30 bg-background" data-component-id="overlay-export-panel">
            <FragmentExportPanel
              storyId={storyId}
              storyName={story.name}
              onClose={() => {
                setShowExportPanel(false)
                notifyPluginPanelClose({ panel: 'export' }, { storyId })
              }}
            />
          </div>
        )}
        {editingProseId && (
          <div className="absolute inset-0 z-30 bg-background" data-component-id="overlay-prose-writing-panel">
            <ProseWritingPanel
              storyId={storyId}
              fragmentId={editingProseId}
              initialSelection={editSelectionText}
              onClose={() => { setEditingProseId(null); setEditSelectionText(null) }}
              onFragmentChange={setEditingProseId}
            />
          </div>
        )}
        {isEditingFragment && (
          <div className="absolute inset-0 z-30 bg-background" data-component-id={componentId('overlay-fragment-editor', editorMode)}>
            <FragmentEditor
              storyId={storyId}
              fragment={selectedFragment}
              mode={editorMode}
              onClose={handleEditorClose}
              onSaved={() => {}}
            />
          </div>
        )}
      </SidebarInset>

      {/* Global file drag-drop overlay */}
      {fileDragOver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm pointer-events-none">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-primary/40 bg-primary/5 px-16 py-12">
            <Upload className="size-8 text-primary/50" />
            <p className="text-sm font-medium text-primary/70">Drop file to import</p>
            <p className="text-xs text-muted-foreground">JSON fragment, bundle, character card, agent config, or PNG</p>
          </div>
        </div>
      )}

      <FragmentImportDialog
        storyId={storyId}
        open={showImportDialog}
        onOpenChange={setShowImportDialog}
        initialData={importInitialData}
      />

      <TavernCardImportDialog
        storyId={storyId}
        open={showTavernImport}
        onOpenChange={setShowTavernImport}
        initialBuffers={tavernImportBuffers}
        onJsonCardDetected={handleJsonCardDetected}
      />

      <CharacterCardImportDialog
        storyId={storyId}
        open={showCardImport}
        onOpenChange={setShowCardImport}
        initialCardData={cardImportData}
        imageDataUrl={cardImportImageUrl}
      />

      <LorebookImportDialog
        storyId={storyId}
        open={showLorebookImport}
        onOpenChange={setShowLorebookImport}
        initialData={lorebookImportData}
      />

      <ErratanetIntroPrompt />

      <Dialog open={!!pendingAgentConfigImport} onOpenChange={(open) => { if (!open) setPendingAgentConfigImport(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import Agent Config</DialogTitle>
            <DialogDescription>
              Replace the <span className="font-medium text-foreground">{pendingAgentConfigImport?.displayName ?? pendingAgentConfigImport?.agentName}</span> context configuration with the imported one? This will overwrite custom blocks, overrides, and tool settings.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingAgentConfigImport(null)}>Cancel</Button>
            <Button onClick={async () => {
              if (!pendingAgentConfigImport) return
              const { agentName, config } = pendingAgentConfigImport
              try {
                await api.agentBlocks.importConfig(storyId, agentName, config as any)
                queryClient.invalidateQueries({ queryKey: ['agent-blocks', storyId, agentName] })
              } catch {
                // import failed silently
              }
              setPendingAgentConfigImport(null)
            }}>Import</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SidebarProvider>
  )
}
