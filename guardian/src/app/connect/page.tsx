'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CheckCircle2, ChevronLeft, Hash, QrCode, Smartphone, Tablet, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { aacUserApi } from '../../api/aacUsers'
import { apiConfig, apiRequest } from '../../api/client'
import { guardianLiveApi } from '../../api/guardianLive'
import { ErrorState, PageLoader } from '../../components/ui/AsyncState'
import { useToast } from '../../components/ui/ToastProvider'
import type { DevicesSyncPayload, DeviceSyncStatus } from '../../views/guardian/GuardianManagement'

const SYNC_LABELS: Record<DeviceSyncStatus, { label: string; tone: string }> = {
  UP_TO_DATE: { label: '최신 반영 완료', tone: 'is-ok' },
  SERVED_UNCONFIRMED: { label: '기기 확인 대기', tone: 'is-warn' },
  PENDING: { label: '업데이트 필요', tone: 'is-pending' },
  FAILED: { label: '동기화 오류', tone: 'is-error' },
  REVOKED: { label: '연결 해제', tone: 'is-muted' },
}

function deviceTypeLabel(type?: string) {
  const upper = (type ?? '').toUpperCase()
  if (upper.includes('TABLET') || upper.includes('IPAD') || upper.includes('PAD')) return '태블릿'
  if (upper.includes('PHONE') || upper.includes('MOBILE') || upper.includes('ANDROID') || upper.includes('IOS')) return '휴대전화'
  if (upper.includes('WEB')) return '웹 기기'
  return '연결 기기'
}

