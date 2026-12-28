'use client'

import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, RefreshCw, WifiOff } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { networkStatus } from '../../lib/networkStatus'
import styles from './NetworkStatusBanner.module.css'

export function NetworkStatusBanner() {
  const queryClient = useQueryClient()
  const snap = useSyncExternalStore(
    networkStatus.subscribe,
    networkStatus.getSnapshot,
    networkStatus.getServerSnapshot,
  )
  const [retrying, setRetrying] = useState(false)
  const lastRetryRef = useRef(snap.retryCounter)

  useEffect(() => {
    if (snap.retryCounter !== lastRetryRef.current && snap.online) {
      lastRetryRef.current = snap.retryCounter
      void queryClient.refetchQueries({ type: 'active' })
    }
  }, [snap.retryCounter, snap.online, queryClient])

  useEffect(() => {
    if (!snap.lastRecoveredAt || !snap.online || snap.degraded) return
    const timer = window.setTimeout(() => {
      networkStatus.clearRecoveredBanner()
    }, 3500)
    return () => window.clearTimeout(timer)
  }, [snap.lastRecoveredAt, snap.online, snap.degraded])

  const showOffline = !snap.online
  const showDegraded = snap.online && snap.degraded
  const showRecovered = snap.online && !snap.degraded && snap.lastRecoveredAt !== null

  if (!showOffline && !showDegraded && !showRecovered) return null

  const handleRetry = async () => {
    setRetrying(true)
    try {
      await queryClient.refetchQueries({ type: 'active' })
      if (typeof navigator === 'undefined' || navigator.onLine) {
        networkStatus.reportSuccess()
      }
    } finally {
      setRetrying(false)
    }
  }

  return (
    <div className={styles.wrap} role="status" aria-live="polite">
      {showOffline ? (
        <div className={`${styles.banner} ${styles.offline}`}>
          <span className={styles.icon} aria-hidden="true"><WifiOff size={18} /></span>
          <span className={styles.text}>{snap.lastErrorMessage ?? '인터넷 연결이 끊어졌어요. 연결되면 자동으로 다시 시도해요.'}</span>
          <button type="button" className={styles.retry} disabled={retrying} onClick={() => void handleRetry()}>
            <RefreshCw size={14} className={retrying ? styles.spin : ''} />
            다시 시도
          </button>
        </div>
      ) : showDegraded ? (
        <div className={`${styles.banner} ${styles.degraded}`}>
          <span className={styles.icon} aria-hidden="true"><AlertTriangle size={18} /></span>
          <span className={styles.text}>{snap.lastErrorMessage ?? '서버 연결이 잠시 지연되고 있어요. 작성 중인 내용은 그대로 유지돼요.'}</span>
          <button type="button" className={styles.retry} disabled={retrying} onClick={() => void handleRetry()}>
            <RefreshCw size={14} className={retrying ? styles.spin : ''} />
            다시 시도
          </button>
        </div>
      ) : (
        <div className={`${styles.banner} ${styles.recovered}`}>
          <span className={styles.icon} aria-hidden="true"><CheckCircle2 size={18} /></span>
          <span className={styles.text}>연결이 복구되어 최신 상태를 확인했어요.</span>
        </div>
      )}
    </div>
  )
}
