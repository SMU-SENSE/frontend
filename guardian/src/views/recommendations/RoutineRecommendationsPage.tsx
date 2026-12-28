'use client'

import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, Clock3, Link2, Pencil, Plus, Search, Volume2, X } from 'lucide-react'
import Link from 'next/link'
import { aacUserApi } from '../../api/aacUsers'
import { guardianLiveApi, type LiveBoard, type LiveRoutine } from '../../api/guardianLive'
import { routinePlannerApi, routinePlannerAvailable, type RoutineDayData, type RoutineRecord } from '../../api/routinePlanner'
import { EmptyState, ErrorState, PageLoader } from '../../components/ui/AsyncState'
import { Button } from '../../components/ui/Button'
import { useToast } from '../../components/ui/ToastProvider'
import {
  DAY_LABELS, MAX_ROUTINE_CARDS, ROUTINE_DAYS, ROUTINE_STATUSES, ROUTINE_TIMEZONE,
  STATUS_LABELS, koreaDate, normalizeExpression, routinesOnDate, shiftDate,
  suggestRoutineCards, validDate, validTime, type RoutineStatus,
} from '../../lib/routinePlanner'
import { RoutineActivityChart } from '../guardian/RoutineActivityChart'
import styles from './RoutinePlanner.module.css'

type RoutineInput = Omit<LiveRoutine, 'id'>
type TimePeriod = 'morning' | 'afternoon' | 'evening'

const TIME_PRESETS = [
  { label: '아침 08:30', value: '08:30' },
  { label: '점심 12:00', value: '12:00' },
  { label: '오후 15:00', value: '15:00' },
  { label: '저녁 18:30', value: '18:30' },
  { label: '취침 21:00', value: '21:00' },
]

const WEEKDAYS_ONLY = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY']
const WEEKENDS_ONLY = ['SATURDAY', 'SUNDAY']

const PERIOD_META: Record<TimePeriod, { label: string; hint: string }> = {
  morning: { label: '오전', hint: '00:00 – 11:59' },
  afternoon: { label: '오후', hint: '12:00 – 17:59' },
  evening: { label: '저녁', hint: '18:00 – 23:59' },
}

const getPeriod = (timeOfDay: string): TimePeriod => {
  const hour = Number(timeOfDay.slice(0, 2))
  if (hour < 12) return 'morning'
  if (hour < 18) return 'afternoon'
  return 'evening'
}

const blankRoutine = (): RoutineInput => ({
  title: '',
  message: '',
  timeOfDay: '09:00',
  daysOfWeek: [...ROUTINE_DAYS],
  timezone: ROUTINE_TIMEZONE,
  enabled: true,
})

const sameDays = (a: readonly string[], b: readonly string[]) => a.length === b.length && b.every(d => a.includes(d))

const daysLabel = (days: string[]) => {
  if (sameDays(days, ROUTINE_DAYS)) return '매일'
  if (sameDays(days, WEEKDAYS_ONLY)) return '평일'
  if (sameDays(days, WEEKENDS_ONLY)) return '주말'
  return ROUTINE_DAYS.flatMap((day, i) => (days.includes(day) ? [DAY_LABELS[i]] : [])).join('·') || '요일 미설정'
}

const orderRoutines = (routines: LiveRoutine[]) =>
  [...routines].sort((a, b) => a.timeOfDay.localeCompare(b.timeOfDay) || String(a.id).localeCompare(String(b.id)))

const spoken = (text: string) => {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'ko-KR'
    window.speechSynthesis.speak(utterance)
  }
}

const plannerKey = (userId: number) => ['routine-planner', userId]
const invalidateSyncStatus = (qc: ReturnType<typeof useQueryClient>, userId: number) =>
  qc.invalidateQueries({ queryKey: ['care-device-versions', userId] })

