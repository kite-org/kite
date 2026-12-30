import { filterResources, type DemoState } from './mock-fetch'

type Listener = (ev: Event | MessageEvent | CloseEvent) => void

class DemoWebSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3

  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3

  url: string
  protocol = ''
  extensions = ''
  bufferedAmount = 0
  binaryType: BinaryType = 'blob'
  readyState = DemoWebSocket.CONNECTING

  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  onclose: ((ev: CloseEvent) => void) | null = null

  private timers: number[] = []
  private inputBuffer = ''
  private mode: 'logs' | 'terminal' = 'terminal'
  private state: DemoState
  private clusterName = 'prod-us-east'
  private podKey = ''

  constructor(url: string | URL, state: DemoState) {
    super()
    this.url = String(url)
    this.state = state

    const parsed = new URL(this.url, window.location.origin)
    this.clusterName =
      parsed.searchParams.get('x-cluster-name') ||
      parsed.searchParams.get('cluster') ||
      'prod-us-east'
    if (!this.state.clusters[this.clusterName]) {
      this.clusterName = 'prod-us-east'
    }

    const logsMatch = parsed.pathname.match(/^\/api\/v1\/logs\/([^/]+)\/([^/]+)\/ws$/)
    if (logsMatch) {
      this.mode = 'logs'
      this.podKey = `${decodeURIComponent(logsMatch[1])}/${decodeURIComponent(logsMatch[2])}`
    } else {
      this.mode = 'terminal'
    }

    const openTimer = window.setTimeout(() => {
      if (this.readyState !== DemoWebSocket.CONNECTING) return
      this.readyState = DemoWebSocket.OPEN
      this.emit('open', new Event('open'))

      if (this.mode === 'logs') {
        this.startLogStream()
      } else {
        this.sendTerminal(
          'Kite Demo Shell (read-only simulation)\r\nType `kubectl get pods`, `kubectl get nodes`, or `help`.\r\n$ '
        )
      }
    }, 80)
    this.timers.push(openTimer)
  }

  private emit(type: 'open' | 'message' | 'error' | 'close', ev: Event) {
    this.dispatchEvent(ev)
    const handler = this[`on${type}` as const] as Listener | null
    if (typeof handler === 'function') {
      handler.call(this, ev)
    }
  }

  private emitJson(payload: Record<string, unknown>) {
    if (this.readyState !== DemoWebSocket.OPEN) return
    const ev = new MessageEvent('message', { data: JSON.stringify(payload) })
    this.emit('message', ev)
  }

  private startLogStream() {
    const dataset = this.state.clusters[this.clusterName]
    const lines = dataset?.logs[this.podKey] || [
      `${new Date().toISOString()} INF container started in demo mode (${this.podKey})`,
      `${new Date().toISOString()} INF listening on :8080`,
      `${new Date().toISOString()} INF GET /healthz 200 1ms`,
    ]
    lines.forEach((line, idx) => {
      const t = window.setTimeout(() => {
        this.emitJson({ type: 'log', data: line })
      }, idx * 45)
      this.timers.push(t)
    })

    const heartbeat = window.setInterval(() => {
      if (this.readyState !== DemoWebSocket.OPEN) return
      this.emitJson({
        type: 'log',
        data: `${new Date().toISOString()} INF GET /healthz 200 1ms`,
      })
    }, 6000)
    this.timers.push(heartbeat)
  }

  private sendTerminal(text: string) {
    this.emitJson({ type: 'stdout', data: text })
  }

  private runDemoCommand(cmd: string) {
    const trimmed = cmd.trim()
    const dataset = this.state.clusters[this.clusterName]

    if (!trimmed) {
      this.sendTerminal('$ ')
      return
    }
    if (trimmed === 'help') {
      this.sendTerminal(
        'Available demo commands:\r\n  kubectl get pods\r\n  kubectl get nodes\r\n  uname -a\r\n  clear\r\n$ '
      )
      return
    }
    if (trimmed === 'clear') {
      this.sendTerminal('\x1b[2J\x1b[H$ ')
      return
    }
    if (trimmed === 'uname -a') {
      this.sendTerminal(
        'Linux kite-demo-pod 6.8.0-49-generic #49-Ubuntu SMP x86_64 GNU/Linux\r\n$ '
      )
      return
    }
    if (trimmed.startsWith('kubectl get pod')) {
      const pods = dataset?.resources.pods || []
      const header = 'NAMESPACE       NAME                                      STATUS\r\n'
      const rows = pods
        .map((p) => {
          const ns = (p.metadata.namespace || 'default').padEnd(15)
          const name = p.metadata.name.padEnd(41)
          const cs = (p.status?.containerStatuses as Array<{ state?: { waiting?: { reason?: string } } }>)?.[0]
          const st = cs?.state?.waiting?.reason || String(p.status?.phase || 'Running')
          return `${ns} ${name} ${st}`
        })
        .join('\r\n')
      this.sendTerminal(`${header}${rows}\r\n$ `)
      return
    }
    if (trimmed.startsWith('kubectl get node')) {
      const nodes = dataset?.resources.nodes || []
      const header = 'NAME              STATUS   VERSION\r\n'
      const rows = nodes
        .map((n) => `${n.metadata.name.padEnd(17)} Ready    v1.31.4`)
        .join('\r\n')
      this.sendTerminal(`${header}${rows}\r\n$ `)
      return
    }
    this.sendTerminal(
      `demo: command "${trimmed}" is simulated only. Try \`kubectl get pods\` or \`help\`.\r\n$ `
    )
  }

  send(raw: string | ArrayBufferLike | Blob | ArrayBufferView) {
    if (this.mode !== 'terminal' || typeof raw !== 'string') return
    try {
      const msg = JSON.parse(raw) as { type?: string; data?: string }
      if (msg.type !== 'stdin' || typeof msg.data !== 'string') return
      const data = msg.data
      if (data === '\r' || data === '\n') {
        this.sendTerminal('\r\n')
        const cmd = this.inputBuffer
        this.inputBuffer = ''
        this.runDemoCommand(cmd)
      } else if (data === '\x7f' || data === '\b') {
        if (this.inputBuffer.length > 0) {
          this.inputBuffer = this.inputBuffer.slice(0, -1)
          this.sendTerminal('\b \b')
        }
      } else if (data === '\x03') {
        this.inputBuffer = ''
        this.sendTerminal('^C\r\n$ ')
      } else {
        this.inputBuffer += data
        this.sendTerminal(data)
      }
    } catch {
      // ignore non-json frames
    }
  }

  close(code = 1000, reason = '') {
    if (this.readyState === DemoWebSocket.CLOSED) return
    this.timers.forEach((id) => {
      window.clearTimeout(id)
      window.clearInterval(id)
    })
    this.timers = []
    this.readyState = DemoWebSocket.CLOSED
    this.emit('close', new CloseEvent('close', { code, reason, wasClean: true }))
  }
}

