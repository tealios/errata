/**
 * Sidecar lifecycle: Errata's HTTP server is the existing Bun-compiled binary. The
 * Electron main process spawns it as a child, bound to localhost on an ephemeral port,
 * with its data directory pointed at the OS userData path. The renderer then loads the
 * server over http://127.0.0.1:<port>.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync, chmodSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { get as httpGet } from 'node:http'
import { app } from 'electron'
import { loadDataLocationPrefs, resolveDataDir } from './data-location'

export interface SidecarHandle {
  port: number
  child: ChildProcess
  stop: () => void
}

const PREFERRED_DESKTOP_PORT = 3000

/**
 * The story/data directory the server runs against. Shared with the updater's backup.
 * Honors the folder picked in Settings > Storage (see data-location.ts).
 */
export function errataDataDir(): string {
  const userData = app.getPath('userData')
  return resolveDataDir(userData, loadDataLocationPrefs(userData))
}

/** Ask the OS for a TCP port on loopback, then release it before spawning the sidecar. */
function reservePort(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.on('error', reject)
    srv.listen(port, '127.0.0.1', () => {
      const addr = srv.address()
      if (addr && typeof addr === 'object') {
        const { port } = addr
        srv.close(() => resolve(port))
      } else {
        srv.close(() => reject(new Error('Could not determine a free port')))
      }
    })
  })
}

/**
 * Prefer a stable port so Electron localStorage keeps the same origin across
 * app launches. If another process already owns it, fall back to an OS-assigned
 * port so the app can still start.
 */
async function findSidecarPort(): Promise<number> {
  try {
    return await reservePort(PREFERRED_DESKTOP_PORT)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'EADDRINUSE' && code !== 'EACCES') throw err
    console.warn(`[desktop] Port ${PREFERRED_DESKTOP_PORT} is unavailable; using an ephemeral port. UI preferences may not persist for this launch.`)
    return reservePort(0)
  }
}

/**
 * Locate the bundled Bun binary. Packaged: copied via extraResources into
 * <resources>/server. Dev: produced by `bun run build-electron` into dist/server.
 */
function resolveBinaryPath(): string {
  const binaryName = process.platform === 'win32' ? 'errata.exe' : 'errata'
  const base = app.isPackaged
    ? join(process.resourcesPath, 'server')
    : join(app.getAppPath(), 'dist', 'server')
  return join(base, binaryName)
}

/** Poll /api/health until the server answers 200 or the timeout elapses. */
function waitForHealth(port: number, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = httpGet(
        { host: '127.0.0.1', port, path: '/api/health', timeout: 2_000 },
        (res) => {
          res.resume()
          if (res.statusCode === 200) return resolve()
          retry()
        },
      )
      req.on('error', retry)
      req.on('timeout', () => req.destroy())
    }
    const retry = () => {
      if (Date.now() > deadline) {
        reject(new Error(`Errata server did not become healthy within ${timeoutMs}ms`))
        return
      }
      setTimeout(attempt, 250)
    }
    attempt()
  })
}

/** Kill the child process tree. taskkill is needed on Windows to reap descendants. */
function killTree(child: ChildProcess) {
  if (!child.pid || child.killed) return
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
    } catch {
      /* best effort */
    }
  } else {
    try {
      child.kill('SIGTERM')
    } catch {
      /* best effort */
    }
  }
}

export interface StartSidecarOptions {
  /** Called if the server process exits before stop() was requested. */
  onUnexpectedExit?: (code: number | null) => void
}

export async function startSidecar(options: StartSidecarOptions = {}): Promise<SidecarHandle> {
  const binaryPath = resolveBinaryPath()
  if (!existsSync(binaryPath)) {
    throw new Error(
      `Errata server binary not found at ${binaryPath}. Run "bun run build-electron" first.`,
    )
  }

  // extraResources can drop the executable bit on macOS/Linux; restore it.
  if (process.platform !== 'win32') {
    try {
      chmodSync(binaryPath, 0o755)
    } catch {
      /* may already be executable */
    }
  }

  const port = await findSidecarPort()
  const dataDir = errataDataDir()

  const child = spawn(binaryPath, [], {
    cwd: dirname(binaryPath),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      // Nitro reads NITRO_PORT/PORT and NITRO_HOST/HOST. Bind loopback only.
      PORT: String(port),
      NITRO_PORT: String(port),
      HOST: '127.0.0.1',
      NITRO_HOST: '127.0.0.1',
      DATA_DIR: dataDir,
    },
  })

  child.stdout?.on('data', (d) => process.stdout.write(`[errata] ${d}`))
  child.stderr?.on('data', (d) => process.stderr.write(`[errata] ${d}`))

  let stopped = false
  child.on('exit', (code) => {
    if (!stopped) options.onUnexpectedExit?.(code)
  })

  const stop = () => {
    stopped = true
    killTree(child)
  }

  try {
    await waitForHealth(port)
  } catch (err) {
    stop()
    throw err
  }

  return { port, child, stop }
}
