import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTempDir } from '../setup'
import {
  applyPendingCopy,
  folderHasErrataData,
  loadDataLocationPrefs,
  resolveDataDir,
  saveDataLocationPrefs,
  validateDataDir,
} from '../../desktop/data-location'

let tmp: { path: string; cleanup: () => Promise<void> }

beforeEach(async () => {
  tmp = await createTempDir()
})
afterEach(async () => {
  await tmp.cleanup()
})

describe('desktop data location', () => {
  it('defaults to userData/data when no custom folder is set', () => {
    const userData = join(tmp.path, 'userData')
    expect(resolveDataDir(userData, { customDir: null })).toBe(join(userData, 'data'))
  })

  it('uses the custom folder when one is set', () => {
    const custom = join(tmp.path, 'mine')
    expect(resolveDataDir(join(tmp.path, 'userData'), { customDir: custom })).toBe(custom)
  })

  it('round-trips prefs and tolerates a missing or broken file', () => {
    const userData = join(tmp.path, 'userData')
    expect(loadDataLocationPrefs(userData)).toEqual({ customDir: null })

    mkdirSync(userData, { recursive: true })
    writeFileSync(join(userData, 'data-location.json'), '{nope')
    expect(loadDataLocationPrefs(userData)).toEqual({ customDir: null })

    const custom = join(tmp.path, 'mine')
    saveDataLocationPrefs(userData, { customDir: custom, pendingCopyFrom: join(userData, 'data') })
    expect(loadDataLocationPrefs(userData)).toEqual({ customDir: custom, pendingCopyFrom: join(userData, 'data') })
  })

  it('rejects relative paths and folders inside the install directory', () => {
    const installDir = join(tmp.path, 'Programs', 'Errata')
    expect(validateDataDir('stories', { installDir })).toMatch(/full path/i)
    expect(validateDataDir(installDir, { installDir })).toMatch(/install/i)
    expect(validateDataDir(join(installDir, 'data'), { installDir })).toMatch(/install/i)
    expect(validateDataDir(join(tmp.path, 'Programs', 'Errata Stories'), { installDir })).toBeNull()
  })

  it('detects existing Errata data in a folder', () => {
    const dir = join(tmp.path, 'x')
    expect(folderHasErrataData(dir)).toBe(false)
    mkdirSync(join(dir, 'stories'), { recursive: true })
    expect(folderHasErrataData(dir)).toBe(true)
  })

  it('copies pending data into an empty target once, then clears the flag', () => {
    const userData = join(tmp.path, 'userData')
    const from = join(userData, 'data')
    const to = join(tmp.path, 'mine')
    mkdirSync(join(from, 'stories', 'st-abc'), { recursive: true })
    writeFileSync(join(from, 'config.json'), '{"a":1}')
    writeFileSync(join(from, 'stories', 'st-abc', 'meta.json'), '{}')

    const prefs = { customDir: to, pendingCopyFrom: from }
    const next = applyPendingCopy(userData, prefs)

    expect(readFileSync(join(to, 'config.json'), 'utf-8')).toBe('{"a":1}')
    expect(existsSync(join(to, 'stories', 'st-abc', 'meta.json'))).toBe(true)
    expect(existsSync(join(from, 'config.json'))).toBe(true) // original left in place
    expect(next).toEqual({ customDir: to })
    expect(loadDataLocationPrefs(userData)).toEqual({ customDir: to })
  })

  it('never copies over a target that already holds Errata data', () => {
    const userData = join(tmp.path, 'userData')
    const from = join(userData, 'data')
    const to = join(tmp.path, 'mine')
    mkdirSync(from, { recursive: true })
    writeFileSync(join(from, 'config.json'), '{"old":true}')
    mkdirSync(to, { recursive: true })
    writeFileSync(join(to, 'config.json'), '{"keep":true}')

    applyPendingCopy(userData, { customDir: to, pendingCopyFrom: from })
    expect(readFileSync(join(to, 'config.json'), 'utf-8')).toBe('{"keep":true}')
  })
})
