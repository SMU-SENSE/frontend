'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CheckCircle2, Clock3, Link2, RefreshCw, RotateCcw, Smartphone, Tablet } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { apiConfig, apiRequest } from '../../api/client'
import { useToast } from '../../components/ui/ToastProvider'
import styles from './GuardianCarePage.module.css'

type Entry = {
  id: number
  action: 'CREATE' | 'UPDATE' | 'DELETE'
  createdAt: string
  restoredAt: string | null
  beforeText: string | null
  afterText: string | null
  restorable: number
}

export type SyncDomain = 'board' | 'settings' | 'routines'
export type DeviceSyncStatus = 'UP_TO_DATE' | 'SERVED_UNCONFIRMED' | 'PENDING' | 'FAILED' | 'REVOKED'

export type SyncDevice = {
  id: number
  deviceId?: string
  name: string | null
  deviceType?: string
  status: string
  pairedAt?: string | null
  lastSeenAt: string | null
  servedVersion: number | null
  servedAt: string | null
  servedSyncVersion?: number | null
  servedSyncAt?: string | null
  appliedSyncVersion?: number | null
  appliedBoardVersion?: number | null
  appliedSettingsVersion?: number | null
  appliedRoutinesVersion?: number | null
  appliedAt?: string | null
  syncStatus?: DeviceSyncStatus
  pendingDomains?: SyncDomain[]
  offlineQueueCount?: number
  lastErrorCode?: string | null
  lastErrorMessage?: string | null
  appVersion?: string | null
  online?: boolean
}

export type DevicesSyncPayload = {
  version: number | null
  syncVersion?: number
  revisions?: {
    syncVersion: number
    boardVersion: number
    settingsVersion: number
    routinesVersion: number
    updatedAt: string
  }
  serverTime?: string
  devices: SyncDevice[]
}

const root = (id: number) => `/api/v1/me/aac-users/${id}/care-management`

const DOMAIN_LABELS: Record<SyncDomain, string> = {
  board: 'AAC 판',
  settings: '음성·격자',
  routines: '루틴',
}

const ACTION_LABELS: Record<Entry['action'], string> = {
  CREATE: '추가',
  UPDATE: '수정',
  DELETE: '삭제',
}

