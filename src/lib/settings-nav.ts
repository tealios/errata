/**
 * Open Settings at a given section from anywhere (e.g. a link inside a panel).
 * The story route opens the Settings view; SettingsView consumes the pending
 * section once its sections have rendered and scrolls to it.
 */

const EVENT = 'errata:open-settings'
let pending: string | null = null

export function openSettingsAt(sectionId: string) {
  pending = sectionId
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { sectionId } }))
}

export function takePendingSettingsSection(): string | null {
  const id = pending
  pending = null
  return id
}

export function onOpenSettings(handler: (sectionId: string) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<{ sectionId: string }>).detail.sectionId)
  window.addEventListener(EVENT, listener)
  return () => window.removeEventListener(EVENT, listener)
}
