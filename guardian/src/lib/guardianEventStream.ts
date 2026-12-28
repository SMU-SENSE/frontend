import { apiConfig } from '../api/client'

export type GuardianStreamEventName =
  | 'BOARD_UPDATED'
  | 'SETTINGS_UPDATED'
  | 'STATUS_UPDATED'
  | 'CARD_USED'
  | 'ALERT'

type ListenerMap = Partial<Record<GuardianStreamEventName, (event: MessageEvent<string>) => void>>

interface SharedStreamEntry {
  source: EventSource
  subscribers: Set<ListenerMap>
  forwarders: Record<GuardianStreamEventName, (event: Event) => void>
}

const ALL_EVENTS: GuardianStreamEventName[] = [
  'BOARD_UPDATED',
  'SETTINGS_UPDATED',
  'STATUS_UPDATED',
  'CARD_USED',
  'ALERT',
]

const streams = new Map<number, SharedStreamEntry>()

/**
 * Shares a single EventSource per AAC user across simultaneously mounted
 * guardian components (e.g. DashboardPage + NotificationBell) so opening `/`
 * creates 1 SSE stream instead of duplicate parallel connections.
 */
export function subscribeGuardianEvents(userId: number, listeners: ListenerMap): () => void {
  if (typeof window === 'undefined' || apiConfig.useMockApi || typeof EventSource === 'undefined') {
    return () => {}
  }

  let entry = streams.get(userId)
  if (!entry) {
    const source = new EventSource(`${apiConfig.baseUrl}/api/v1/me/aac-users/${userId}/events`, {
      withCredentials: true,
    })
    const subscribers = new Set<ListenerMap>()
    const forwarders = {} as Record<GuardianStreamEventName, (event: Event) => void>

    for (const eventName of ALL_EVENTS) {
      const handler = (raw: Event) => {
        const msg = raw as MessageEvent<string>
        for (const sub of subscribers) {
          sub[eventName]?.(msg)
        }
      }
      forwarders[eventName] = handler
      source.addEventListener(eventName, handler)
    }

    source.onerror = () => {
      // Browser EventSource handles backoff reconnection automatically.
    }

    entry = { source, subscribers, forwarders }
    streams.set(userId, entry)
  }

  entry.subscribers.add(listeners)

  return () => {
    const current = streams.get(userId)
    if (!current) return
    current.subscribers.delete(listeners)
    if (current.subscribers.size === 0) {
      for (const eventName of ALL_EVENTS) {
        current.source.removeEventListener(eventName, current.forwarders[eventName])
      }
      current.source.close()
      streams.delete(userId)
    }
  }
}