function RoutineForm({ userId, routine, onClose }: { userId: number; routine?: LiveRoutine; onClose: () => void }) {
  const qc = useQueryClient()
  const { showToast } = useToast()
  const [draft, setDraft] = useState<RoutineInput>(() =>
    routine
      ? {
          title: routine.title,
          message: routine.message,
          timeOfDay: routine.timeOfDay.slice(0, 5),
          daysOfWeek: routine.daysOfWeek,
          timezone: routine.timezone,
          enabled: routine.enabled,
          lastTriggeredDate: routine.lastTriggeredDate,
        }
      : blankRoutine(),
  )
  const valid = !!draft.title.trim() && !!draft.message.trim() && validTime(draft.timeOfDay) && draft.daysOfWeek.length > 0
  const save = useMutation({
    mutationFn: () => {
      const input = {
        ...draft,
        title: draft.title.trim(),
        message: draft.message.trim(),
        timeOfDay: draft.timeOfDay.slice(0, 5) + ':00',
      }
      return routine
        ? guardianLiveApi.updateRoutine(userId, routine.id, input)
        : guardianLiveApi.createRoutine(userId, input)
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['guardian-routines', userId] }),
        qc.invalidateQueries({ queryKey: plannerKey(userId) }),
        invalidateSyncStatus(qc, userId),
      ])
      showToast(routine ? '루틴을 수정했어요.' : '새 루틴을 등록했어요.')
      onClose()
    },
    onError: e => showToast(e.message, 'error'),
  })

  return (
    <form className={styles.editor} onSubmit={e => { e.preventDefault(); if (valid && !save.isPending) save.mutate() }}>
      <div className={styles.editorHead}>
        <h2>{routine ? '루틴 수정' : '새 루틴 만들기'}</h2>
        <button type="button" className={styles.iconButton} onClick={onClose} aria-label="입력 창 닫기">
          <X size={18} />
        </button>
      </div>
      <fieldset disabled={save.isPending}>
        <label>
          <span className={styles.fieldRow}>
            <span>루틴 이름</span>
            <span className={styles.charCount}>{draft.title.length}/100</span>
          </span>
          <input
            required
            value={draft.title}
            maxLength={100}
            placeholder="예: 아침 식사, 외출 준비"
            onChange={e => setDraft({ ...draft, title: e.target.value })}
          />
        </label>

        <label>
          <span className={styles.fieldRow}>
            <span>함께 사용할 표현</span>
            <span className={styles.charCount}>{draft.message.length}/300</span>
          </span>
          <textarea
            required
            rows={2}
            value={draft.message}
            maxLength={300}
            placeholder="예: 물 주세요"
            onChange={e => setDraft({ ...draft, message: e.target.value })}
          />
          {draft.message.trim().length > 80 ? (
            <span className={styles.charWarn}>80자를 넘는 문장은 짧은 AAC 카드로 나누어 연결하는 것을 권장해요.</span>
          ) : null}
        </label>

        <label>
          <span>시작 시간</span>
          <input
            required
            type="time"
            value={draft.timeOfDay}
            onChange={e => setDraft({ ...draft, timeOfDay: e.target.value })}
          />
        </label>
        <div className={styles.presetRow} aria-label="시작 시간 빠른 선택">
          {TIME_PRESETS.map(preset => (
            <button
              key={preset.value}
              type="button"
              className={draft.timeOfDay.slice(0, 5) === preset.value ? styles.chosen : ''}
              onClick={() => setDraft({ ...draft, timeOfDay: preset.value })}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className={styles.subhead}>
          <span>반복 요일</span>
          <div className={styles.presetRow}>
            <button
              type="button"
              className={sameDays(draft.daysOfWeek, ROUTINE_DAYS) ? styles.chosen : ''}
              onClick={() => setDraft({ ...draft, daysOfWeek: [...ROUTINE_DAYS] })}
            >
              매일
            </button>
            <button
              type="button"
              className={sameDays(draft.daysOfWeek, WEEKDAYS_ONLY) ? styles.chosen : ''}
              onClick={() => setDraft({ ...draft, daysOfWeek: [...WEEKDAYS_ONLY] })}
            >
              평일
            </button>
            <button
              type="button"
              className={sameDays(draft.daysOfWeek, WEEKENDS_ONLY) ? styles.chosen : ''}
              onClick={() => setDraft({ ...draft, daysOfWeek: [...WEEKENDS_ONLY] })}
            >
              주말
            </button>
          </div>
        </div>
        <div className={styles.weekdays}>
          {ROUTINE_DAYS.map((day, i) => (
            <button
              key={day}
              type="button"
              aria-pressed={draft.daysOfWeek.includes(day)}
              className={draft.daysOfWeek.includes(day) ? styles.chosen : ''}
              onClick={() =>
                setDraft({
                  ...draft,
                  daysOfWeek: draft.daysOfWeek.includes(day)
                    ? draft.daysOfWeek.filter(d => d !== day)
                    : ROUTINE_DAYS.filter(d => d === day || draft.daysOfWeek.includes(d)),
                })
              }
            >
              {DAY_LABELS[i]}
            </button>
          ))}
        </div>

        <label className={styles.check}>
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={e => setDraft({ ...draft, enabled: e.target.checked })}
          />
          루틴 사용 중 (해제하면 기기 당일 일정에서 숨겨져요)
        </label>

        {draft.timezone !== ROUTINE_TIMEZONE && (
          <p className={styles.muted}>
            기존 시간대: {draft.timezone}.{' '}
            <button
              type="button"
              className={styles.textButton}
              onClick={() => setDraft({ ...draft, timezone: ROUTINE_TIMEZONE })}
            >
              한국 시간으로 변경
            </button>
          </p>
        )}
      </fieldset>
      <div className={styles.actions}>
        <Button type="submit" loading={save.isPending} disabled={!valid}>
          저장하기
        </Button>
        <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
          취소
        </Button>
        {!valid && <span className={styles.formHint}>루틴 이름·표현·요일을 입력하면 저장할 수 있어요.</span>}
      </div>
    </form>
  )
}

function CardLinks({
  userId, routine, board, data, persistent,
}: {
  userId: number; routine: LiveRoutine; board: LiveBoard; data?: RoutineDayData; persistent: boolean
}) {
  const { showToast } = useToast()
  const qc = useQueryClient()
  const saved = (data?.links ?? []).filter(link => String(link.routineId) === String(routine.id)).map(l => String(l.cardId))
  const [draft, setDraft] = useState<string[] | null>(null)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const selected = draft ?? saved
  const effective = selected.filter(id => board.cards.some(c => String(c.id) === id))
  const usage = Object.fromEntries((data?.usage ?? []).map(x => [String(x.cardId), x.count]))
  const suggestions = suggestRoutineCards(routine, board.cards, board.categories, usage, effective)
  const searchText = normalizeExpression(search)
  const candidates = board.cards
    .filter(c => (category === 'all' || String(c.categoryId) === category) && (!searchText || normalizeExpression(c.text).includes(searchText)))
    .sort((a, b) => a.displayOrder - b.displayOrder)
  const [limit, setLimit] = useState(24)

  const save = useMutation({
    mutationFn: () => routinePlannerApi.cards(userId, Number(routine.id), effective.map(Number)),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: plannerKey(userId) }),
        invalidateSyncStatus(qc, userId),
      ])
      setDraft(null)
      showToast('루틴에 관련 카드를 연결했어요.')
    },
    onError: e => showToast(e.message, 'error'),
  })

  const create = useMutation({
    mutationFn: async () => {
      const fresh = await guardianLiveApi.board(userId)
      const existing = fresh.cards.find(c => normalizeExpression(c.text) === normalizeExpression(routine.message))
      if (existing) return { existing: true }
      if (routine.message.trim().length > 80) throw new Error('AAC 카드 이름은 80자 이하로 줄여 주세요.')
      let cat = fresh.categories.find(c => c.name === '루틴')
      if (!cat) {
        cat = await guardianLiveApi.createCategory(userId, {
          name: '루틴',
          color: '#A9DDBB',
          displayOrder: Math.max(-1, ...fresh.categories.map(c => c.displayOrder)) + 1,
        })
      }
      await guardianLiveApi.createCard(userId, {
        categoryId: cat.id,
        text: routine.message.trim(),
        ttsText: routine.message.trim(),
        displayOrder: Math.max(-1, ...fresh.cards.map(c => c.displayOrder)) + 1,
      })
      return { existing: false }
    },
    onSuccess: async r => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['guardian-board', userId] }),
        invalidateSyncStatus(qc, userId),
      ])
      showToast(r.existing ? '이미 AAC 판에 같은 표현이 있어요.' : 'AAC 카드로 추가했어요. 아래에서 루틴과 연결할 수 있어요.')
    },
    onError: e => showToast(e.message, 'error'),
  })

  function toggle(id: string) {
    if (!persistent || save.isPending) return
    if (effective.includes(id)) setDraft(effective.filter(x => x !== id))
    else if (effective.length < MAX_ROUTINE_CARDS) setDraft([...effective, id])
    else showToast('관련 카드는 최대 12개까지 연결할 수 있어요.', 'error')
  }

  const exact = board.cards.some(c => normalizeExpression(c.text) === normalizeExpression(routine.message))
  const changed = draft !== null && JSON.stringify(effective) !== JSON.stringify(saved)

  return (
    <div className={styles.linkPanel}>
      <div className={styles.subhead}>
        <span><Link2 size={15} /> 함께 사용할 AAC 카드</span>
        {persistent && <span className={styles.countPill}>{effective.length} / {MAX_ROUTINE_CARDS}</span>}
      </div>
      <div className={styles.chips}>
        {effective.length ? (
          effective.map(id => {
            const c = board.cards.find(x => String(x.id) === id)!
            return (
              <button
                type="button"
                className={styles.selectedCard}
                key={id}
                disabled={!persistent || save.isPending}
                onClick={() => toggle(id)}
                aria-label={`${c.text} 연결 해제`}
              >
                {c.text} ×
              </button>
            )
          })
        ) : (
          <p className={styles.muted}>
            {persistent ? '연결된 카드가 없어요. 추천 표현이나 전체 카드에서 선택해 주세요.' : '관련 표현을 확인할 수 있어요.'}
          </p>
        )}
      </div>

      {!exact && routine.message.trim() && routine.message.trim().length <= 80 && (
        <Button
          variant="outline"
          size="sm"
          leftIcon={<Plus size={15} />}
          loading={create.isPending}
          disabled={save.isPending}
          onClick={() => create.mutate()}
        >
          이 표현을 AAC 카드로 추가
        </Button>
      )}
      {!exact && routine.message.trim().length > 80 && (
        <p className={styles.muted}>80자 이하의 카드로 나누어 등록하고 연결해 주세요.</p>
      )}

      {suggestions.length > 0 && (
        <>
          <h4 className={styles.suggestionTitle}>추천 표현</h4>
          <div className={styles.suggestions}>
            {suggestions.map(({ card, reason, usageCount }) => (
              <button
                type="button"
                key={card.id}
                disabled={persistent ? save.isPending : false}
                onClick={() => (persistent ? toggle(String(card.id)) : spoken(card.ttsText || card.text))}
                className={styles.suggestion}
              >
                <span>{card.text}</span>
                <small>{reason}{usageCount > 0 ? ` · 최근 사용 ${usageCount}회` : ''}</small>
                {persistent ? <Plus size={16} /> : <Volume2 size={16} />}
              </button>
            ))}
          </div>
        </>
      )}

      {persistent && (
        <details className={styles.searchBox}>
          <summary>전체 AAC 카드에서 직접 선택</summary>
          <label className={styles.searchLabel}>
            <Search size={16} />
            <input
              aria-label="AAC 카드 검색"
              placeholder="표현 검색"
              value={search}
              onChange={e => { setSearch(e.target.value); setLimit(24) }}
            />
          </label>
          <label>
            카테고리
            <select value={category} onChange={e => { setCategory(e.target.value); setLimit(24) }}>
              <option value="all">모든 카테고리</option>
              {board.categories.map(c => (
                <option key={c.id} value={String(c.id)}>{c.name}</option>
              ))}
            </select>
          </label>
          <div className={styles.cardGrid}>
            {candidates.slice(0, limit).map(c => (
              <button
                type="button"
                aria-label={c.text}
                aria-pressed={effective.includes(String(c.id))}
                disabled={save.isPending}
                key={c.id}
                className={effective.includes(String(c.id)) ? styles.chosen : ''}
                onClick={() => toggle(String(c.id))}
              >
                {c.text}
              </button>
            ))}
          </div>
          {!candidates.length && <p className={styles.muted}>검색 결과가 없어요.</p>}
          {candidates.length > limit && (
            <Button size="sm" variant="ghost" onClick={() => setLimit(x => x + 24)}>
              더 보기 ({candidates.length - limit}개)
            </Button>
          )}
        </details>
      )}

      {persistent && changed && (
        <div className={styles.actions}>
          <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>
            카드 연결 저장
          </Button>
          <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => setDraft(null)}>
            변경 취소
          </Button>
        </div>
      )}
      {persistent && draft !== null && !changed && (
        <button type="button" className={styles.textButton} onClick={() => setDraft(null)}>
          선택 닫기
        </button>
      )}
    </div>
  )
}

