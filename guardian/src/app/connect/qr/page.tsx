'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { CheckCircle2, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import qrcode from '../../../lib/vendor/qrcode.mjs'

function createLocalQrDataUrl(payload: string) {
  const code = qrcode(0, 'M')
  code.addData(payload, 'Byte')
  code.make()
  return code.createDataURL(8, 4)
}

import { aacUserApi } from '../../../api/aacUsers'
import { ApiError, apiConfig } from '../../../api/client'
import { guardianLiveApi, type PairingResponse } from '../../../api/guardianLive'
import { ConnectionShell } from '../../../components/connect/ConnectionShell'
import { ErrorState, PageLoader } from '../../../components/ui/AsyncState'
import { useToast } from '../../../components/ui/ToastProvider'

export default function QrConnectionPage() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const users = useQuery({ queryKey: ['aac-users'], queryFn: aacUserApi.list })
  const user = users.data?.find((item) => item.active) ?? users.data?.[0] ?? null
  const pairing = useQuery({
    queryKey: ['device-pairing', user?.id],
    queryFn: () => guardianLiveApi.issuePairing(user!.id),
    enabled: Boolean(user),
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const [seconds, setSeconds] = useState(0)
  const pairingStatus = useQuery({
    queryKey: ['device-pairing-status', user?.id, pairing.data?.pairingId],
    queryFn: async (): Promise<'ACTIVE' | 'USED' | 'EXPIRED'> => {
      try {
        const current = await guardianLiveApi.currentPairing(user!.id)
        if (current.pairingId === pairing.data!.pairingId) {
          if (current.status === 'USED') return 'USED'
          if (current.status === 'ACTIVE') return 'ACTIVE'
        }
        return 'EXPIRED'
      } catch (error) {
        if (error instanceof ApiError && [404, 410].includes(error.status)) return 'EXPIRED'
        throw error
      }
    },
    enabled: Boolean(user && pairing.data) && !apiConfig.useMockApi,
    refetchInterval: (query) => (query.state.data === 'USED' ? false : 3500),
  })

  useEffect(() => {
    const value = pairing.data
    if (!value) return
    const update = () => setSeconds(Math.max(0, Math.floor((new Date(value.expiresAt).getTime() - Date.now()) / 1000)))
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [pairing.data])

  const refresh = useMutation({
    mutationFn: () => guardianLiveApi.refreshPairing(user!.id),
    onSuccess: (value) => {
      queryClient.setQueryData<PairingResponse>(['device-pairing', user?.id], value)
      queryClient.removeQueries({ queryKey: ['device-pairing-status', user?.id] })
      showToast('새 QR 연결 정보를 발급했어요.')
    },
    onError: (error) => showToast(error.message, 'error'),
  })

  const time = useMemo(() => {
    const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
    const ss = String(seconds % 60).padStart(2, '0')
    return `${mm}:${ss}`
  }, [seconds])

  if (users.isLoading || pairing.isLoading) return <PageLoader label="QR 연결 정보를 발급하는 중이에요." />
  const error = users.error ?? pairing.error
  if (error) return <ErrorState message={error.message} onRetry={() => { void users.refetch(); void pairing.refetch() }} />
  if (!user || !pairing.data) return <ErrorState message="연결할 AAC 사용자가 없어요." onRetry={() => void users.refetch()} />

  const used = pairingStatus.data === 'USED'
  const expired = !used && (seconds <= 0 || pairingStatus.data === 'EXPIRED')
  const payload = pairing.data.qrPayload
  const qrImage = createLocalQrDataUrl(payload)

  if (used) {
    return (
      <ConnectionShell title="연결 완료" subtitle={`${user.name}님 기기가 안전하게 연결됐어요`}>
        <div className="connection-card gp-pairing-done" role="status" aria-live="polite">
          <span className="gp-pairing-done__icon" aria-hidden><CheckCircle2 size={34} /></span>
          <strong>사용자 기기 연결이 완료됐어요!</strong>
          <p>이제 설정한 AAC 카드와 루틴이 사용자 기기로 전달돼요.</p>
          <div className="gp-pairing-done__actions">
            <Link href="/connect" className="gp-pairing-btn-primary">연결 기기 확인하기</Link>
            <Link href="/settings/care#device-sync-center" className="gp-pairing-btn-outline">동기화 상태 보기</Link>
          </div>
        </div>
      </ConnectionShell>
    )
  }

  return (
    <ConnectionShell
      title="QR로 연결"
      subtitle={apiConfig.useMockApi ? '시연용 QR · 실제 사용자 기기와 연결되지 않아요' : '사용자 기기에서 스캔하면 연결할 수 있어요'}
    >
      <div className="connection-card connection-card--qr">
        <p className="connection-card__instruction">
          {apiConfig.useMockApi ? '이 QR은 화면 확인용이며 실제 기기 페어링에 사용할 수 없어요.' : '사용자 기기에서 이 QR 코드를 스캔해 주세요'}
        </p>
        <div className={`qr-box ${expired ? 'qr-box--expired' : ''}`}>
          <img className="qr-real-image" src={qrImage} alt="사용자 기기 연결 QR 코드" />
          {expired ? (
            <div className="connection-expired">
              <strong>만료되었거나 취소된 QR이에요</strong>
              <button type="button" disabled={refresh.isPending} onClick={() => refresh.mutate()}>새 QR 코드 발급</button>
            </div>
          ) : null}
        </div>
        {!expired ? (
          <div className="connection-timer">
            <span>남은 시간 {time}</span>
            <span aria-hidden="true">·</span>
            <button type="button" disabled={refresh.isPending} onClick={() => refresh.mutate()}><RefreshCw size={16} /> 새로고침</button>
          </div>
        ) : null}
        <ol className="gp-connect-steps">
          <li>사용자 기기에서 말모아 앱의 <strong>QR로 연결</strong>을 열어 주세요.</li>
          <li>카메라로 위 QR 코드를 비추면 자동으로 연결돼요.</li>
          <li>연결이 끝나면 이 화면이 완료 상태로 바뀌어요.</li>
        </ol>
      </div>

      <Link className="connection-switch" href="/connect/code">초대 코드로 연결</Link>
    </ConnectionShell>
  )
}
