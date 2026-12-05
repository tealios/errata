/** Dollars without trailing noise: 3 → "3", 1.1 → "1.10", 0.075 → "0.075". */
function usd(n: number): string {
  if (Number.isInteger(n)) return String(n)
  const s = n.toFixed(3).replace(/0+$/, '')
  const [whole, frac = ''] = s.split('.')
  return `${whole}.${frac.padEnd(2, '0')}`
}

/** "$0.27 / $1.10" (USD per million input / output tokens), "Free", or null when unknown. */
export function formatTokenPrice(prompt: number | undefined, completion: number | undefined): string | null {
  if (prompt == null && completion == null) return null
  if (!prompt && !completion) return 'Free'
  return `$${usd(prompt ?? 0)} / $${usd(completion ?? 0)}`
}

/** 128000 → "128K", 1048576 → "1M". */
export function formatContextLength(tokens: number | undefined): string | null {
  if (!tokens || tokens <= 0) return null
  if (tokens >= 1_000_000) {
    const m = Math.round((tokens / 1_000_000) * 10) / 10
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`
  }
  return `${Math.round(tokens / 1000)}K`
}
