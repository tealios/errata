import { useCallback, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type ProviderConfigSafe } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Plus, Trash2, Star, RefreshCw, Loader2, X, ArrowLeft, Minus, Zap, Copy, KeyRound } from 'lucide-react'
import { EmptyHint, Hint } from '@/components/ui/prose-text'
import { SegmentedControl } from './primitives'
import { OpenRouterModelInput, isOpenRouterTarget } from './OpenRouterModelInput'

const PRESETS = {
  deepseek: { name: 'DeepSeek', baseURL: 'https://api.deepseek.com', defaultModel: 'deepseek-v4-flash', models: ['deepseek-v4-flash', 'deepseek-v4-pro'] },
  openai: { name: 'OpenAI', baseURL: 'https://api.openai.com/v1', defaultModel: 'gpt-5.2' },
  anthropic: { name: 'Anthropic', baseURL: 'https://api.anthropic.com/v1', defaultModel: 'claude-opus-4-6' },
  gemini: { name: 'Google Gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta', defaultModel: 'gemini-3.8-flash', models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-3.5-flash', 'gemini-2.5-flash'] },
  kimi: { name: 'Kimi', baseURL: 'https://api.moonshot.ai/v1', defaultModel: 'kimi-k2.5' },
  'kimi-code': { name: 'Kimi Code', baseURL: 'https://api.kimi.com/coding/v1', defaultModel: 'kimi-for-coding' },
  openrouter: { name: 'OpenRouter', baseURL: 'https://openrouter.ai/api/v1', defaultModel: 'deepseek/deepseek-chat-v3-0324' },
  zai: { name: 'Z.AI', baseURL: 'https://api.z.ai/api/paas/v4', defaultModel: 'glm-5' },
  custom: { name: '', baseURL: '', defaultModel: '' },
} as const

type PresetKey = keyof typeof PRESETS

interface FormState {
  preset: PresetKey
  name: string
  baseURL: string
  apiKey: string
  defaultModel: string
  customHeaders: Array<{ key: string; value: string; _id: string }>
  temperature: string // stored as string for input; '' means unset
}

type ModelOption = { id: string; owned_by?: string; isFree?: boolean; supportsImages?: boolean }

const emptyForm: FormState = { preset: 'deepseek', name: 'DeepSeek', baseURL: 'https://api.deepseek.com', apiKey: '', defaultModel: 'deepseek-v4-flash', customHeaders: [], temperature: '' }

/** The host part of a base URL, which says more at a glance than the full path. */
function hostOf(baseURL: string): string {
  try {
    return new URL(baseURL).host
  } catch {
    return baseURL
  }
}

/**
 * Compact provider list for the settings sidebar.
 * Shows providers with a "Manage Providers" button that opens the full panel.
 */
export function ProviderList({ onManage }: { onManage: () => void }) {
  const { data: config } = useQuery({
    queryKey: ['global-config'],
    queryFn: () => api.config.getProviders(),
  })

  const providers = config?.providers ?? []
  const defaultId = config?.defaultProviderId ?? null

  return (
    <div className="space-y-2">
      {providers.length === 0 ? (
        <EmptyHint>No providers configured. Using DeepSeek via environment variable.</EmptyHint>
      ) : (
        providers.map((p) => (
          <div key={p.id} className="flex items-center gap-1.5 py-0.5">
            <span className="text-sm truncate">{p.name}</span>
            {defaultId === p.id && (
              <span className="text-[0.625rem] bg-primary/10 text-primary px-1.5 py-0.5 rounded-full shrink-0">default</span>
            )}
            <span className="text-[0.6875rem] text-muted-foreground truncate ml-auto">{p.defaultModel}</span>
          </div>
        ))
      )}
      <Button size="sm" variant="outline" className="h-7 text-xs gap-1.5 w-full" onClick={onManage} data-component-id="provider-list-manage">
        Manage Providers
      </Button>
    </div>
  )
}

/**
 * Full-page provider management panel, rendered as an overlay like DebugPanel.
 */
export function ProviderPanel({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [fetchedModels, setFetchedModels] = useState<ModelOption[]>([])
  const [fetchingModels, setFetchingModels] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [useCustomModel, setUseCustomModel] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; reply?: string; error?: string } | null>(null)
  const [oauthStatus, setOauthStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [oauthStarting, setOauthStarting] = useState(false)

  const { data: config } = useQuery({
    queryKey: ['global-config'],
    queryFn: () => api.config.getProviders(),
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['global-config'] })

  const closeForm = useCallback(() => {
    setEditingId(null)
    setForm(null)
    setFetchedModels([])
    setFetchError(null)
    setUseCustomModel(false)
    setTestResult(null)
  }, [])

  const addMutation = useMutation({
    mutationFn: (data: { name: string; preset?: string; baseURL: string; apiKey: string; defaultModel: string; customHeaders?: Record<string, string>; temperature?: number }) =>
      api.config.addProvider(data),
    onSuccess: () => { invalidate(); closeForm() },
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: { name?: string; baseURL?: string; apiKey?: string; defaultModel?: string; customHeaders?: Record<string, string>; temperature?: number } }) =>
      api.config.updateProvider(id, data),
    onSuccess: () => { invalidate(); closeForm() },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.config.deleteProvider(id),
    onSuccess: invalidate,
  })

  const setDefaultMutation = useMutation({
    mutationFn: (id: string | null) => api.config.setDefaultProvider(id),
    onSuccess: invalidate,
  })

  const openAdd = () => {
    setEditingId(null)
    setForm({ ...emptyForm })
    setFetchedModels([])
    setFetchError(null)
    setUseCustomModel(false)
    setOauthStatus(null)
  }

  const connectOpenRouter = async () => {
    setOauthStarting(true)
    setOauthStatus(null)
    try {
      const result = await api.config.startOpenRouterOAuth()
      window.open(result.authUrl, '_blank', 'noopener,noreferrer')
      setOauthStatus({ type: 'success', message: 'Authorize OpenRouter in the new window. When it says connected, return here.' })

      let attempts = 0
      const poll = window.setInterval(async () => {
        attempts += 1
        await invalidate()
        const latest = queryClient.getQueryData<{ providers?: Array<{ preset?: string; baseURL?: string }> }>(['global-config'])
        if (latest?.providers?.some((p) => p.preset === 'openrouter' || p.baseURL?.includes('openrouter.ai')) || attempts >= 30) {
          window.clearInterval(poll)
        }
      }, 2000)
    } catch (err) {
      setOauthStatus({ type: 'error', message: err instanceof Error ? err.message : 'Failed to start OpenRouter sign-in.' })
    } finally {
      setOauthStarting(false)
    }
  }

  const duplicateMutation = useMutation({
    mutationFn: (id: string) => api.config.duplicateProvider(id),
    onSuccess: invalidate,
  })

  const openEdit = (provider: ProviderConfigSafe) => {
    setEditingId(provider.id)
    const headers = provider.customHeaders ?? {}
    setForm({
      preset: (provider.preset as PresetKey) || 'custom',
      name: provider.name,
      baseURL: provider.baseURL,
      apiKey: '',
      defaultModel: provider.defaultModel,
      customHeaders: Object.entries(headers).map(([key, value]) => ({ key, value, _id: crypto.randomUUID() })),
      temperature: provider.temperature != null ? String(provider.temperature) : '',
    })
    setFetchedModels([])
    setFetchError(null)
    setUseCustomModel(false)
  }

  const handlePresetChange = (preset: PresetKey) => {
    if (!form) return
    const p = PRESETS[preset]
    setForm({ preset, name: p.name || form.name, baseURL: p.baseURL || form.baseURL, apiKey: form.apiKey, defaultModel: p.defaultModel || form.defaultModel, customHeaders: form.customHeaders, temperature: form.temperature })
    setFetchedModels([])
    setFetchError(null)
  }

  const getFormHeaders = () => {
    if (!form) return {}
    const h: Record<string, string> = {}
    for (const entry of form.customHeaders) {
      if (entry.key.trim()) h[entry.key.trim()] = entry.value
    }
    return h
  }

  const handleFetchModels = async () => {
    if (!form) return
    setFetchingModels(true)
    setFetchError(null)
    try {
      // For saved providers, use stored credentials; for new ones, use form values
      const result = editingId
        ? await api.config.listModels(editingId)
        : await api.config.testModels({ baseURL: form.baseURL, apiKey: form.apiKey, preset: form.preset, customHeaders: getFormHeaders() })
      if (result.error) {
        setFetchError(result.error)
      } else {
        setFetchedModels(result.models)
        setUseCustomModel(false)
        // Auto-select first model if current selection is empty or not in the list
        if (form && result.models.length > 0 && (!form.defaultModel || !result.models.some(m => m.id === form.defaultModel))) {
          setForm({ ...form, defaultModel: result.models[0].id })
        }
      }
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Failed to fetch models')
    } finally {
      setFetchingModels(false)
    }
  }

  const handleTestConnection = async () => {
    if (!form || !form.defaultModel) {
      setTestResult({ ok: false, error: 'Model is required to test' })
      return
    }
    if (!editingId && (!form.baseURL || !form.apiKey)) {
      setTestResult({ ok: false, error: 'Base URL and API Key are required' })
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      const result = await api.config.testConnection({
        providerId: editingId ?? undefined,
        baseURL: form.baseURL || undefined,
        apiKey: form.apiKey || undefined,
        model: form.defaultModel,
        preset: form.preset,
        customHeaders: getFormHeaders(),
      })
      setTestResult(result)
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : 'Test failed' })
    } finally {
      setTesting(false)
    }
  }

  const handleSubmit = () => {
    if (!form) return
    const headersRecord: Record<string, string> = {}
    for (const h of form.customHeaders) {
      if (h.key.trim()) headersRecord[h.key.trim()] = h.value
    }
    const parsedTemp = form.temperature !== '' ? parseFloat(form.temperature) : undefined
    const temperature = parsedTemp != null && !isNaN(parsedTemp) ? parsedTemp : undefined
    if (editingId) {
      const data: {
        name: string
        baseURL: string
        defaultModel: string
        customHeaders: Record<string, string>
        temperature?: number
        apiKey?: string
      } = { name: form.name, baseURL: form.baseURL, defaultModel: form.defaultModel, customHeaders: headersRecord, temperature }
      if (form.apiKey) data.apiKey = form.apiKey
      updateMutation.mutate({ id: editingId, data })
    } else {
      addMutation.mutate({
        name: form.name,
        preset: form.preset,
        baseURL: form.baseURL,
        apiKey: form.apiKey,
        defaultModel: form.defaultModel,
        customHeaders: headersRecord,
        temperature,
      })
    }
  }

  const providers = config?.providers ?? []
  const defaultId = config?.defaultProviderId ?? null
  const isSaving = addMutation.isPending || updateMutation.isPending
  const canSubmit = form && (editingId
    ? form.name && form.baseURL && form.defaultModel
    : form.name && form.baseURL && form.apiKey && form.defaultModel)

  const inputClass = "w-full h-9 px-3 text-sm text-foreground bg-muted/30 border border-border/50 rounded-md focus:border-primary/30 focus:outline-none"
  const labelClass = "text-xs font-medium text-muted-foreground mb-1.5 block"

  return (
    <div className="flex flex-col h-full" data-cuelume-surface="bloom" data-component-id="provider-panel-root">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border/50">
        <div className="flex items-center gap-2">
          {form && (
            <Button size="icon" variant="ghost" className="size-7 text-muted-foreground" onClick={closeForm} data-component-id="provider-panel-back">
              <ArrowLeft className="size-4" />
            </Button>
          )}
          <h2 className="font-display text-lg">Providers</h2>
          <span className="text-[0.625rem] text-muted-foreground uppercase tracking-wider">
            {form ? (editingId ? 'Edit' : 'Add New') : 'LLM Configuration'}
          </span>
        </div>
        <Button size="icon" variant="ghost" className="size-7 text-muted-foreground" onClick={onClose} data-component-id="provider-panel-close">
          <X className="size-4" />
        </Button>
      </div>

      {form ? (
        /* ─── Add / Edit Form ─── */
        <ScrollArea className="flex-1" data-component-id="provider-form-scroll">
          <div className="max-w-2xl mx-auto p-6 space-y-5">
            {!editingId && (
              <>
                <div className="rounded-md border border-border/30 bg-accent/10 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" className="gap-1.5" onClick={connectOpenRouter} disabled={oauthStarting}>
                      {oauthStarting ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
                      Connect OpenRouter
                    </Button>
                  </div>
                  {oauthStatus && (
                    <p className={`mt-2 text-[0.6875rem] ${oauthStatus.type === 'success' ? 'text-emerald-500' : 'text-destructive'}`}>
                      {oauthStatus.message}
                    </p>
                  )}
                </div>

                <div className="border-t border-border/40" />
              </>
            )}

            {/* Preset selector (only for new providers) */}
            {!editingId && (
              <div>
                <label className={labelClass}>Preset</label>
                <select
                  value={form.preset}
                  onChange={(e) => handlePresetChange(e.target.value as PresetKey)}
                  className={inputClass}
                  data-component-id="provider-form-preset"
                >
                  <option value="deepseek">DeepSeek</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="kimi">Kimi</option>
                  <option value="kimi-code">Kimi Code</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="zai">Z.AI</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
            )}

            {/* Two-column layout for name + base URL */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>Name</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputClass}
                  placeholder="Provider name"
                />
              </div>
              <div>
                <label className={labelClass}>Base URL</label>
                <input
                  value={form.baseURL}
                  onChange={(e) => setForm({ ...form, baseURL: e.target.value })}
                  className={inputClass}
                  placeholder="https://api.example.com/v1"
                />
              </div>
            </div>

            {/* API Key */}
            <div>
              <label className={labelClass}>API Key</label>
              <input
                type="password"
                value={form.apiKey}
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                className={inputClass}
                placeholder={editingId ? 'Leave blank to keep current key' : 'Enter API key'}
              />
            </div>

            {/* Custom Headers */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className={labelClass + ' !mb-0'}>Custom Headers</label>
                <button
                  type="button"
                  className="text-[0.6875rem] text-muted-foreground hover:text-muted-foreground flex items-center gap-0.5 transition-colors"
                  onClick={() => setForm({ ...form, customHeaders: [...form.customHeaders, { key: '', value: '', _id: crypto.randomUUID() }] })}
                >
                  <Plus className="size-3" /> Add
                </button>
              </div>
              {form.customHeaders.length === 0 ? (
                <p className="text-[0.6875rem] text-muted-foreground italic">No custom headers</p>
              ) : (
                <div className="space-y-1.5">
                  {form.customHeaders.map((header, i) => (
                    <div key={header._id} className="flex gap-1.5 items-center">
                      <input
                        value={header.key}
                        onChange={(e) => {
                          const next = [...form.customHeaders]
                          next[i] = { ...next[i], key: e.target.value }
                          setForm({ ...form, customHeaders: next })
                        }}
                        className={inputClass + ' flex-1'}
                        placeholder="Header name"
                      />
                      <input
                        value={header.value}
                        onChange={(e) => {
                          const next = [...form.customHeaders]
                          next[i] = { ...next[i], value: e.target.value }
                          setForm({ ...form, customHeaders: next })
                        }}
                        className={inputClass + ' flex-[2]'}
                        placeholder="Value"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-9 w-9 p-0 shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() => {
                          const next = form.customHeaders.filter((_, j) => j !== i)
                          setForm({ ...form, customHeaders: next })
                        }}
                      >
                        <Minus className="size-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Default Model with fetch */}
            <div>
              <label className={labelClass}>Default Model</label>
              {isOpenRouterTarget(form.preset, form.baseURL) ? (
                <OpenRouterModelInput
                  value={form.defaultModel}
                  onChange={(id) => setForm({ ...form, defaultModel: id })}
                  inputClassName={inputClass}
                />
              ) : (
                <div className="flex gap-2">
                  {fetchedModels.length > 0 && !useCustomModel ? (
                    <select
                      value={form.defaultModel}
                      onChange={(e) => setForm({ ...form, defaultModel: e.target.value })}
                      className={inputClass + ' flex-1'}
                    >
                      {!fetchedModels.some(m => m.id === form.defaultModel) && form.defaultModel && (
                        <option value={form.defaultModel}>{form.defaultModel} (current)</option>
                      )}
                      {fetchedModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id}{m.isFree ? ' (free)' : m.owned_by ? ` (${m.owned_by})` : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={form.defaultModel}
                      onChange={(e) => setForm({ ...form, defaultModel: e.target.value })}
                      className={inputClass + ' flex-1'}
                      placeholder="e.g. deepseek-v4-flash"
                    />
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-9 text-xs gap-1.5 shrink-0"
                    onClick={handleFetchModels}
                    disabled={fetchingModels}
                  >
                    {fetchingModels ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                    Fetch Models
                  </Button>
                </div>
              )}
              {(() => {
                const suggested = (PRESETS[form.preset as keyof typeof PRESETS] as { models?: readonly string[] } | undefined)?.models ?? []
                return suggested.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span className="text-[0.625rem] uppercase tracking-wider text-muted-foreground mr-0.5">Suggested</span>
                    {suggested.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setForm({ ...form, defaultModel: m })}
                        className={`px-2 py-0.5 rounded-full text-[0.6875rem] border transition-colors ${form.defaultModel === m ? 'border-primary/40 bg-primary/10 text-foreground' : 'border-border/50 text-muted-foreground hover:text-foreground/80 hover:bg-accent/40'}`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                ) : null
              })()}
              {fetchedModels.length > 0 && !isOpenRouterTarget(form.preset, form.baseURL) && (
                <button
                  type="button"
                  className="text-[0.6875rem] text-muted-foreground hover:text-muted-foreground mt-1 underline"
                  onClick={() => setUseCustomModel(!useCustomModel)}
                >
                  {useCustomModel ? 'Use fetched models' : 'Enter model ID manually'}
                </button>
              )}
              {fetchError && (
                <p className="text-xs text-destructive mt-1">{fetchError}</p>
              )}
              {fetchedModels.length > 0 && !fetchError && !isOpenRouterTarget(form.preset, form.baseURL) && (
                <p className="text-[0.6875rem] text-muted-foreground mt-1">{fetchedModels.length} models available</p>
              )}
            </div>

            {/* Temperature */}
            <div>
              <label className={labelClass}>Temperature</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={form.temperature}
                  onChange={(e) => setForm({ ...form, temperature: e.target.value })}
                  className={inputClass + ' w-32'}
                  placeholder="Default"
                />
                {form.temperature !== '' && (
                  <button
                    type="button"
                    className="text-[0.6875rem] text-muted-foreground hover:text-foreground transition-colors"
                    onClick={() => setForm({ ...form, temperature: '' })}
                  >
                    Reset
                  </button>
                )}
              </div>
              <p className="text-[0.6875rem] text-muted-foreground mt-1">
                Controls randomness (0 = deterministic, 2 = most creative). Leave empty for model default.
              </p>
            </div>

            {editingId && form.defaultModel && (
              <ImageInputSetting
                providerId={editingId}
                modelId={form.defaultModel}
                overrides={config?.providers.find(p => p.id === editingId)?.modelCapabilities ?? {}}
                detected={fetchedModels.find(m => m.id === form.defaultModel)?.supportsImages}
              />
            )}

            {/* Actions */}
            <div className="flex gap-2 pt-2">
              <Button
                onClick={handleSubmit}
                disabled={!canSubmit || isSaving}
                data-component-id="provider-form-submit"
              >
                {isSaving ? 'Saving...' : editingId ? 'Save Changes' : 'Add Provider'}
              </Button>
              <Button
                variant="outline"
                onClick={handleTestConnection}
                disabled={testing || !form.defaultModel}
                className="gap-1.5"
                data-component-id="provider-form-test"
              >
                {testing ? <Loader2 className="size-3 animate-spin" /> : <Zap className="size-3" />}
                Test
              </Button>
              <Button variant="outline" onClick={closeForm} data-component-id="provider-form-cancel">Cancel</Button>
            </div>
            {testResult && (
              <div className={`text-sm rounded-md p-3 mt-1 ${testResult.ok ? 'bg-emerald-500/10 text-emerald-400' : 'bg-destructive/10 text-destructive'}`}>
                {testResult.ok ? (
                  <p><span className="font-medium">Success:</span> {testResult.reply}</p>
                ) : (
                  <p><span className="font-medium">Error:</span> {testResult.error}</p>
                )}
              </div>
            )}
          </div>
        </ScrollArea>
      ) : (
        /* ─── Provider List ─── */
        <ScrollArea className="flex-1">
          <div className="mx-auto max-w-2xl px-6 py-8">
            {providers.length === 0 && (
              <div className="text-center py-12">
                <EmptyHint size="sm" className="mb-4">No providers configured.</EmptyHint>
                <Hint className="mb-6">Using DeepSeek via environment variable as fallback.</Hint>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={openAdd}>
                  <Plus className="size-3" /> Add your first provider
                </Button>
              </div>
            )}

            {providers.length > 0 && (
              <ul className="divide-y divide-border/40 border-y border-border/40" data-component-id="provider-list">
                {providers.map((p) => {
                  const isDefault = defaultId === p.id
                  const headerCount = p.customHeaders ? Object.keys(p.customHeaders).length : 0
                  return (
                    <li key={p.id} className="group relative flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        className="-mx-3 min-w-0 flex-1 rounded-md px-3 py-3.5 text-left transition-colors duration-150 hover:bg-primary/[0.045] focus-visible:bg-primary/[0.045] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        data-component-id={`provider-row-${p.id}`}
                      >
                        <span className="flex items-baseline gap-2.5">
                          <span className={`font-prose text-[1.0625rem] leading-tight ${p.enabled === false ? 'text-muted-foreground line-through decoration-muted-foreground/50' : 'text-foreground'}`}>
                            {p.name}
                          </span>
                          {isDefault && <span className="font-prose text-[0.8125rem] italic text-primary">default</span>}
                          {p.enabled === false && <span className="font-prose text-[0.8125rem] italic text-muted-foreground">disabled</span>}
                        </span>
                        <span className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 text-[0.75rem] text-muted-foreground">
                          <span className="min-w-0 truncate font-mono text-[0.6875rem] text-foreground/75">{p.defaultModel || 'no default model'}</span>
                          <span aria-hidden="true" className="text-border">·</span>
                          <span className="min-w-0 truncate" title={p.baseURL}>{hostOf(p.baseURL)}</span>
                          <span aria-hidden="true" className="text-border">·</span>
                          <span className="font-mono text-[0.6875rem] tracking-tight" aria-label="API key ending">{p.apiKey}</span>
                          {headerCount > 0 && (
                            <>
                              <span aria-hidden="true" className="text-border">·</span>
                              <span>{headerCount} header{headerCount !== 1 ? 's' : ''}</span>
                            </>
                          )}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100">
                        {!isDefault && (
                          <Button size="sm" variant="ghost" className="size-7 p-0 text-muted-foreground hover:text-primary" title="Make default" aria-label={`Make ${p.name} the default provider`} onClick={() => setDefaultMutation.mutate(p.id)}>
                            <Star className="size-3.5" />
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" className="size-7 p-0 text-muted-foreground hover:text-foreground" title="Duplicate" aria-label={`Duplicate ${p.name}`} onClick={() => duplicateMutation.mutate(p.id)} disabled={duplicateMutation.isPending}>
                          <Copy className="size-3.5" />
                        </Button>
                        <Button size="sm" variant="ghost" className="size-7 p-0 text-muted-foreground hover:text-destructive" title="Delete" aria-label={`Delete ${p.name}`} onClick={() => deleteMutation.mutate(p.id)}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}

            {providers.length > 0 && (
              <button
                type="button"
                onClick={openAdd}
                className="-mx-3 mt-2 flex items-center gap-2 rounded-md px-3 py-2.5 text-[0.8125rem] text-muted-foreground transition-colors hover:bg-primary/[0.045] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                data-component-id="provider-add"
              >
                <Plus className="size-3.5" />
                Add provider
              </button>
            )}
          </div>
        </ScrollArea>
      )}

      {/* Creator */}
      <div className="px-6 py-3 border-t border-border/30 text-center">
        <span className="text-[0.625rem] text-muted-foreground">
          built by{' '}
          <a
            href="https://github.com/tealios/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-muted-foreground transition-colors underline underline-offset-2"
          >
            Tealios
          </a>
        </span>
      </div>
    </div>
  )
}

/**
 * Hook to fetch models for a given provider ID.
 * Used by SettingsPanel for the model override selector.
 */
export function useModelFetcher() {
  const [models, setModels] = useState<ModelOption[]>([])
  const [fetching, setFetching] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchModels = async (providerId: string) => {
    setFetching(true)
    setError(null)
    try {
      const result = await api.config.listModels(providerId)
      if (result.error) {
        setError(result.error)
        setModels([])
      } else {
        setModels(result.models)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch models')
      setModels([])
    } finally {
      setFetching(false)
    }
  }

  const reset = () => {
    setModels([])
    setError(null)
  }

  return { models, fetching, error, fetchModels, reset }
}

type ImageMode = 'auto' | 'yes' | 'no'

/**
 * Whether a model reads pasted images. "Auto" trusts provider metadata and
 * known model families; the override is for everything those miss. Applies
 * immediately (it isn't part of the provider form's Save).
 */
function ImageInputSetting({
  providerId,
  modelId,
  overrides,
  detected,
}: {
  providerId: string
  modelId: string
  overrides: Record<string, { images?: boolean }>
  detected?: boolean
}) {
  const queryClient = useQueryClient()
  const override = overrides[modelId]?.images
  const mode: ImageMode = override === true ? 'yes' : override === false ? 'no' : 'auto'
  const others = Object.entries(overrides).filter(([id, cap]) => id !== modelId && typeof cap.images === 'boolean')

  const mutation = useMutation({
    mutationFn: ({ model, images }: { model: string; images: boolean | null }) =>
      api.config.setModelImageSupport(providerId, model, images),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['global-config'] })
      await queryClient.invalidateQueries({ queryKey: ['model-capabilities'] })
    },
  })

  const autoHint = detected === true
    ? 'The provider reports this model reads images.'
    : detected === false
      ? 'The provider reports this model is text-only.'
      : 'Detected from provider metadata or the model name when possible.'

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label className="text-xs font-medium text-muted-foreground block">Image input</label>
        <SegmentedControl<ImageMode>
          value={mode}
          disabled={mutation.isPending}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'yes', label: 'Reads images' },
            { value: 'no', label: 'Text only' },
          ]}
          onChange={(next) => mutation.mutate({ model: modelId, images: next === 'auto' ? null : next === 'yes' })}
        />
      </div>
      <p className="text-[0.6875rem] text-muted-foreground mt-1">
        For <span className="font-mono">{modelId}</span>. {mode === 'auto' ? autoHint : 'Overrides detection.'} Pasted images only reach models that read them.
      </p>
      {others.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {others.map(([id, cap]) => (
            <li key={id} className="flex items-center gap-2 text-[0.6875rem] text-muted-foreground">
              <span className="font-mono truncate">{id}</span>
              <span>· {cap.images ? 'reads images' : 'text only'}</span>
              <button
                type="button"
                className="ml-auto hover:text-foreground transition-colors"
                disabled={mutation.isPending}
                onClick={() => mutation.mutate({ model: id, images: null })}
              >
                Reset
              </button>
            </li>
          ))}
        </ul>
      )}
      {mutation.error && (
        <p className="text-[0.6875rem] text-destructive mt-1">{mutation.error.message}</p>
      )}
    </div>
  )
}
