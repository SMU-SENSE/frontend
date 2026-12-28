'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity, ArrowLeft, ArrowRight, BookHeart, CalendarDays, Check, Clock3, HeartHandshake,
  LayoutGrid, Link2, MessageCircle, Pencil, Plus, RefreshCw, Search, Star, Trash2,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { aacUserApi } from '../../api/aacUsers'
import { apiConfig, apiRequest } from '../../api/client'
import { guardianCareApi } from '../../api/guardianCare'
import { guardianLiveApi } from '../../api/guardianLive'
import { recommendationsApi } from '../../api/recommendations'
import { ErrorState, PageLoader } from '../../components/ui/AsyncState'
import { useToast } from '../../components/ui/ToastProvider'
import { BoardBackupPanel, WeeklyCommunicationPanel } from './GuardianCareTools'
import { GuardianCollaborationPanel } from './GuardianCollaboration'
import { GuardianManagementPanel, type DevicesSyncPayload } from './GuardianManagement'
import { GuardianBoardPreview, GuardianPlanningPanel } from './GuardianPlanning'
import { RoutineActivityChart } from './RoutineActivityChart'
import styles from './GuardianCarePage.module.css'

type CareTab = 'overview' | 'devices' | 'records' | 'expressions'
type Scenario = { id: string; icon: string; name: string; description: string; color: string; sentences: string[] }

const SCENARIOS: Scenario[] = [
  { id: 'meal', icon: '🍚', name: '식사', description: '음식과 식사 중 필요한 말', color: '#F6D991', sentences: ['배고파요', '물 주세요', '더 먹고 싶어요', '이제 그만 먹을래요'] },
  { id: 'outdoor', icon: '🚶', name: '외출', description: '이동하거나 밖에서 도움이 필요할 때', color: '#B9D2F3', sentences: ['밖에 나가고 싶어요', '쉬고 싶어요', '화장실에 가고 싶어요', '길을 알려 주세요'] },
  { id: 'emotion', icon: '💚', name: '마음 표현', description: '기분과 감정을 전하는 말', color: '#A9DDBB', sentences: ['기분이 좋아요', '속상해요', '무서워요', '혼자 있고 싶어요'] },
  { id: 'school', icon: '📚', name: '학교·활동', description: '수업과 놀이 중 사용하는 말', color: '#E3C4EF', sentences: ['같이 놀아요', '다시 설명해 주세요', '도와주세요', '잠깐 쉬어도 될까요?'] },
  { id: 'health', icon: '🩺', name: '건강·병원', description: '몸 상태를 표현하고 도움을 요청하는 말', color: '#F2B8BE', sentences: ['여기가 아파요', '어지러워요', '불편해요', '보호자를 불러 주세요'] },
  { id: 'daily', icon: '🏠', name: '일상', description: '집에서 자주 사용하는 표현', color: '#BFD5C8', sentences: ['안녕하세요', '고마워요', '다시 말해 주세요', '지금은 싫어요'] },
]