function Observation({
  userId, date, routine, record,
}: {
  userId: number; date: string; routine: LiveRoutine; record?: RoutineRecord
}) {
  const qc = useQueryClient()
  const { showToast } = useToast()
  const [draft, setDraft] = useState<{ status: RoutineStatus; note: string } | null>(null)
  const value = draft ?? (record ? { status: record.status, note: record.note } : null)
  const save = useMutation({
    mutationFn: (v: { status: RoutineStatus; note: string }) =>
      routinePlannerApi.record(userId, Number(routine.id), date, v.status, v.note),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: plannerKey(userId) }),
        qc.invalidateQueries({ queryKey: ['routine-summary', userId] }),
        qc.invalidateQueries({ queryKey: ['care-calendar', userId] }),
      ])
      setDraft(null)
      showToast('활동 기록을 저장했어요.')
    },
    onError: e => showToast(e.message, 'error'),
  })

  return (
    <div className={styles.observation}>
      <h4>
        활동 기록
        {record && <span className={styles.badgeOk}>저장됨</span>}
      </h4>
      <p className={styles.muted}>점수가 아닌 관찰 기록이에요. 사용자의 선택을 존중해 남겨요.</p>
      <div className={styles.statusGrid}>
        {ROUTINE_STATUSES.map(status => (
          <button
            key={status}
            type="button"
            aria-pressed={value?.status === status}
            className={value?.status === status ? styles.chosen : ''}
            disabled={save.isPending}
            onClick={() => setDraft({ status, note: value?.note ?? '' })}
          >
            {STATUS_LABELS[status]}
          </button>
        ))}
      </div>
      {value && (
        <>
          <label>
            <span className={styles.fieldRow}>
              <span>보호자 메모 (선택 · 기기에 노출되지 않음)</span>
              <span className={styles.charCount}>{value.note.length}/500</span>
            </span>
            <textarea
              rows={2}
              maxLength={500}
              value={value.note}
              disabled={save.isPending}
              placeholder="함께 시도한 표현이나 컨디션 등을 가볍게 기록해요"
              onChange={e => setDraft({ ...value, note: e.target.value })}
            />
          </label>
          <div className={styles.actions}>
            <Button size="sm" disabled={!draft} loading={save.isPending} onClick={() => save.mutate(value)}>
              기록 저장
            </Button>
            {draft && (
              <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => setDraft(null)}>
                취소
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function RoutineCard({
  userId, routine, board, date, persistent, data, onEdit, mode, now,
}: {
  userId: number; routine: LiveRoutine; board: LiveBoard; date: string; persistent: boolean
  data?: RoutineDayData; onEdit: () => void; mode: 'day' | 'manage'; now: Date
}) {
  const qc = useQueryClient()
  const { showToast } = useToast()
  const record = data?.records.find(r => String(r.routineId) === String(routine.id))

  const toggle = useMutation({
    mutationFn: () =>
      guardianLiveApi.updateRoutine(userId, routine.id, {
        title: routine.title,
        message: routine.message,
        timeOfDay: routine.timeOfDay,
        daysOfWeek: routine.daysOfWeek,
        timezone: routine.timezone,
        enabled: !routine.enabled,
        lastTriggeredDate: routine.lastTriggeredDate,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['guardian-routines', userId] })
      void qc.invalidateQueries({ queryKey: plannerKey(userId) })
      void invalidateSyncStatus(qc, userId)
      showToast(routine.enabled ? '루틴을 일시 중지했어요.' : '루틴을 다시 사용해요.')
    },
    onError: e => showToast(e.message, 'error'),
  })

  const remove = useMutation({
    mutationFn: () => guardianLiveApi.deleteRoutine(userId, routine.id),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['guardian-routines', userId] }),
        qc.invalidateQueries({ queryKey: plannerKey(userId) }),
        invalidateSyncStatus(qc, userId),
      ])
      showToast('루틴을 삭제했어요.')
    },
    onError: e => showToast(e.message, 'error'),
  })

  const nowTime = new Date(now.getTime() + 9 * 3600000).toISOString().slice(11, 16)
  const isUpcoming = routine.timeOfDay.slice(0, 5) > nowTime

  return (
    <article className={styles.routine}>
      <div className={styles.routineHeader}>
        <div className={styles.time}>
          <Clock3 size={15} aria-hidden="true" />
          {routine.timeOfDay.slice(0, 5)}
        </div>
        <div className={styles.routineInfo}>
          <div className={styles.titleRow}>
            <h3>{routine.title}</h3>
            {!routine.enabled ? (
              <span className={styles.badgeMuted}>일시 중지</span>
            ) : mode === 'day' && date === koreaDate(now) && !record ? (
              <span className={isUpcoming ? styles.badge : styles.badgeWarn}>
                {isUpcoming ? '예정됨' : '예정 시간 지남'}
              </span>
            ) : null}
            {record && mode === 'day' && (
              <span className={styles.badgeOk}>{STATUS_LABELS[record.status]}</span>
            )}
          </div>
          <p>{daysLabel(routine.daysOfWeek)}{routine.timezone !== ROUTINE_TIMEZONE ? ` · ${routine.timezone}` : ''}</p>
        </div>
        <div className={styles.cardActions}>
          <button
            type="button"
            className={styles.iconButton}
            aria-label={`${routine.title} 수정`}
            title="루틴 수정"
            disabled={toggle.isPending || remove.isPending}
            onClick={onEdit}
          >
            <Pencil size={17} />
          </button>
          {mode === 'manage' && (
            <button
              type="button"
              className={styles.textButton}
              disabled={toggle.isPending || remove.isPending}
              onClick={() => toggle.mutate()}
            >
              {routine.enabled ? '일시 중지' : '다시 사용'}
            </button>
          )}
        </div>
      </div>

      <div className={styles.message}>
        <span>{routine.message}</span>
        <button
          type="button"
          className={styles.iconButton}
          title="문장 미리 듣기"
          aria-label="문장 미리 듣기"
          onClick={() => spoken(routine.message)}
        >
          <Volume2 size={18} />
        </button>
      </div>

      <CardLinks userId={userId} routine={routine} board={board} persistent={persistent} data={data} />

      {mode === 'day' && persistent && date <= koreaDate(now) && (
        <Observation key={`${date}-${String(routine.id)}`} userId={userId} date={date} routine={routine} record={record} />
      )}

      {mode === 'manage' && persistent && (
        <button
          type="button"
          className={styles.deleteButton}
          disabled={toggle.isPending || remove.isPending}
          onClick={() => {
            if (window.confirm('루틴을 삭제할까요? 이전에 저장한 활동 기록과 AAC 카드 자체는 유지돼요.')) {
              remove.mutate()
            }
          }}
        >
          이 루틴 삭제
        </button>
      )}
    </article>
  )
}

