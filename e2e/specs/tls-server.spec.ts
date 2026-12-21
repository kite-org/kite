import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
} from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { TLSSocket } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const specDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(specDir, '../..')
const kiteBinary = resolve(repoRoot, 'kite')

interface HTTPSResponse {
  status: number
  body: string
  peerCN: string
  fingerprint256: string
}

function generateSelfSignedCert(dir: string, cn: string, mtimeOffsetSec = 0) {
  mkdirSync(dir, { recursive: true })
  const certPath = join(dir, 'tls.crt')
  const keyPath = join(dir, 'tls.key')

  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      `/CN=${cn}`,
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: 'pipe' },
  )

  if (mtimeOffsetSec !== 0) {
    const t = new Date(Date.now() + mtimeOffsetSec * 1000)
    utimesSync(certPath, t, t)
    utimesSync(keyPath, t, t)
  }

  return {
    certPath,
    keyPath,
    certPem: readFileSync(certPath),
  }
}

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to allocate port')))
        return
      }
      const { port } = addr
      server.close((err) => (err ? reject(err) : resolvePort(port)))
    })
  })
}

function httpsGet(port: number, path: string, ca: Buffer): Promise<HTTPSResponse> {
  return new Promise((resolveRes, reject) => {
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'GET',
        ca,
        agent: false,
      },
      (res) => {
        const socket = res.socket as TLSSocket
        const peer = socket.getPeerCertificate()
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          resolveRes({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            peerCN: String(peer.subject?.CN ?? ''),
            fingerprint256: peer.fingerprint256 ?? '',
          })
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

function httpGetStatus(port: number, path: string): Promise<number | 'error'> {
  return new Promise((resolveStatus) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'GET',
        agent: false,
      },
      (res) => {
        res.resume()
        res.on('end', () => resolveStatus(res.statusCode ?? 0))
      },
    )
    req.on('error', () => resolveStatus('error'))
    req.end()
  })
}

async function waitForHTTPSReady(
  port: number,
  ca: Buffer,
  child: ChildProcess,
  getLogs: () => string,
): Promise<HTTPSResponse> {
  const deadline = Date.now() + 30_000
  let lastErr: unknown
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Kite exited unexpectedly with code ${child.exitCode}:\n${getLogs()}`,
      )
    }
    try {
      const res = await httpsGet(port, '/healthz', ca)
      if (res.status === 200) {
        return res
      }
      lastErr = new Error(`Unexpected status ${res.status}: ${res.body}`)
    } catch (err) {
      lastErr = err
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(
    `Timed out waiting for HTTPS server on port ${port}: ${String(lastErr)}\n${getLogs()}`,
  )
}

async function stopProcess(child: ChildProcess) {
  if (child.exitCode !== null) {
    return
  }
  await new Promise<void>((resolveStop) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
    }, 5_000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolveStop()
    })
    child.kill('SIGTERM')
  })
}

test('serves HTTPS with self-signed certificate and hot-reloads on rotation', async ({
  browser,
}) => {
  expect(
    existsSync(kiteBinary),
    `Expected built kite binary at ${kiteBinary}`,
  ).toBe(true)

  const workDir = mkdtempSync(join(tmpdir(), 'kite-e2e-tls-'))
  const tlsDir = join(workDir, 'tls')
  const homeDir = join(workDir, 'home')
  const pluginDir = join(workDir, 'plugins')
  mkdirSync(tlsDir, { recursive: true })
  mkdirSync(homeDir, { recursive: true })
  mkdirSync(pluginDir, { recursive: true })

  // Mirror Kubernetes Secret volume layout: tls.crt -> ..data/tls.crt, ..data -> v1
  const cert1 = generateSelfSignedCert(join(tlsDir, 'v1'), 'kite-e2e-cert-1')
  symlinkSync('v1', join(tlsDir, '..data'))
  const certFile = join(tlsDir, 'tls.crt')
  const keyFile = join(tlsDir, 'tls.key')
  symlinkSync(join('..data', 'tls.crt'), certFile)
  symlinkSync(join('..data', 'tls.key'), keyFile)

  const port = await getFreePort()
  let logs = ''
  const child = spawn(kiteBinary, ['-v', '1'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(port),
      DB_TYPE: 'sqlite',
      DB_DSN: join(workDir, 'kite.db'),
      HOME: homeDir,
      PLUGIN_DIR: pluginDir,
      DISABLE_VERSION_CHECK: 'true',
      JWT_SECRET: 'kite-e2e-tls-jwt-secret',
      KITE_ENCRYPT_KEY: 'kite-e2e-tls-encrypt-key',
      TLS_CERT_FILE: certFile,
      TLS_KEY_FILE: keyFile,
      KUBECONFIG: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (d: Buffer) => {
    logs += d.toString('utf8')
  })
  child.stderr.on('data', (d: Buffer) => {
    logs += d.toString('utf8')
  })

  try {
    // 1. HTTPS serves /healthz with initial self-signed certificate
    const initialRes = await waitForHTTPSReady(
      port,
      cert1.certPem,
      child,
      () => logs,
    )
    expect(initialRes.status).toBe(200)
    expect(initialRes.peerCN).toBe('kite-e2e-cert-1')
    expect(initialRes.fingerprint256).toBeTruthy()

    // 2. Plain HTTP is rejected on the TLS port
    const plainHTTPResult = await httpGetStatus(port, '/healthz')
    expect(plainHTTPResult).not.toBe(200)

    // 3. Browser loads Kite UI over HTTPS
    const context = await browser.newContext({ ignoreHTTPSErrors: true })
    try {
      const page = await context.newPage()
      const response = await page.goto(`https://127.0.0.1:${port}/`, {
        waitUntil: 'domcontentloaded',
      })
      expect(response?.status()).toBe(200)
      await expect(page.locator('#root')).toBeAttached()
    } finally {
      await context.close()
    }

    // 4. Rotate certificate atomically (Kubernetes Secret symlink swap) and verify hot reload
    const cert2 = generateSelfSignedCert(
      join(tlsDir, 'v2'),
      'kite-e2e-cert-2',
      2,
    )
    const tmpLink = join(tlsDir, '..data_tmp')
    symlinkSync('v2', tmpLink)
    renameSync(tmpLink, join(tlsDir, '..data'))

    const rotatedRes = await httpsGet(port, '/healthz', cert2.certPem)
    expect(rotatedRes.status).toBe(200)
    expect(rotatedRes.peerCN).toBe('kite-e2e-cert-2')
    expect(rotatedRes.fingerprint256).toBeTruthy()
    expect(rotatedRes.fingerprint256).not.toBe(initialRes.fingerprint256)
    expect(child.exitCode).toBeNull()
  } finally {
    await stopProcess(child)
    rmSync(workDir, { recursive: true, force: true })
  }
})
