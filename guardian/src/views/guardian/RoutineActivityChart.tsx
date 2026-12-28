'use client'

import { useQuery } from '@tanstack/react-query'
import { useState, type CSSProperties } from 'react'
import { routinePlannerApi, routinePlannerAvailable } from '../../api/routinePlanner'
import styles from './RoutineActivityChart.module.css'

function shortDayLabel(dateStr: string) {
  const [, m, d] = dateStr.split('-').map(Number)
  return `${m}/${d}`
}

function tinyDayLabel(dateStr: string) {
  return String(Number(dateStr.slice(8, 10)))
}

export function RoutineActivityChart({
  userId,
  days = 14,
  compact = false,
}: {
  userId: number
  days?: number
  compact?: boolean
}) {
  const query = useQuery({
    queryKey: ['routine-summary', userId, days],
    queryFn: () => routinePlannerApi.summary(userId, days),
    enabled: routinePlannerAvailable,
    staleTime: 30_000,
  })
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  if (!routinePlannerAvailable) return null

  if (query.isLoading) {
    return (
      <section className={`${styles.card} ${compact ? styles.compact : ''}`} aria-label="소통 및 루틴 흐름">
        <div className={styles.head}>
          <div>
            <span className={styles.eyebrow}>ACTIVITY FLOW</span>
            <h2>최근 {days}일 소통·루틴 흐름</h2>
          </div>
        </div>
        <p className={styles.placeholder}>실제 기록을 불러오는 중이에요…</p>
      </section>
    )
  }

  if (query.isError || !query.data) {
    return (
      <section className={`${styles.card} ${compact ? styles.compact : ''}`} aria-label="소통 및 루틴 흐름">
        <div className={styles.head}>
          <div>
            <span className={styles.eyebrow}>ACTIVITY FLOW</span>
            <h2>최근 {days}일 소통·루틴 흐름</h2>
          </div>
        </div>
        <p className={styles.placeholder}>
          활동 요약을 불러오지 못했어요.
          <button type="button" className={styles.retryBtn} onClick={() => void query.refetch()}>
            다시 시도
          </button>
        </p>
      </section>
    )
  }

  const { days: series, totals } = query.data
  const maxUsage = Math.max(1, ...series.map((item) => item.usageCount))
  const defaultDay =
    [...series].reverse().find((item) => item.usageCount > 0 || item.tried + item.changed + item.rested > 0) ??
    series[series.length - 1]
  const activeDay = series.find((item) => item.date === selectedDate) ?? defaultDay

  const totalObs = totals.tried + totals.changed + totals.rested
  const pct = (value: number) => (totalObs > 0 ? Math.round((value / totalObs) * 100) : 0)

  return (
    <section
      className={`${styles.card} ${compact ? styles.compact : ''}`}
      aria-label={`최근 ${days}일 소통 및 루틴 흐름`}
    >
      <div className={styles.head}>
        <div>
          <span className={styles.eyebrow}>ACTIVITY FLOW</span>
          <h2>최근 {days}일 소통·루틴 흐름</h2>
          <p>한국 시간 기준 실제 카드 사용 횟수와 보호자 루틴 관찰 기록이에요.</p>
        </div>
        <div className={styles.statsRow}>
          <span className={styles.statChip}>카드 사용 <strong>{totals.usageTotal.toLocaleString()}회</strong></span>
          <span className={styles.statChip}>관찰 기록 <strong>{totals.totalRecords}건</strong></span>
          {!compact && (
            <>
              <span className={styles.statChip}>활성 루틴 <strong>{totals.activeRoutines}개</strong></span>
              <span className={styles.statChip}>연결 카드 <strong>{totals.linkedCardsCount}개</strong></span>
            </>
          )}
        </div>
      </div>

      <div
        className={styles.bars}
        style={{ '--bar-count': series.length } as CSSProperties}
        role="group"
        aria-label="날짜별 카드 사용량 및 루틴 기록 막대 그래프"
      >
        {series.map((item, idx) => {
          const isSelected = activeDay?.date === item.date
          const hasRoutine = item.tried + item.changed + item.rested > 0
          const heightPct = item.usageCount > 0 ? Math.max(12, Math.round((item.usageCount / maxUsage) * 100)) : 0
          const showLabel = compact || series.length <= 7 || idx % 2 === 1 || isSelected
          return (
            <button
              key={item.date}
              type="button"
              className={`${styles.barBtn} ${isSelected ? styles.barBtnSelected : ''}`}
              aria-pressed={isSelected}
              aria-label={`${shortDayLabel(item.date)} 카드 사용 ${item.usageCount}회, 루틴 기록 ${item.tried + item.changed + item.rested}건`}
              onClick={() => setSelectedDate(item.date)}
            >
              <span className={styles.barTrack}>
                {hasRoutine ? <span className={styles.routineDot} aria-hidden="true" /> : null}
                <span className={styles.barFill} style={{ height: `${heightPct}%` }} />
              </span>
              <span className={styles.barLabel}>{showLabel ? (compact ? shortDayLabel(item.date) : tinyDayLabel(item.date)) : '\u00A0'}</span>
            </button>
          )
        })}
      </div>

      {activeDay ? (
        <div className={styles.detailBar} role="status" aria-live="polite">
          <strong>{shortDayLabel(activeDay.date)} ({activeDay.date})</strong>
          <div className={styles.detailItems}>
            <span><i className={styles.dotUsage} aria-hidden /> 카드 사용 {activeDay.usageCount}회</span>
            <span><i className={styles.dotTried} aria-hidden /> 함께 시도 {activeDay.tried}</span>
            <span><i className={styles.dotChanged} aria-hidden /> 다른 활동 {activeDay.changed}</span>
            <span><i className={styles.dotRested} aria-hidden /> 쉬어감 {activeDay.rested}</span>
          </div>
        </div>
      ) : null}

      {!compact && (
        <div className={styles.distSection}>
          <div className={styles.distHead}>
            <strong>루틴 관찰 분포 ({days}일)</strong>
            <small>{totalObs > 0 ? `총 ${totalObs}건 기록` : '아직 저장된 루틴 관찰 기록이 없어요'}</small>
          </div>
          <div className={styles.stackedTrack} aria-hidden="true">
            {totalObs > 0 ? (
              <>
                <span className={styles.segTried} style={{ width: `${(totals.tried / totalObs) * 100}%` }} />
                <span className={styles.segChanged} style={{ width: `${(totals.changed / totalObs) * 100}%` }} />
                <span className={styles.segRested} style={{ width: `${(totals.rested / totalObs) * 100}%` }} />
              </>
            ) : null}
          </div>
          <div className={styles.legend}>
            <span><i className={styles.dotTried} aria-hidden /> 함께 시도함 <strong>{totals.tried}건</strong> ({pct(totals.tried)}%)</span>
            <span><i className={styles.dotChanged} aria-hidden /> 다른 활동으로 바꿈 <strong>{totals.changed}건</strong> ({pct(totals.changed)}%)</span>
            <span><i className={styles.dotRested} aria-hidden /> 쉬어감 <strong>{totals.rested}건</strong> ({pct(totals.rested)}%)</span>
          </div>
        </div>
      )}

      <p className={styles.footnote}>
        의사소통 능력이나 성취를 점수로 평가하지 않으며, 일상 흐름을 이해하기 위한 기록이에요. 상단 남색 점은 해당 날짜에 루틴 관찰 기록이 있음을 뜻해요.
      </p>
    </section>
  )
}
