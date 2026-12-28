export interface NetworkSnapshot {
  online: boolean
  degraded: boolean
  lastErrorMessage: string | null
  lastRecoveredAt: number | null
  retryCounter: number
}

type Listener = () => void

let state: NetworkSnapshot = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  degraded: false,
  lastErrorMessage: null,
  lastRecoveredAt: null,
  retryCounter: 0,
}

const listeners = new Set<Listener>()
let listenersBound = false

function emit() {
  for (const listener of listeners) listener()
}

function setState(patch: Partial<NetworkSnapshot>) {
  state = { ...state, ...patch }
  emit()
}

function bindBrowserEvents() {
  if (listenersBound || typeof window === 'undefined') return
  listenersBound = true
  window.addEventListener('online', () => {
    const wasDown = !state.online || state.degraded
    setState({
      online: true,
      degraded: false,
      lastErrorMessage: null,
      lastRecoveredAt: wasDown ? Date.now() : state.lastRecoveredAt,
      retryCounter: state.retryCounter + 1,
    })
  })
  window.addEventListener('offline', () => {
    setState({
      online: false,
      lastErrorMessage: '인터넷 연결이 끊어졌어요. 연결되면 자동으로 다시 시도해요.',
    })
  })
}

export const networkStatus = {
  subscribe(listener: Listener) {
    bindBrowserEvents()
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  getSnapshot(): NetworkSnapshot {
    return state
  },
  getServerSnapshot(): NetworkSnapshot {
    return {
      online: true,
      degraded: false,
      lastErrorMessage: null,
      lastRecoveredAt: null,
      retryCounter: 0,
    }
  },
  reportFailure(message: string) {
    bindBrowserEvents()
    const online = typeof navigator === 'undefined' ? state.online : navigator.onLine
    if (!online) {
      setState({
        online: false,
        degraded: false,
        lastErrorMessage: '인터넷 연결이 끊어졌어요. 연결되면 다시 불러올게요.',
      })
      return
    }
    setState({
      online: true,
      degraded: true,
      lastErrorMessage: message || '서버와의 연결이 잠시 원활하지 않아요.',
    })
  },
  reportSuccess() {
    if (!state.degraded && state.online && !state.lastErrorMessage) return
    setState({
      online: true,
      degraded: false,
      lastErrorMessage: null,
      lastRecoveredAt: Date.now(),
    })
  },
  clearRecoveredBanner() {
    if (state.lastRecoveredAt === null) return
    setState({ lastRecoveredAt: null })
  },
  triggerRetry() {
    setState({ retryCounter: state.retryCounter + 1 })
  },
}