class DemoEventSource extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2

  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSED = 2

  url: string
  withCredentials = false
  readyState = DemoEventSource.OPEN

  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null

  constructor(url: string | URL, state: DemoState, init?: EventSourceInit) {
    super()
    this.url = String(url)
    this.withCredentials = Boolean(init?.withCredentials)

    const parsed = new URL(this.url, window.location.origin)
    const watchMatch = parsed.pathname.match(/^\/api\/v1\/([^/]+)\/([^/]+)\/watch$/)
    const clusterName =
      parsed.searchParams.get('x-cluster-name') ||
      parsed.searchParams.get('cluster') ||
      'prod-us-east'

    window.setTimeout(() => {
      if (this.readyState === DemoEventSource.CLOSED) return
      const ev = new Event('open')
      this.dispatchEvent(ev)
      this.onopen?.(ev)

      if (watchMatch) {
        const [, resourceType, rawNs] = watchMatch
        const ns = decodeURIComponent(rawNs)
        const dataset = state.clusters[clusterName] || state.clusters['prod-us-east']
        const items = filterResources(
          dataset?.resources[resourceType] || [],
          ns,
          parsed
        )
        for (const item of items) {
          this.dispatchEvent(
            new MessageEvent('added', { data: JSON.stringify(item) })
          )
        }
      }
    }, 30)
  }

  close() {
    this.readyState = DemoEventSource.CLOSED
  }
}

export function installDemoStreams(state: DemoState) {
  const OriginalWebSocket = window.WebSocket
  const OriginalEventSource = window.EventSource

  const PatchedWebSocket = function (
    this: unknown,
    url: string | URL,
    protocols?: string | string[]
  ) {
    const parsed = new URL(String(url), window.location.origin)
    if (parsed.pathname.startsWith('/api/')) {
      return new DemoWebSocket(url, state)
    }
    return new OriginalWebSocket(url, protocols)
  } as unknown as typeof WebSocket

  Object.assign(PatchedWebSocket, {
    CONNECTING: 0,
    OPEN: 1,
    CLOSING: 2,
    CLOSED: 3,
  })
  window.WebSocket = PatchedWebSocket

  const PatchedEventSource = function (
    this: unknown,
    url: string | URL,
    init?: EventSourceInit
  ) {
    const parsed = new URL(String(url), window.location.origin)
    if (parsed.pathname.startsWith('/api/')) {
      return new DemoEventSource(url, state, init)
    }
    return new OriginalEventSource(url, init)
  } as unknown as typeof EventSource

  Object.assign(PatchedEventSource, {
    CONNECTING: 0,
    OPEN: 1,
    CLOSED: 2,
  })
  window.EventSource = PatchedEventSource
}
