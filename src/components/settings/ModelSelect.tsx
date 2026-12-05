import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { formatContextLength, formatTokenPrice } from '@/lib/model-format'
import { ModelCombobox, type ModelOption } from './ModelCombobox'

interface ModelSelectProps {
  providerId: string | null
  value: string | null
  onChange: (modelId: string | null) => void
  disabled?: boolean
  /** Label for "no override": Default or Inherit. */
  defaultLabel?: string
  /** What "no override" resolves to, shown beside the label. */
  inheritedModel?: string | null
  className?: string
  ariaLabel?: string
}

const isOpenRouter = (p?: { preset: string; baseURL: string }) =>
  !!p && (p.preset === 'openrouter' || /openrouter\.ai/i.test(p.baseURL))

/**
 * A provider's models in the shared searchable picker. OpenRouter models gain
 * their catalogue names, per-million prices and context length; other
 * providers list ids, and any id can be typed in.
 */
export function ModelSelect({
  providerId,
  value,
  onChange,
  disabled,
  defaultLabel = 'Default',
  inheritedModel,
  className,
  ariaLabel,
}: ModelSelectProps) {
  const { data: globalConfig } = useQuery({
    queryKey: ['global-config'],
    queryFn: () => api.config.getProviders(),
  })
  const provider = globalConfig?.providers.find((p) => p.id === providerId)
  const openRouter = isOpenRouter(provider)

  const { data, isLoading } = useQuery({
    queryKey: ['provider-models', providerId],
    queryFn: () => api.config.listModels(providerId!),
    enabled: !!providerId,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  })
  const { data: catalog } = useQuery({
    queryKey: ['openrouter-catalog'],
    queryFn: () => api.config.openRouterCatalog(),
    enabled: openRouter,
    staleTime: 60 * 60 * 1000,
  })

  const options = useMemo<ModelOption[]>(() => {
    const byId = new Map((catalog?.models ?? []).map((m) => [m.id, m]))
    return (data?.models ?? []).map((m) => {
      const c = byId.get(m.id)
      const price = c ? formatTokenPrice(c.promptPrice, c.completionPrice) : m.isFree ? 'Free' : null
      const ctx = formatContextLength(c?.contextLength)
      return {
        id: m.id,
        ...(c?.name ? { name: c.name } : {}),
        meta: [ctx, price].filter(Boolean).join(' · ') || undefined,
      }
    })
  }, [data, catalog])

  if (!providerId) {
    return (
      <div className={className}>
        <div className="flex h-[28px] items-center rounded-md border border-border/30 px-2.5 text-[0.75rem] text-muted-foreground/70">No provider</div>
      </div>
    )
  }

  const inherited = inheritedModel
    ? (options.find((o) => o.id === inheritedModel)?.name ?? inheritedModel)
    : null

  return (
    <ModelCombobox
      className={className}
      ariaLabel={ariaLabel}
      options={options}
      value={value}
      onChange={onChange}
      loading={isLoading}
      error={data?.error && options.length === 0 ? data.error : null}
      disabled={disabled}
      nullOption={{ label: defaultLabel, hint: inherited }}
      allowCustom
      placeholder={openRouter ? 'Search, e.g. claude, deepseek, free' : 'Search or type a model id'}
    />
  )
}
