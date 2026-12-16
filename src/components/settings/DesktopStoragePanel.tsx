/**
 * Desktop-only Storage controls: shows where stories live and lets the user move them.
 * Renders nothing in the browser build or in desktop builds without the storage bridge.
 *
 * Picking a folder asks for confirmation inline, then restarts the app. An empty folder
 * gets a copy of the current stories on the next launch (the old folder is left alone); a
 * folder that already holds Errata data is used as is. See desktop/storage.ts.
 *
 * No em dashes in copy, per project convention.
 */
import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import {
  getDesktopBridge,
  onDesktopBridgeReady,
  type DesktopFolderChoice,
  type DesktopStorageInfo,
  type ErrataDesktop,
} from '@/lib/desktop'
import { SectionHeading, SettingsCard, SettingRow } from './primitives'

const primaryBtn =
  'flex items-center gap-1.5 rounded-md bg-foreground px-2.5 py-1 text-[0.6875rem] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40'
const ghostBtn =
  'flex items-center gap-1.5 rounded-md px-2 py-1 text-[0.6875rem] text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground/70 disabled:opacity-40'

/** Pending switch: a chosen folder, or the default (path null). */
type Pending = { path: string | null; hasData: boolean }

export function hasDesktopStorage(bridge: ErrataDesktop | null): boolean {
  return !!bridge?.getStorage && !!bridge.setStorageFolder && !!bridge.chooseStorageFolder
}

export function DesktopStorageControls() {
  const [bridge, setBridge] = useState<ErrataDesktop | null>(() => getDesktopBridge())
  const [info, setInfo] = useState<DesktopStorageInfo | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(
    () =>
      onDesktopBridgeReady((b) => {
        setBridge(b)
        b.getStorage?.().then(setInfo).catch(() => {})
      }),
    [],
  )

  if (!hasDesktopStorage(bridge) || !info) return null

  const choose = async () => {
    setError(null)
    const choice: DesktopFolderChoice | null = await bridge!.chooseStorageFolder!()
    if (!choice) return
    if (choice.error) {
      setError(choice.error)
      return
    }
    setPending({ path: choice.path, hasData: choice.hasData })
  }

  const confirm = async () => {
    if (!pending) return
    setBusy(true)
    setError(null)
    try {
      const result = await bridge!.setStorageFolder!(pending.path)
      if (result.error) setError(result.error)
      // On success the app restarts; nothing else to do.
    } finally {
      setBusy(false)
    }
  }

  const pendingPath = pending ? (pending.path ?? info.defaultDir) : null

  return (
    <div>
      <SectionHeading label="Storage" />
      <SettingsCard>
        <SettingRow label="Story folder" description={info.isCustom ? 'A folder you chose.' : 'The default folder for this computer.'}>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {bridge!.openStorageFolder && (
              <button type="button" className={ghostBtn} onClick={() => bridge!.openStorageFolder!()}>
                <FolderOpen className="size-3" />
                Open
              </button>
            )}
            <button type="button" className={ghostBtn} onClick={choose} disabled={busy}>
              Change...
            </button>
            {info.isCustom && (
              <button
                type="button"
                className={ghostBtn}
                onClick={() => {
                  setError(null)
                  setPending({ path: null, hasData: true })
                }}
                disabled={busy}
              >
                Use default
              </button>
            )}
          </div>
        </SettingRow>
        <div className="px-3 py-2.5">
          <p className="break-all font-mono text-[0.6875rem] leading-relaxed text-muted-foreground">{info.current}</p>
        </div>
        {pending && pendingPath && (
          <div className="space-y-2 px-3 py-2.5">
            <p className="text-[0.75rem] text-foreground/80">
              Move to <span className="break-all font-mono text-[0.6875rem]">{pendingPath}</span>?
            </p>
            <p className="text-[0.625rem] leading-snug text-muted-foreground">
              {pending.path === null
                ? 'Errata will restart and use the default folder. Your chosen folder is left as it is.'
                : pending.hasData
                  ? 'That folder already has Errata stories in it. Errata will restart and use them. Your current folder is left as it is.'
                  : 'Errata will restart and copy your stories there. The current folder is left as it is, so you can delete it once you are happy.'}
            </p>
            <div className="flex items-center justify-end gap-1.5">
              <button type="button" className={ghostBtn} onClick={() => setPending(null)} disabled={busy}>
                Cancel
              </button>
              <button type="button" className={primaryBtn} onClick={confirm} disabled={busy}>
                Restart and switch
              </button>
            </div>
          </div>
        )}
      </SettingsCard>
      {error && <p className="mt-1.5 px-3 text-[0.625rem] leading-snug text-destructive">{error}</p>}
      <p className="mt-1.5 px-3 text-[0.625rem] leading-snug text-muted-foreground">
        Folders inside the Errata install folder can't be used, because updates replace everything in it.
      </p>
    </div>
  )
}
