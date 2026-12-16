/**
 * Settings > Storage: lets the user move the story folder. Main-process side of the
 * errata:storage:* IPC channels (renderer types in src/lib/desktop.ts). The folder choice
 * itself lives in data-location.ts; a switch restarts the app so the server picks it up.
 */
import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import {
  applyPendingCopy,
  defaultDataDir,
  folderHasErrataData,
  loadDataLocationPrefs,
  saveDataLocationPrefs,
  validateDataDir,
} from './data-location'
import { errataDataDir } from './sidecar'

export interface DesktopStorageInfo {
  current: string
  defaultDir: string
  isCustom: boolean
}

export interface DesktopFolderChoice {
  path: string
  hasData: boolean
  error: string | null
}

let targetWindow: BrowserWindow | null = null
let wired = false

function installDir(): string {
  const exe = app.getPath('exe')
  // macOS: the executable sits in Errata.app/Contents/MacOS; guard the whole bundle.
  return process.platform === 'darwin' ? resolve(exe, '..', '..', '..') : dirname(exe)
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
  return norm(a) === norm(b)
}

/**
 * Boot step, before the server starts: finish a pending copy, then make sure the folder
 * exists. If a custom folder is unreachable (unplugged drive, removed share), offer to
 * fall back to the default rather than starting on an empty folder.
 */
export function prepareDataDir(): void {
  const userData = app.getPath('userData')
  let prefs = loadDataLocationPrefs(userData)
  try {
    prefs = applyPendingCopy(userData, prefs)
  } catch (err) {
    dialog.showErrorBox(
      'Could not copy your stories',
      `Errata could not copy your stories into the new folder:\n\n${err instanceof Error ? err.message : String(err)}\n\nThey are still in the old folder. Errata will keep using that one.`,
    )
    saveDataLocationPrefs(userData, { customDir: prefs.pendingCopyFrom && !samePath(prefs.pendingCopyFrom, defaultDataDir(userData)) ? prefs.pendingCopyFrom : null })
    return
  }

  const dir = errataDataDir()
  try {
    mkdirSync(dir, { recursive: true })
  } catch (err) {
    if (!prefs.customDir) throw err
    const choice = dialog.showMessageBoxSync({
      type: 'warning',
      title: 'Story folder unavailable',
      message: 'Errata cannot reach your story folder.',
      detail: `${dir}\n\nIf it is on a drive that is not connected, connect it and start Errata again.`,
      buttons: ['Quit', 'Use the default folder'],
      defaultId: 0,
      cancelId: 0,
    })
    if (choice === 0) {
      app.exit(0)
      return
    }
    saveDataLocationPrefs(userData, { customDir: null })
    mkdirSync(errataDataDir(), { recursive: true })
  }
}

export function setupStorage(window: BrowserWindow) {
  targetWindow = window
  if (wired) return
  wired = true

  ipcMain.handle('errata:storage:get', (): DesktopStorageInfo => {
    const userData = app.getPath('userData')
    const prefs = loadDataLocationPrefs(userData)
    return { current: errataDataDir(), defaultDir: defaultDataDir(userData), isCustom: prefs.customDir !== null }
  })

  ipcMain.handle('errata:storage:choose', async (): Promise<DesktopFolderChoice | null> => {
    const opts: Electron.OpenDialogOptions = {
      title: 'Choose a folder for your stories',
      defaultPath: errataDataDir(),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    }
    const result = targetWindow && !targetWindow.isDestroyed()
      ? await dialog.showOpenDialog(targetWindow, opts)
      : await dialog.showOpenDialog(opts)
    if (result.canceled || result.filePaths.length === 0) return null
    const path = result.filePaths[0]
    return { path, hasData: folderHasErrataData(path), error: validateDataDir(path, { installDir: installDir() }) }
  })

  /** Switch to `path` (null = default) and restart. Returns an error message if refused. */
  ipcMain.handle('errata:storage:set', (_e, path: string | null): { error: string | null } => {
    const userData = app.getPath('userData')
    const target = path ?? defaultDataDir(userData)
    if (path !== null) {
      const error = validateDataDir(path, { installDir: installDir() })
      if (error) return { error }
    }
    const current = errataDataDir()
    if (samePath(target, current)) return { error: null }

    const customDir = path === null || samePath(path, defaultDataDir(userData)) ? null : path
    const copy = !folderHasErrataData(target) && folderHasErrataData(current)
    saveDataLocationPrefs(userData, copy ? { customDir, pendingCopyFrom: current } : { customDir })

    app.relaunch()
    app.quit()
    return { error: null }
  })

  ipcMain.handle('errata:storage:open', async () => {
    await shell.openPath(errataDataDir())
  })
}