function recentTime(value: string | null | undefined) {
  if (!value) return '아직 사용 기록이 없어요'
  const normalized = /Z$|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`
  const date = new Date(normalized)
  return Number.isNaN(date.getTime()) ? '시간 확인 불가' : date.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' })
}

export default function GuardianCarePage() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const [activeTab, setActiveTab] = useState<CareTab>('overview')
  const [noteDraft, setNoteDraft] = useState('')
  const [noteSearch, setNoteSearch] = useState('')
  const [editingNote, setEditingNote] = useState<{ userId: number; id: number; content: string } | null>(null)
  const [activeScenario, setActiveScenario] = useState(SCENARIOS[0].id)
  const [dateRange] = useState(() => {
    const now = new Date()
    return {
      from: new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(),
      to: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString(),
    }
  })

  useEffect(() => {
    if (typeof window === 'undefined') return
    const syncFromHash = () => {
      if (window.location.hash === '#device-sync-center') {
        setActiveTab('devices')
        window.setTimeout(() => {
          document.getElementById('device-sync-center')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }, 80)
      }
    }
    syncFromHash()
    window.addEventListener('hashchange', syncFromHash)
    return () => window.removeEventListener('hashchange', syncFromHash)
  }, [])

  const users = useQuery({ queryKey: ['aac-users'], queryFn: aacUserApi.list })
  const user = users.data?.find(item => item.active) ?? users.data?.[0] ?? null
  useEffect(() => { setNoteDraft(''); setNoteSearch(''); setEditingNote(null) }, [user?.id])
  const board = useQuery({
    queryKey: ['guardian-board', user?.id], queryFn: () => guardianLiveApi.board(user!.id),
    enabled: Boolean(user), staleTime: 15000,
  })
  const report = useQuery({
    queryKey: ['guardian-care-daily', user?.id, dateRange.from],
    queryFn: () => guardianLiveApi.report(user!.id, dateRange.from, dateRange.to),
    enabled: Boolean(user), refetchInterval: 60000,
  })
  const context = useQuery({
    queryKey: ['aac-ai-context', user?.id], queryFn: () => recommendationsApi.context(user!.id),
    enabled: Boolean(user) && !apiConfig.useMockApi, refetchInterval: 60000,
  })
  const devices = useQuery({
    queryKey: ['guardian-devices', user?.id], queryFn: () => guardianLiveApi.devices(user!.id),
    enabled: Boolean(user) && !apiConfig.useMockApi, refetchInterval: 60000,
  })
  const deviceSync = useQuery({
    queryKey: ['care-device-versions', user?.id],
    queryFn: () => apiRequest<DevicesSyncPayload>(`/api/v1/me/aac-users/${user!.id}/care-management/devices`),
    enabled: Boolean(user) && !apiConfig.useMockApi && apiConfig.baseUrl === '',
    refetchInterval: 30000,
  })
  const notes = useQuery({
    queryKey: ['guardian-notes', user?.id], queryFn: () => guardianCareApi.listNotes(user!.id),
    enabled: Boolean(user) && !apiConfig.useMockApi,
  })

  const addNote = useMutation({
    mutationFn: (content: string) => guardianCareApi.addNote(user!.id, content),
    onSuccess: () => {
      setNoteDraft('')
      void queryClient.invalidateQueries({ queryKey: ['guardian-notes', user?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-calendar', user?.id] })
      showToast('소통 일지를 저장했어요.')
    },
    onError: error => showToast(error.message, 'error'),
  })
  const updateNote = useMutation({
    mutationFn: (draft: { userId: number; id: number; content: string }) => guardianCareApi.updateNote(draft.userId, draft.id, draft.content),
    onSuccess: (_saved, draft) => {
      setEditingNote(current => current?.userId === draft.userId && current.id === draft.id ? null : current)
      void queryClient.invalidateQueries({ queryKey: ['guardian-notes', draft.userId] })
      showToast('소통 기록을 수정했어요.')
    },
    onError: error => showToast(error.message, 'error'),
  })
  const filteredNotes = (notes.data ?? []).filter(note => note.content.normalize('NFC').toLocaleLowerCase('ko-KR').includes(noteSearch.trim().normalize('NFC').toLocaleLowerCase('ko-KR')))

  const removeNote = useMutation({
    mutationFn: (noteId: number) => guardianCareApi.deleteNote(user!.id, noteId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-notes', user?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-calendar', user?.id] })
      showToast('소통 기록을 삭제했어요.')
    },
    onError: error => showToast(error.message, 'error'),
  })

  const saveScenario = useMutation({
    mutationFn: async (scenario: Scenario) => {
      const current = await guardianLiveApi.board(user!.id)
      let category = current.categories.find(item => item.name === scenario.name)
      if (!category) {
        category = await guardianLiveApi.createCategory(user!.id, {
          name: scenario.name, color: scenario.color, icon: scenario.icon, displayOrder: Math.max(-1, ...current.categories.map(item => item.displayOrder)) + 1,
        })
      }
      const existing = new Set(current.cards.filter(item => String(item.categoryId) === String(category.id)).map(item => item.text.trim()))
      let order = Math.max(-1, ...current.cards.map(item => item.displayOrder)) + 1
      let added = 0
      for (const sentence of scenario.sentences) {
        if (existing.has(sentence)) continue
        await guardianLiveApi.createCard(user!.id, {
          categoryId: category.id, text: sentence, ttsText: sentence, displayOrder: order++,
        })
        added++
      }
      return added
    },
    onSuccess: added => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', user?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', user?.id] })
      showToast(added ? `${added}개의 표현을 AAC 판에 추가했어요.` : '이미 모든 표현이 AAC 판에 있어요.')
    },
    onError: error => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', user?.id] })
      showToast(`일부 카드가 저장되지 않았을 수 있어요. ${error.message}`, 'error')
    },
  })

  const selectedScenario = useMemo(() => SCENARIOS.find(item => item.id === activeScenario) ?? SCENARIOS[0], [activeScenario])

  if (users.isLoading) return <PageLoader label="보호자 소통 센터를 불러오는 중이에요." />
  if (users.error) return <ErrorState message={users.error.message} onRetry={() => void users.refetch()} />
  if (!user) {
    return (
      <div className={`gp-subpage ${styles.page}`}>
        <header className={styles.title}>
          <Link href="/" aria-label="뒤로 가기"><ArrowLeft /></Link>
          <div><span className={styles.eyebrow}>GUARDIAN CARE</span><h1>보호자 소통 센터</h1></div>
        </header>
        <section className={styles.panel}>
          <h2>먼저 AAC 사용자를 등록해 주세요.</h2>
          <p className={styles.weekFoot}>사용자 등록을 마치면 소통 기록과 카드 구성을 여기서 함께 관리할 수 있어요.</p>
          <div className={styles.backupActions}>
            <Link className={styles.primaryLink} href="/onboarding/profile">사용자 등록하기 <ArrowRight size={17} /></Link>
            <Link className={styles.inlineRetry} href="/settings/shared-care">공동 보호자 초대 받기</Link>
          </div>
        </section>
      </div>
    )
  }

  const totalCards = board.data?.cards.length ?? 0
  const favorites = board.data?.cards.filter(item => item.favorite).length ?? 0
  const recent = context.data?.recentExpressions ?? []
  const knownDevices = devices.data ?? []
  const connectedDevices = knownDevices.filter(item => item.status === 'CONNECTED')
  const latestDeviceSeen = connectedDevices.map(item => item.lastSeenAt).filter((value): value is string => Boolean(value)).sort().reverse()[0]
  const syncDevices = (deviceSync.data?.devices ?? []).filter(item => item.status === 'CONNECTED')
  const upToDateCount = syncDevices.filter(item => item.syncStatus === 'UP_TO_DATE').length
  const failedSyncCount = syncDevices.filter(item => item.syncStatus === 'FAILED').length
  const hasSyncAttention = failedSyncCount > 0 || (syncDevices.length > 0 && upToDateCount < syncDevices.length)
  const heroSyncText = !syncDevices.length
    ? null
    : failedSyncCount > 0
      ? `동기화 오류 ${failedSyncCount}대`
      : upToDateCount === syncDevices.length
        ? `모든 기기 최신 반영 (${upToDateCount}/${syncDevices.length})`
        : `반영 확인 ${upToDateCount}/${syncDevices.length}대`
  const alreadyAdded = selectedScenario.sentences.filter(sentence =>
    board.data?.cards.some(card => card.text.trim() === sentence && board.data.categories.some(category => String(category.id) === String(card.categoryId) && category.name === selectedScenario.name)),
  ).length

  const goToSyncCenter = () => {
    setActiveTab('devices')
    window.history.replaceState(null, '', '#device-sync-center')
    window.setTimeout(() => {
      document.getElementById('device-sync-center')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 60)
  }

  const tabs: Array<{ id: CareTab; label: string; badge?: boolean }> = [
    { id: 'overview', label: '오늘 현황' },
    { id: 'devices', label: '기기·이력', badge: hasSyncAttention },
    { id: 'records', label: '소통·루틴 기록' },
    { id: 'expressions', label: '표현·협업' },
  ]

  return (
    <div className={`gp-subpage ${styles.page}`}>
      <header className={styles.title}>
        <Link href="/" aria-label="AAC 판으로 돌아가기"><ArrowLeft size={22} /></Link>
        <div><span>GUARDIAN CARE</span><h1>보호자 소통 센터</h1><p>{user.name}님의 일상과 의사소통을 한눈에 살펴봐요.</p></div>
        <button
          type="button"
          className={styles.refresh}
          aria-label="전체 데이터 새로고침"
          onClick={() => {
            void Promise.all([
              board.refetch(), report.refetch(), context.refetch(), devices.refetch(), notes.refetch(), deviceSync.refetch(),
              queryClient.invalidateQueries({ queryKey: ['routine-summary', user.id] }),
            ])
          }}
        >
          <RefreshCw size={16} /> 새로고침
        </button>
      </header>

      <section className={styles.hero} aria-label="사용자 연결 상태">
        <div className={styles.avatar}>{user.name.slice(0, 1)}</div>
        <div className={styles.heroText}>
          <span>함께 소통하는 사용자</span>
          <h2>{user.name}</h2>
          <p>격자 {user.gridSize === 'GRID_2X2' ? '2×2' : user.gridSize === 'GRID_3X3' ? '3×3' : '4×4'} · 프로필 {user.setupStep === 'CONFIRMED' ? '설정 완료' : '설정 중'}</p>
        </div>
        <div className={styles.heroActions}>
          {board.data?.status === 'EMERGENCY' ? <strong className={styles.danger}>긴급 상태 확인 필요</strong> : <span className={styles.state}>AAC 상태: {board.data?.status === 'STABLE' ? '일반' : '조회 중'}</span>}
          {heroSyncText ? (
            <button type="button" className={styles.heroSyncBadge} onClick={goToSyncCenter}>
              {heroSyncText}
            </button>
          ) : null}
          <Link href="/connect"><Link2 size={16} /> 기기 연결 관리 <ArrowRight size={15} /></Link>
        </div>
      </section>

      <section className={styles.stats} aria-label="오늘의 소통 현황">
        <article><span className={styles.statIcon}><MessageCircle /></span><p>오늘 카드 사용</p><strong>{report.isError ? '—' : report.isLoading ? '…' : (report.data?.totalCardActions ?? 0).toLocaleString()}<small>{report.isError ? '' : '회'}</small></strong><small>{report.isError ? '사용량을 불러오지 못했어요' : '사용자 기기에서 전달된 기록'}</small></article>
        <article><span className={styles.statIcon}><LayoutGrid /></span><p>등록한 AAC 카드</p><strong>{board.isError ? '—' : board.isLoading ? '…' : totalCards}<small>개</small></strong><small>즐겨찾기 {favorites}개</small></article>
        <article><span className={styles.statIcon}><Activity /></span><p>연결된 기기</p><strong>{apiConfig.useMockApi || devices.isError ? '—' : devices.isLoading ? '…' : connectedDevices.length}<small>{apiConfig.useMockApi || devices.isError ? '' : '대'}</small></strong><small>{devices.isError ? '연결 상태 조회 실패' : latestDeviceSeen ? `마지막 신호 ${recentTime(latestDeviceSeen)}` : '기기 신호 기록 없음'}</small></article>
        <article><span className={styles.statIcon}><Star /></span><p>오늘 긴급 알림</p><strong>{report.isError ? '—' : report.isLoading ? '…' : (report.data?.emergencyCount ?? 0)}<small>{report.isError ? '' : '건'}</small></strong><small>{board.data?.status === 'EMERGENCY' ? '현재 긴급 상태' : '등록된 긴급 이벤트 기준'}</small></article>
      </section>

      <nav className={styles.workspaceTabs} role="tablist" aria-label="보호자 소통 센터 메뉴">
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`${styles.workspaceTab} ${activeTab === tab.id ? styles.workspaceTabActive : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
            {tab.badge ? <span className={styles.tabAlertDot} aria-label="확인 필요" /> : null}
          </button>
        ))}
      </nav>

      {activeTab === 'overview' && (
        <div role="tabpanel" aria-label="오늘 현황">
          <RoutineActivityChart userId={user.id} days={14} />
          <WeeklyCommunicationPanel key={`weekly-${user.id}`} userId={user.id} />

          <div className={styles.twoColumns}>
            <section className={styles.panel}>
              <div className={styles.panelHead}><div><span className={styles.eyebrow}>COMMUNICATION</span><h2>최근 사용한 표현</h2><p>사용자 기기에서 전달된 AAC 기록을 보여줘요.</p></div><Link href="/settings/report">전체 기록 <ArrowRight size={16} /></Link></div>
              {context.isError ? <p className={styles.empty}>최근 표현을 불러오지 못했어요.</p> : context.isLoading ? <p className={styles.empty}>기록을 불러오는 중이에요…</p> : recent.length ? <div className={styles.phrases}>{recent.slice(0, 8).map((text, index) => <span key={`${text}-${index}`}>{text}</span>)}</div> : <div className={styles.empty}>아직 사용 기록이 없어요. AAC 사용자 기기에서 카드를 사용하면 이곳에 표시돼요.</div>}
              <Link className={styles.softLink} href="/settings/language"><HeartHandshake size={19} /> 사용자 문장 이해 수준 조정 <ArrowRight size={16} /></Link>
            </section>
            <section className={styles.panel}>
              <div className={styles.panelHead}><div><span className={styles.eyebrow}>QUICK ACTIONS</span><h2>빠른 보호자 관리</h2><p>자주 쓰는 설정을 바로 찾을 수 있어요.</p></div></div>
              <nav className={styles.actions} aria-label="보호자 빠른 관리">
                <Link href="/"><LayoutGrid size={21} /><span><strong>AAC 판 편집</strong><small>상징 카드 추가·수정 및 루틴 연결</small></span><ArrowRight size={18} /></Link>
                <Link href="/settings/categories"><Star size={21} /><span><strong>카테고리 정리</strong><small>카테고리 이름·색상·순서 편집</small></span><ArrowRight size={18} /></Link>
                <Link href="/recommendations/routine"><Clock3 size={21} /><span><strong>맞춤형 루틴 관리</strong><small>시간대별 표현과 활동 기록</small></span><ArrowRight size={18} /></Link>
                <Link href="/settings/report"><Activity size={21} /><span><strong>사용 기록 분석</strong><small>주간·월간 통계와 리포트</small></span><ArrowRight size={18} /></Link>
              </nav>
            </section>
          </div>

          <div className={styles.routineBanner}>
            <div>
              <span className={styles.eyebrow}>DAILY ROUTINE</span>
              <strong>개인 맞춤형 루틴 일정 및 카드 연결</strong>
              <small>오전·오후·저녁 시간대별 표현과 활동 기록을 한눈에 관리해요.</small>
            </div>
            <Link href="/recommendations/routine" className={styles.primaryLink}>루틴 관리 열기 <ArrowRight size={16} /></Link>
          </div>
        </div>
      )}

      {activeTab === 'devices' && (
        <div role="tabpanel" aria-label="기기 및 이력">
          <GuardianManagementPanel key={`management-${user.id}`} userId={user.id} />
          <GuardianBoardPreview key={`preview-${user.id}`} board={board.data} />
          <BoardBackupPanel key={`backup-${user.id}`} userId={user.id} board={board.data} />
        </div>
      )}

      {activeTab === 'records' && (
        <div role="tabpanel" aria-label="소통 및 루틴 기록">
          <GuardianPlanningPanel key={`planning-${user.id}`} userId={user.id} />
          <section className={styles.panel}>
            <div className={styles.panelHead}><div><span className={styles.eyebrow}>CARE DIARY</span><h2>보호자 소통 일지</h2><p>오늘 잘 통했던 표현이나 도움이 필요했던 순간을 기록해 보세요.</p></div><BookHeart className={styles.decorIcon} size={28} /></div>
            {apiConfig.useMockApi ? <div className={styles.empty}>시연 모드에서는 일지를 서버에 저장하지 않아요.</div> : <>
              <form className={styles.noteForm} onSubmit={event => { event.preventDefault(); if (noteDraft.trim()) addNote.mutate(noteDraft.trim()) }}>
                <label htmlFor="guardian-note">소통 기록 작성</label>
                <textarea id="guardian-note" maxLength={500} rows={3} placeholder="예: 물을 마시고 싶을 때 직접 '물 주세요' 카드를 찾아 표현했어요." value={noteDraft} onChange={event => setNoteDraft(event.target.value)} />
                <div><small>{noteDraft.length} / 500자</small><button type="submit" disabled={addNote.isPending || !noteDraft.trim()}><Plus size={17} /> {addNote.isPending ? '저장 중…' : '기록 저장'}</button></div>
              </form>
              {notes.data?.length ? <div className={styles.noteSearch}><Search size={17} aria-hidden="true" /><input type="search" aria-label="최근 소통 일지 검색" placeholder="최근 50개 기록에서 검색" maxLength={100} value={noteSearch} onChange={event => setNoteSearch(event.target.value)} /><small>{filteredNotes.length}건</small></div> : null}
              {notes.isError ? <p className={styles.empty}>일지를 불러오지 못했어요. 새로고침을 눌러 다시 시도해 주세요.</p> : notes.isLoading ? <p className={styles.empty}>저장한 기록을 불러오고 있어요…</p> : filteredNotes.length ? <ul className={styles.noteList}>{filteredNotes.map(note => <li key={note.id}>
                {editingNote?.id === note.id && editingNote.userId === user.id ? <form className={styles.noteEdit} onSubmit={event => { event.preventDefault(); if (editingNote.content.trim()) updateNote.mutate(editingNote) }}><label htmlFor={`edit-note-${note.id}`}>소통 기록 수정</label><textarea id={`edit-note-${note.id}`} rows={3} maxLength={500} value={editingNote.content} disabled={updateNote.isPending} onChange={event => setEditingNote({ ...editingNote, content: event.target.value })} /><div><small>{editingNote.content.length}/500자</small><button type="button" disabled={updateNote.isPending} onClick={() => setEditingNote(null)}>취소</button><button type="submit" disabled={updateNote.isPending || !editingNote.content.trim()}>저장</button></div></form> : <><div><time><CalendarDays size={12} aria-hidden style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />{recentTime(note.createdAt)}</time><p>{note.content}</p></div><div className={styles.noteActions}><button type="button" title="기록 수정" aria-label="소통 기록 수정" disabled={updateNote.isPending || removeNote.isPending} onClick={() => { if (editingNote && !window.confirm('수정 중인 기록을 취소할까요?')) return; setEditingNote({ userId: user.id, id: note.id, content: note.content }) }}><Pencil size={17} /></button><button type="button" title="기록 삭제" aria-label="소통 기록 삭제" disabled={removeNote.isPending || updateNote.isPending} onClick={() => { if (window.confirm('이 기록을 삭제할까요?')) removeNote.mutate(note.id) }}><Trash2 size={17} /></button></div></>}
              </li>)}</ul> : <p className={styles.empty}>{noteSearch.trim() ? '검색 조건과 일치하는 최근 기록이 없어요.' : '첫 번째 소통 기록을 남겨 보세요. 이 일지는 계정에 안전하게 저장돼요.'}</p>}
            </>}
          </section>
        </div>
      )}

      {activeTab === 'expressions' && (
        <div role="tabpanel" aria-label="표현 및 협업">
          <section className={styles.panel}>
            <div className={styles.panelHead}><div><span className={styles.eyebrow}>SITUATION BOARD</span><h2>상황별 표현 꾸러미</h2><p>자주 겪는 상황에 필요한 표현을 AAC 판에 추가할 수 있어요. 기존 카드는 중복해서 넣지 않아요.</p></div></div>
            <div className={styles.scenarioTabs} role="tablist" aria-label="표현 상황 선택">
              {SCENARIOS.map(item => <button key={item.id} type="button" role="tab" aria-selected={activeScenario === item.id} className={activeScenario === item.id ? styles.selected : ''} onClick={() => setActiveScenario(item.id)}><span>{item.icon}</span>{item.name}</button>)}
            </div>
            <div className={styles.scenarioContent}>
              <div><h3>{selectedScenario.icon} {selectedScenario.name}</h3><p>{selectedScenario.description}</p><div className={styles.phrases}>{selectedScenario.sentences.map(text => <span key={text}>{text}</span>)}</div><small>{alreadyAdded} / {selectedScenario.sentences.length}개 카드가 이미 등록되어 있어요.</small></div>
              <button type="button" className={styles.addButton} disabled={saveScenario.isPending || board.isLoading || board.isError || alreadyAdded === selectedScenario.sentences.length} onClick={() => saveScenario.mutate(selectedScenario)}>{alreadyAdded === selectedScenario.sentences.length ? <><Check size={18} /> 등록 완료</> : <><Plus size={18} /> {saveScenario.isPending ? '저장 중…' : '이 표현들 AAC 판에 추가'}</>}</button>
            </div>
          </section>

          <GuardianCollaborationPanel key={`collaboration-${user.id}`} userId={user.id} board={board.data} recent={recent} />

          <section className={styles.panel}>
            <div className={styles.panelHead}><div><span className={styles.eyebrow}>CARE GUIDE</span><h2>보호자를 위한 작은 팁</h2><p>사용자의 표현을 기다리고 존중하는 습관부터 시작해요.</p></div><HeartHandshake className={styles.decorIcon} size={28} /></div>
            <div className={styles.tips}>
              <article><span>01</span><div><strong>표현할 시간을 충분히 주기</strong><p>AAC 카드를 찾거나 문장을 구성하는 동안 서두르지 않고 기다려 주세요.</p></div></article>
              <article><span>02</span><div><strong>익숙한 표현에서 시작하기</strong><p>식사·이동·놀이 등 매일 반복되는 상황에 필요한 단어부터 함께 익혀요.</p></div></article>
              <article><span>03</span><div><strong>말하는 내용을 먼저 존중하기</strong><p>문장의 형태보다 사용자가 전하려는 의미에 귀 기울여 주세요.</p></div></article>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
