import type { ImagePrice } from '@/lib/api'

/** Dollars with at least two decimals and no more than needed (max 4). */
function usd(n: number): string {
  if (n >= 10) return Number.isInteger(n) ? String(n) : n.toFixed(2)
  const s = n.toFixed(4).replace(/0+$/, '')
  const [whole, frac = ''] = s.split('.')
  return `${whole}.${frac.padEnd(2, '0')}`
}

/** "$0.022 / image", "$0.0075–0.055 / image", "$30 / M tokens". Null when unknown. */
export function formatImagePrice(price: ImagePrice | undefined | null): string | null {
  if (!price) return null
  if (price.to === 0) return 'Free'
  const perMillion = price.unit === 'token'
  const scale = perMillion ? 1_000_000 : 1
  const from = usd(price.from * scale)
  const to = usd(price.to * scale)
  const amount = from === to ? `$${from}` : `$${from}–${to}`
  const unit = perMillion ? 'M tokens' : price.unit === 'megapixel' ? 'MP' : price.unit
  return `${amount} / ${unit}`
}