function RoutineHistory({ records, userId }: { records: RoutineRecord[]; userId: number }) {
  const qc = useQueryClient()
  const { showToast } = useToast()
  const remove = useMutation({
    mutationFn: (id: number) => routinePlannerApi.removeRecord(userId, id),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: plannerKey(userId) }),
        qc.invalidateQueries({ queryKey: ['routine-summary', userId] }),
        qc.invalidateQueries({ queryKey: ['care-calendar', userId] }),
      ])
      showToast('활동 기록을 삭제했어요.')
    },
    onError: e => showToast(e.message, 'error'),
  })

  return (
    <section className={styles.history}>
      <h2>
        저장된 활동 기록
        <span className={styles.badge}>{records.length}건</span>
      </h2>
      {!records.length ? (
        <p className={styles.muted}>이 날짜에는 저장된 활동 기록이 없어요.</p>
      ) : (
        records.map(record => (
          <div className={styles.historyRow} key={record.id}>
            <div>
              <strong>{record.timeOfDay.slice(0, 5)} · {record.title}</strong>
              <small>{STATUS_LABELS[record.status]}{record.routineId === null ? ' · 삭제된 루틴의 기록' : ''}</small>
              {record.note && <p>{record.note}</p>}
            </div>
            <button
              type="button"
              className={styles.textButton}
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm('이 날짜의 활동 기록을 삭제할까요?')) remove.mutate(record.id)
              }}
            >
              삭제
            </button>
          </div>
        ))
      )}
    </section>
  )
}

