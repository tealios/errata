/**
 * Where the desktop app keeps stories. Defaults to <userData>/data; the user can pick any
 * other folder in Settings > Storage. The choice lives in <userData>/data-location.json
 * (outside the data folder itself, so it can be read before the server starts).
 *
 * Switching folders takes effect on restart. If the new folder is empty, the current data
 * is copied there on the next boot, before the server starts, and the old folder is left
 * untouched. A folder that already holds Errata data is used as is, never overwritten.
 *
 * Folders inside the install directory are refused: the Windows installer deletes its
 * install directory on every update, which would take the stories with it.
 *
 * No Electron imports here so the logic stays unit-testable.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

export interface DataLocationPrefs {
  /** Absolute path chosen by the user, or null for the default under userData. */
  customDir: string | null
  /** Set when switching to an empty folder: copy this folder's data over on next boot. */
  pendingCopyFrom?: string
}

const PREFS_FILE = 'data-location.json'

export function defaultDataDir(userData: string): string {
  return join(userData, 'data')
}

export function resolveDataDir(userData: string, prefs: DataLocationPrefs): string {
  return prefs.customDir ?? defaultDataDir(userData)
}

export function loadDataLocationPrefs(userData: string): DataLocationPrefs {
  try {
    const parsed = JSON.parse(readFileSync(join(userData, PREFS_FILE), 'utf-8'))
    const prefs: DataLocationPrefs = {
      customDir: typeof parsed.customDir === 'string' && isAbsolute(parsed.customDir) ? parsed.customDir : null,
    }
    if (typeof parsed.pendingCopyFrom === 'string') prefs.pendingCopyFrom = parsed.pendingCopyFrom
    return prefs
  } catch {
    return { customDir: null }
  }
}

export function saveDataLocationPrefs(userData: string, prefs: DataLocationPrefs): void {
  mkdirSync(userData, { recursive: true })
  writeFileSync(join(userData, PREFS_FILE), JSON.stringify(prefs, null, 2))
}

function isInside(child: string, parent: string): boolean {
  const norm = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
  const rel = relative(norm(parent), norm(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Returns a user-facing reason the folder can't be used, or null if it's fine. */
export function validateDataDir(dir: string, opts: { installDir: string }): string | null {
  if (!dir || !isAbsolute(dir)) return 'Pick a folder by its full path.'
  if (isInside(dir, opts.installDir)) {
    return 'That folder is inside the Errata install folder, which is wiped on every update. Pick a folder outside it, such as one next to it.'
  }
  return null
}

export function folderHasErrataData(dir: string): boolean {
  return existsSync(join(dir, 'config.json')) || existsSync(join(dir, 'stories'))
}

/**
 * Run at boot, before the server starts. Copies pending data into the chosen folder if
 * that folder has no Errata data yet, then clears the pending flag. Returns the new prefs.
 */
export function applyPendingCopy(userData: string, prefs: DataLocationPrefs): DataLocationPrefs {
  if (!prefs.pendingCopyFrom) return prefs
  const target = resolveDataDir(userData, prefs)
  const from = prefs.pendingCopyFrom
  if (existsSync(from) && !folderHasErrataData(target) && !isInside(target, from)) {
    mkdirSync(target, { recursive: true })
    cpSync(from, target, { recursive: true, errorOnExist: false, force: false })
  }
  const next: DataLocationPrefs = { customDir: prefs.customDir }
  saveDataLocationPrefs(userData, next)
  return next
}
