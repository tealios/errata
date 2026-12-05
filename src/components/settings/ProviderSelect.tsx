import type { GlobalConfigSafe } from '@/lib/api/types'
import { cn } from '@/lib/utils'

interface ProviderSelectProps {
  value: string | null
  globalConfig: GlobalConfigSafe | null
  onChange: (providerId: string | null) => void
  disabled?: boolean
  inheritLabel?: string
  className?: string
  ariaLabel?: string
}

export function ProviderSelect({ value, globalConfig, onChange, disabled, inheritLabel, className, ariaLabel }: ProviderSelectProps) {
  const defaultProvider = globalConfig?.defaultProviderId
    ? globalConfig.providers.find(p => p.id === globalConfig.defaultProviderId)
    : null

  const emptyLabel = inheritLabel
    ? inheritLabel
    : defaultProvider
      ? `${defaultProvider.name} (default)`
      : 'DeepSeek (env)'

  return (
    <select
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
      aria-label={ariaLabel}
      className={cn(
        'h-[28px] w-full truncate rounded-md border border-border/40 bg-transparent px-2 text-[0.75rem] focus:border-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:opacity-50',
        value ? 'text-foreground/90' : 'text-muted-foreground',
        className,
      )}
      disabled={disabled}
    >
      <option value="">
        {emptyLabel}
      </option>
      {(globalConfig?.providers ?? []).map((p) => (
        <option key={p.id} value={p.id}>{p.name}{p.enabled ? '' : ' (off)'}</option>
      ))}
    </select>
  )
}