function Planner({ userId, name }: { userId: number; name: string }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60000)
    return () => window.clearInterval(id)
  }, [])

  const today = koreaDate(now)
  const [date, setDate] = useState(today)
  const [mode, setMode] = useState<'day' | 'manage'>('day')
  const [editor, setEditor] = useState<LiveRoutine | 'new' | null>(null)

  const routines = useQuery({ queryKey: ['guardian-routines', userId], queryFn: () => guardianLiveApi.routines(userId) })
  const board = useQuery({ queryKey: ['guardian-board', userId], queryFn: () => guardianLiveApi.board(userId) })
  const data = useQuery({
    queryKey: [...plannerKey(userId), date],
    queryFn: () => routinePlannerApi.day(userId, date),
    enabled: routinePlannerAvailable,
    retry: false,
    staleTime: 30000,
  })

  const persistent = routinePlannerAvailable && data.isSuccess
  const list = routines.data ?? []
  const scheduled = useMemo(() => routinesOnDate(routines.data ?? [], date), [routines.data, date])
  const records = data.data?.records ?? []
  const visible = mode === 'day' ? scheduled : orderRoutines(list)
  const next = date === today
    ? scheduled.find(r => r.timeOfDay.slice(0, 5) >= new Date(now.getTime() + 9 * 3600000).toISOString().slice(11, 16))
    : undefined

  const groupedDay = useMemo(() => {
    const groups: Record<TimePeriod, LiveRoutine[]> = { morning: [], afternoon: [], evening: [] }
    for (const item of scheduled) groups[getPeriod(item.timeOfDay)].push(item)
    return (['morning', 'afternoon', 'evening'] as TimePeriod[])
      .map(key => ({ key, ...PERIOD_META[key], items: groups[key] }))
      .filter(group => group.items.length > 0)
  }, [scheduled])

  if (routines.isLoading || board.isLoading) return <PageLoader label="루틴과 AAC 판을 불러오는 중이에요." />
  if (routines.isError || board.isError || !board.data) {
    return (
      <ErrorState
        message={routines.error?.message ?? board.error?.message ?? 'AAC 판을 불러오지 못했어요.'}
        onRetry={() => { void routines.refetch(); void board.refetch() }}
      />
    )
  }

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <Link href="/settings" className={styles.iconButton} aria-label="환경 설정">
          <ArrowLeft size={22} />
        </Link>
        <div>
          <span className={styles.eyebrow}>ROUTINE PLANNER</span>
          <h1>맞춤형 루틴</h1>
          <p>{name}님의 일상과 AAC 표현을 연결해요.</p>
        </div>
        <Button size="sm" leftIcon={<Plus size={17} />} onClick={() => setEditor('new')}>
          루틴 추가
        </Button>
      </header>

      {editor && (
        <RoutineForm
          key={editor === 'new' ? 'new' : String(editor.id)}
          userId={userId}
          routine={editor === 'new' ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}

      <div className={styles.tabs} aria-label="루틴 보기">
        <button type="button" aria-pressed={mode === 'day'} className={mode === 'day' ? styles.chosen : ''} onClick={() => setMode('day')}>
          날짜별 일정
        </button>
        <button type="button" aria-pressed={mode === 'manage'} className={mode === 'manage' ? styles.chosen : ''} onClick={() => setMode('manage')}>
          전체 루틴 관리 ({list.length})
        </button>
      </div>

      {mode === 'day' && (
        <>
        <section className={styles.overview}>
          <div className={styles.overviewTop}>
            <div className={styles.dateNav}>
              <button type="button" className={styles.iconButton} onClick={() => setDate(shiftDate(date, -1))} aria-label="이전 날짜">
                <ChevronLeft size={20} />
              </button>
              <label>
                <CalendarDays size={18} aria-hidden="true" />
                <input
                  type="date"
                  aria-label="루틴 조회 날짜"
                  min="2000-01-01"
                  max="2100-12-31"
                  value={date}
                  onChange={e => { if (validDate(e.target.value)) setDate(e.target.value) }}
                />
              </label>
              <button type="button" className={styles.iconButton} onClick={() => setDate(shiftDate(date, 1))} aria-label="다음 날짜">
                <ChevronRight size={20} />
              </button>
              <button type="button" className={styles.textButton} onClick={() => setDate(today)}>
                오늘
              </button>
            </div>
            <p>{date === today ? '오늘의 일정' : date > today ? '예정 일정' : '현재 반복 규칙으로 본 일정'} · 한국 시간</p>
          </div>
          <div className={styles.stats}>
            <div>
              <small>예정 일정</small>
              <strong>{scheduled.length}개</strong>
            </div>
            <div>
              <small>활동 기록</small>
              <strong>{persistent ? `${records.length}건` : '—'}</strong>
            </div>
            <div>
              <small>{date === today ? '다음 예정' : '일정 날짜'}</small>
              <strong>{date === today ? (next ? next.timeOfDay.slice(0, 5) : '없음') : date.slice(5)}</strong>
              {next && <small>{next.title}</small>}
            </div>
          </div>
        </section>
        <RoutineActivityChart userId={userId} days={7} compact />
        </>
      )}

      {routinePlannerAvailable && data.isLoading && (
        <p role="status" className={styles.notice}>카드 연결과 활동 기록을 불러오는 중이에요.</p>
      )}
      {routinePlannerAvailable && data.isError && (
        <p role="alert" className={styles.notice}>
          확장 루틴 기능을 불러오지 못했어요. 기본 루틴은 계속 관리할 수 있어요.{' '}
          <button className={styles.textButton} type="button" onClick={() => void data.refetch()}>
            다시 시도
          </button>
        </p>
      )}
      {!routinePlannerAvailable && (
        <p className={styles.notice}>
          현재 백엔드는 기본 루틴만 연결되어 있어요. 카드 연결·활동 기록 저장은 독립 Cloudflare 환경에서 지원해요.
        </p>
      )}
      {mode === 'day' && list.some(r => r.enabled && r.timezone !== ROUTINE_TIMEZONE) && (
        <p className={styles.notice}>다른 시간대의 루틴은 전체 루틴 관리 탭에서 확인해 주세요.</p>
      )}

      {visible.length === 0 ? (
        <EmptyState
          title={mode === 'day' ? '이 날짜에는 예정된 루틴이 없어요' : '등록된 루틴이 없어요'}
          description="필요할 때 함께 사용할 표현과 시간을 등록해 보세요."
          action={<Button onClick={() => setEditor('new')}>루틴 추가</Button>}
        />
      ) : mode === 'day' ? (
        groupedDay.map(group => (
          <section key={group.key} className={styles.dayPeriodGroup} aria-label={`${group.label} 일정`}>
            <div className={styles.periodHeader}>
              <h2>{group.label}</h2>
              <span>{group.hint} · {group.items.length}개</span>
            </div>
            <div className={`${styles.list} ${group.items.length === 1 ? styles.listSingle : ''}`}>
              {group.items.map(routine => (
                <RoutineCard
                  key={`${mode}-${date}-${routine.id}`}
                  userId={userId}
                  routine={routine}
                  board={board.data}
                  date={date}
                  persistent={persistent}
                  data={data.data}
                  onEdit={() => { setEditor(routine); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
                  mode={mode}
                  now={now}
                />
              ))}
            </div>
          </section>
        ))
      ) : (
        <div className={styles.list}>
          {visible.map(routine => (
            <RoutineCard
              key={`${mode}-${date}-${routine.id}`}
              userId={userId}
              routine={routine}
              board={board.data}
              date={date}
              persistent={persistent}
              data={data.data}
              onEdit={() => { setEditor(routine); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
              mode={mode}
              now={now}
            />
          ))}
        </div>
      )}

      {mode === 'day' && persistent && <RoutineHistory userId={userId} records={records} />}

      <p className={styles.footer}>
        예정 시간은 보호자 계획이며 실제 기기 알림이나 활동 수행을 의미하지 않아요. 추천 표현과 활동 기록은 사용자의 선택을 돕기 위한 것이며, 보호자 메모는 사용자 기기에 표시되지 않아요.
      </p>
    </section>
  )
}

export default function RoutineRecommendationsPage() {
  const users = useQuery({ queryKey: ['aac-users'], queryFn: aacUserApi.list })
  const active = users.data?.find(item => item.active) ?? users.data?.[0]
  if (users.isLoading) return <PageLoader label="AAC 사용자를 불러오는 중이에요." />
  if (users.isError) return <ErrorState message={users.error.message} onRetry={() => void users.refetch()} />
  if (!active) return <EmptyState title="등록된 AAC 사용자가 없어요" description="사용자를 먼저 등록해 주세요." />
  return <Planner key={active.id} userId={active.id} name={active.name} />
}