function parseUtc(value: string | null | undefined) {
  if (!value) return null
  const normalized = /Z$|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`
  const date = new Date(normalized)
  return Number.isNaN(date.getTime()) ? null : date
}

function relativeTime(value: string | null | undefined) {
  const date = parseUtc(value)
  if (!date) return '접속 기록 없음'
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
  if (diffSec < 60) return '방금 전'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}분 전`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}시간 전`
  return date.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric' })
}

export default function ConnectionManagementPage() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const users = useQuery({ queryKey: ['aac-users'], queryFn: aacUserApi.list })
  const user = users.data?.find((item) => item.active) ?? users.data?.[0] ?? null
  const devices = useQuery({
    queryKey: ['paired-devices', user?.id],
    queryFn: () => guardianLiveApi.devices(user!.id),
    enabled: Boolean(user),
    refetchInterval: 5000,
  })
  const canCheckSync = Boolean(user) && !apiConfig.useMockApi && apiConfig.baseUrl === ''
  const syncView = useQuery({
    queryKey: ['care-device-versions', user?.id],
    queryFn: () => apiRequest<DevicesSyncPayload>(`/api/v1/me/aac-users/${user!.id}/care-management/devices`),
    enabled: canCheckSync,
    refetchInterval: 30_000,
  })
  const revoke = useMutation({
    mutationFn: (deviceId: number) => guardianLiveApi.revokeDevice(user!.id, deviceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['paired-devices', user?.id] })
      void queryClient.invalidateQueries({ queryKey: ['guardian-devices', user?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', user?.id] })
      showToast('사용자 기기 연결을 해제했어요.')
    },
    onError: (error) => showToast(error.message, 'error'),
  })

  if (users.isLoading || (user && devices.isLoading)) return <PageLoader label="사용자 연결 정보를 불러오는 중이에요." />
  const error = users.error ?? devices.error
  if (error) return <ErrorState message={error.message} onRetry={() => { void users.refetch(); void devices.refetch() }} />
  if (!user) return <ErrorState message="연결할 AAC 사용자가 없어요." onRetry={() => void users.refetch()} />

  const connected = devices.data ?? []
  const syncById = new Map((syncView.data?.devices ?? []).map((item) => [item.id, item]))

  return (
    <main className="gp-connect-manager">
      <header className="gp-connect-manager__head">
        <Link href="/settings" aria-label="환경 설정으로 돌아가기"><ChevronLeft size={26} /></Link>
        <div>
          <span className="gp-connect-eyebrow">DEVICE PAIRING</span>
          <h1>사용자 연결 관리</h1>
          <p>{user.name}님 기기에서 별도 로그인 없이 QR 또는 6자리 코드로 연결해요.</p>
        </div>
      </header>

      <section className="gp-connect-manager__methods" aria-label="사용자 기기 연결 방식">
        <Link href="/connect/qr" className="gp-connect-method">
          <span><QrCode size={32} /></span>
          <strong>QR 연결</strong>
          <small>화면에 생성된 QR 코드를 사용자 기기 카메라로 스캔해요.</small>
          <b>QR 생성하기</b>
        </Link>
        <div className="gp-connect-or" aria-hidden="true">또는</div>
        <Link href="/connect/code" className="gp-connect-method">
          <span><Hash size={32} /></span>
          <strong>초대 코드</strong>
          <small>6자리 숫자 코드를 발급하고 사용자 기기에 입력해요.</small>
          <b>초대 코드 생성하기</b>
        </Link>
      </section>

      <section className="gp-connect-manager__devices">
        <div className="gp-connect-manager__devices-head">
          <div>
            <h2>연결된 사용자 기기</h2>
            <p>{connected.length ? `${connected.length}대의 기기가 등록되어 있어요.` : '아직 연결된 사용자 기기가 없어요.'}</p>
          </div>
          <span className={connected.length ? 'is-connected' : ''}>
            {connected.length ? <><CheckCircle2 size={14} aria-hidden /> 연결 {connected.length}대</> : '연결 대기'}
          </span>
        </div>

        {connected.length ? (
          <div className="gp-connect-device-list">
            {connected.map((device) => {
              const syncInfo = syncById.get(device.id)
              const syncMeta = syncInfo?.syncStatus ? SYNC_LABELS[syncInfo.syncStatus] : null
              const isTablet = (device.deviceType ?? '').toUpperCase().includes('TABLET') || (device.deviceType ?? '').toUpperCase().includes('PAD')
              const seenDate = parseUtc(device.lastSeenAt)
              const kstSeen = seenDate ? seenDate.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }) : undefined
              return (
                <article key={device.id}>
                  <span className="gp-connect-device-icon" aria-hidden>
                    {isTablet ? <Tablet size={22} /> : <Smartphone size={22} />}
                  </span>
                  <div className="gp-connect-device-body">
                    <div className="gp-connect-device-title">
                      <strong>{device.deviceName || '사용자 기기'}</strong>
                      {syncMeta ? <span className={`gp-connect-sync-pill ${syncMeta.tone}`}>{syncMeta.label}</span> : null}
                    </div>
                    <small title={kstSeen}>
                      {deviceTypeLabel(device.deviceType)} · {device.lastSeenAt ? `최근 신호 ${relativeTime(device.lastSeenAt)}` : '신호 기록 없음'}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="gp-connect-revoke"
                    aria-label={`${device.deviceName || '사용자 기기'} 연결 해제`}
                    disabled={revoke.isPending}
                    onClick={() => {
                      if (window.confirm(`${device.deviceName || '사용자 기기'}의 연결을 해제할까요? 다시 연결하려면 새 QR이나 초대 코드가 필요해요.`)) {
                        revoke.mutate(device.id)
                      }
                    }}
                  >
                    <Trash2 size={18} />
                  </button>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="gp-connect-manager__empty">
            <Smartphone size={34} />
            <strong>사용자 기기에서 연결을 마치면 여기에 표시돼요.</strong>
            <span>QR 스캔 또는 6자리 초대 코드 중 편한 방법을 선택해 주세요.</span>
          </div>
        )}

        {canCheckSync ? (
          <Link href="/settings/care#device-sync-center" className="gp-connect-sync-link">
            기기 동기화 상태 자세히 보기 <ArrowRight size={16} />
          </Link>
        ) : null}
      </section>
    </main>
  )
}