const SYNC_STATUS_META: Record<DeviceSyncStatus, { label: string; className: string }> = {
  UP_TO_DATE: { label: '최신 반영 완료', className: 'syncOk' },
  SERVED_UNCONFIRMED: { label: '기기 확인 대기', className: 'syncWarn' },
  PENDING: { label: '업데이트 필요', className: 'syncPending' },
  FAILED: { label: '동기화 오류', className: 'syncError' },
  REVOKED: { label: '연결 해제', className: 'syncMuted' },
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const normalized = /Z$|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`
  const date = new Date(normalized)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatKst(value: string | null | undefined): string {
  const date = parseDate(value)
  return date ? date.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }) : '기록 없음'
}

function formatRelative(value: string | null | undefined): string {
  const date = parseDate(value)
  if (!date) return '기록 없음'
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
  if (diffSec < 60) return '방금 전'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}분 전`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}시간 전`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 7) return `${diffDay}일 전`
  return date.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric' })
}

function deviceTypeLabel(type?: string): string {
  if (!type) return '연결 기기'
  const upper = type.toUpperCase()
  if (upper.includes('TABLET') || upper.includes('IPAD') || upper.includes('PAD')) return '태블릿'
  if (upper.includes('PHONE') || upper.includes('MOBILE') || upper.includes('ANDROID') || upper.includes('IOS')) return '휴대전화'
  if (upper.includes('WEB')) return '웹 기기'
  return '연결 기기'
}

function History({ userId }: { userId: number }) {
  const qc = useQueryClient()
  const { showToast } = useToast()
  const [filter, setFilter] = useState<'all' | Entry['action']>('all')
  const query = useQuery({
    queryKey: ['care-history', userId],
    queryFn: () => apiRequest<Entry[]>(root(userId) + '/history'),
    refetchOnWindowFocus: true,
  })
  const restore = useMutation({
    mutationFn: (id: number) => apiRequest(root(userId) + '/history/' + id + '/restore', { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['care-history', userId] })
      void qc.invalidateQueries({ queryKey: ['guardian-board', userId] })
      void qc.invalidateQueries({ queryKey: ['care-device-versions', userId] })
      showToast('삭제된 카드를 복구했어요.')
    },
    onError: e => {
      void query.refetch()
      showToast(e.message, 'error')
    },
  })

  const allEntries = query.data ?? []
  const entries = allEntries.filter(e => filter === 'all' || e.action === filter)
  const filterTabs: Array<{ id: 'all' | Entry['action']; label: string }> = [
    { id: 'all', label: `전체 ${allEntries.length}` },
    { id: 'CREATE', label: '추가' },
    { id: 'UPDATE', label: '수정' },
    { id: 'DELETE', label: '삭제' },
  ]

  return (
    <section className={styles.panel}>
      <div className={styles.panelHead}>
        <div>
          <span className={styles.eyebrow}>CARD HISTORY</span>
          <h2>카드 변경 이력</h2>
          <p>최근 100건 조회, 사용자별 최대 300건 보관돼요.</p>
        </div>
        <button
          className={styles.refresh}
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          type="button"
          aria-label="카드 변경 이력 새로고침"
        >
          <RefreshCw size={15} className={query.isFetching ? styles.spin : ''} />
          새로고침
        </button>
      </div>

      <div className={styles.filterPills} role="tablist" aria-label="변경 유형 필터">
        {filterTabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            className={filter === tab.id ? styles.filterActive : ''}
            onClick={() => setFilter(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {query.isError ? (
        <div className={styles.empty}>
          변경 이력을 불러오지 못했어요.
          <div className={styles.emptyAction}>
            <button type="button" className={styles.inlineRetry} onClick={() => void query.refetch()}>
              다시 시도
            </button>
          </div>
        </div>
      ) : query.isLoading ? (
        <p className={styles.empty}>불러오는 중이에요…</p>
      ) : entries.length ? (
        <div className={styles.historyList}>
          {entries.map(e => (
            <article key={e.id} className={styles.historyItem}>
              <div className={styles.historyBody}>
                <div className={styles.historyMeta}>
                  <span className={`${styles.actionBadge} ${styles[`action_${e.action}`]}`}>
                    {ACTION_LABELS[e.action]}
                  </span>
                  <time title={formatKst(e.createdAt)}>{formatRelative(e.createdAt)}</time>
                </div>
                <strong>
                  {e.beforeText && e.afterText && e.beforeText !== e.afterText
                    ? `${e.beforeText} → ${e.afterText}`
                    : e.afterText ?? e.beforeText ?? '카드'}
                </strong>
                {e.action === 'UPDATE' && e.beforeText === e.afterText ? (
                  <small>카테고리·음성·즐겨찾기 등 속성 변경</small>
                ) : null}
              </div>
              {e.restorable === 1 ? (
                <button
                  type="button"
                  className={styles.restoreButton}
                  disabled={restore.isPending}
                  onClick={() => {
                    if (window.confirm('삭제된 카드를 복구할까요? 원래 분류가 없으면 미분류로 복원돼요.')) {
                      restore.mutate(e.id)
                    }
                  }}
                >
                  <RotateCcw size={14} />
                  복구
                </button>
              ) : e.restoredAt ? (
                <span className={styles.restoredTag}>복구됨</span>
              ) : null}
            </article>
          ))}
        </div>
      ) : (
        <p className={styles.empty}>
          {filter === 'all' ? '표시할 변경 이력이 없어요.' : `${ACTION_LABELS[filter]} 이력이 없어요.`}
        </p>
      )}
      <p className={styles.weekFoot}>
        복구는 기존 카드를 덮어쓰지 않아요. 삭제된 사용 이력이나 사진 파일은 복구하지 못할 수 있어요.
      </p>
    </section>
  )
}

function DeviceStatus({ userId }: { userId: number }) {
  const query = useQuery({
    queryKey: ['care-device-versions', userId],
    queryFn: () => apiRequest<DevicesSyncPayload>(root(userId) + '/devices'),
    refetchInterval: 30_000,
  })

  const payload = query.data
  const revisions = payload?.revisions

  return (
    <section className={styles.panel} id="device-sync-center">
      <div className={styles.panelHead}>
        <div>
          <span className={styles.eyebrow}>DEVICE SYNC</span>
          <h2>기기 동기화 상태</h2>
          <p>AAC 판·음성·격자·루틴이 사용자 기기에 반영됐는지 확인해요.</p>
        </div>
        <button
          className={styles.refresh}
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          type="button"
          aria-label="기기 동기화 상태 새로고침"
        >
          <RefreshCw size={15} className={query.isFetching ? styles.spin : ''} />
          새로고침
        </button>
      </div>

      {revisions ? (
        <div className={styles.revisionBar} aria-label="현재 서버 동기화 버전">
          <div className={styles.revisionMain}>
            <span>서버 기준</span>
            <strong>동기화 v{revisions.syncVersion}</strong>
          </div>
          <div className={styles.domainChips}>
            <span>AAC 판 v{revisions.boardVersion}</span>
            <span>음성·격자 v{revisions.settingsVersion}</span>
            <span>루틴 v{revisions.routinesVersion}</span>
          </div>
        </div>
      ) : payload?.version != null ? (
        <div className={styles.revisionBar}>
          <div className={styles.revisionMain}>
            <span>서버 기준</span>
            <strong>AAC 판 v{payload.version}</strong>
          </div>
        </div>
      ) : null}

      {query.isError ? (
        <div className={styles.empty}>
          기기 동기화 정보를 불러오지 못했어요.
          <div className={styles.emptyAction}>
            <button type="button" className={styles.inlineRetry} onClick={() => void query.refetch()}>
              다시 시도
            </button>
          </div>
        </div>
      ) : !payload ? (
        <p className={styles.empty}>동기화 상태를 불러오는 중이에요…</p>
      ) : payload.devices.length ? (
        <div className={styles.syncDeviceList}>
          {payload.devices.map(d => {
            const derivedStatus: DeviceSyncStatus =
              d.syncStatus ??
              (d.status !== 'CONNECTED'
                ? 'REVOKED'
                : d.servedVersion != null && payload.version != null && d.servedVersion >= payload.version
                  ? 'SERVED_UNCONFIRMED'
                  : 'PENDING')
            const meta = SYNC_STATUS_META[derivedStatus]
            const pending = d.pendingDomains ?? []
            const isTablet = (d.deviceType ?? '').toUpperCase().includes('TABLET') || (d.deviceType ?? '').toUpperCase().includes('PAD')
            const StatusIcon =
              derivedStatus === 'UP_TO_DATE'
                ? CheckCircle2
                : derivedStatus === 'FAILED'
                  ? AlertCircle
                  : Clock3

            return (
              <article key={d.id} className={styles.syncDeviceCard}>
                <div className={styles.syncDeviceTop}>
                  <div className={styles.syncDeviceIdentity}>
                    <span className={styles.deviceIcon} aria-hidden="true">
                      {isTablet ? <Tablet size={18} /> : <Smartphone size={18} />}
                    </span>
                    <div>
                      <strong>{d.name || '이름 없는 기기'}</strong>
                      <small className={styles.deviceSub}>
                        <span
                          className={`${styles.presenceDot} ${d.online ? styles.presenceOn : styles.presenceOff}`}
                          aria-hidden="true"
                        />
                        {deviceTypeLabel(d.deviceType)} · {d.status !== 'CONNECTED' ? '해제됨' : d.online ? '최근 응답 있음' : '대기 중'}
                        {d.appVersion ? ` · v${d.appVersion}` : ''}
                      </small>
                    </div>
                  </div>
                  <span className={`${styles.syncPill} ${styles[meta.className]}`}>
                    <StatusIcon size={13} aria-hidden="true" />
                    {meta.label}
                  </span>
                </div>

                {pending.length > 0 && d.status === 'CONNECTED' ? (
                  <div className={styles.pendingRow}>
                    <span>미반영 항목</span>
                    <div className={styles.pendingChips}>
                      {pending.map(domain => (
                        <small key={domain}>{DOMAIN_LABELS[domain]}</small>
                      ))}
                    </div>
                  </div>
                ) : null}

                {derivedStatus === 'FAILED' && (d.lastErrorMessage || d.lastErrorCode) ? (
                  <p className={styles.syncErrorNote}>
                    {d.lastErrorMessage || '기기에 변경 사항을 적용하는 중 문제가 발생했어요.'}
                    {d.lastErrorCode ? ` (${d.lastErrorCode})` : ''}
                  </p>
                ) : null}

                <dl className={styles.syncMetaGrid}>
                  <div>
                    <dt>마지막 신호</dt>
                    <dd title={formatKst(d.lastSeenAt)}>{formatRelative(d.lastSeenAt)}</dd>
                  </div>
                  <div>
                    <dt>적용 완료</dt>
                    <dd title={formatKst(d.appliedAt)}>
                      {d.appliedSyncVersion != null ? `v${d.appliedSyncVersion} · ${formatRelative(d.appliedAt)}` : '아직 미확인'}
                    </dd>
                  </div>
                  <div>
                    <dt>서버 전달</dt>
                    <dd title={formatKst(d.servedSyncAt ?? d.servedAt)}>
                      {d.servedSyncVersion != null
                        ? `v${d.servedSyncVersion} · ${formatRelative(d.servedSyncAt ?? d.servedAt)}`
                        : d.servedVersion != null
                          ? `판 v${d.servedVersion} · ${formatRelative(d.servedAt)}`
                          : '기록 없음'}
                    </dd>
                  </div>
                </dl>

                {d.offlineQueueCount && d.offlineQueueCount > 0 ? (
                  <div className={styles.queueNotice}>
                    오프라인 대기 사용 기록 {d.offlineQueueCount}건이 재연결 후 전송될 예정이에요.
                  </div>
                ) : null}
              </article>
            )
          })}
        </div>
      ) : (
        <div className={styles.empty}>
          연결한 AAC 사용자 기기가 없어요. 기기를 연결하면 설정 반영 여부를 여기서 바로 확인할 수 있어요.
          <div className={styles.emptyAction}>
            <Link href="/connect" className={styles.inlineLink}>
              <Link2 size={15} />
              기기 연결하기
            </Link>
          </div>
        </div>
      )}

      <p className={styles.weekFoot}>
        ‘최신 반영 완료’는 사용자 기기가 적용 확인(ACK)을 보낸 경우에만 표시해요. ‘기기 확인 대기’는 서버 전달까지만 확인된 상태예요.
      </p>
    </section>
  )
}

export function GuardianManagementPanel({ userId }: { userId: number }) {
  if (apiConfig.useMockApi) return null
  return (
    <div className={styles.twoColumns}>
      <DeviceStatus userId={userId} />
      <History userId={userId} />
    </div>
  )
}
