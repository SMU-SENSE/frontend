'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Folder,
  HeartHandshake,
  Search,
  ImagePlus,
  Plus,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Volume2,
  WandSparkles,
  X,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { aacUserApi } from '../../api/aacUsers'
import { apiConfig } from '../../api/client'
import { guardianLiveApi, type LiveId, type LiveRoutine } from '../../api/guardianLive'
import { recommendationsApi } from '../../api/recommendations'
import { routinePlannerApi, routinePlannerAvailable, type RoutineDayData } from '../../api/routinePlanner'
import { MAX_ROUTINE_CARDS, koreaDate } from '../../lib/routinePlanner'
import { ErrorState, PageLoader } from '../../components/ui/AsyncState'
import { NotificationBell } from '../../components/notifications/NotificationBell'
import { useToast } from '../../components/ui/ToastProvider'
import { subscribeGuardianEvents } from '../../lib/guardianEventStream'
import { AacSymbol } from '../../components/AacSymbol'
import { MAX_COMPOSED_WORDS, symbolColor } from '../../lib/witalk'
import { speakKorean, stopKorean } from '../../lib/koreanSpeech'
import type { Sentence } from '../../types/models'

type CardCustomization = { text?: string; imageUrl?: string }

const ONBOARDING_KEY = 'malmoa-guardian-onboarding-completed'
const CARD_COLORS = ['#F4C8A8', '#A9DDBB', '#B9D2F3', '#E3C4EF', '#F6D991', '#BFD5C8', '#F2B8BE']
const CARD_EMOJI = ['💬', '👤', '🍚', '🏠', '🙌', '😊', '🔗']
const DEFAULT_CATEGORY_ICONS: Record<string, string> = { 긴급어: '🆘', 사람: '👩', '음식·장소·신체': '🍱', 행동: '🙌', '감정·설명': '😊', 대화: '💬', 문법: '🔗' }

export default function DashboardPage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const aacUsers = useQuery({ queryKey: ['aac-users'], queryFn: aacUserApi.list })
  const activeUser = aacUsers.data?.find((item) => item.active) ?? aacUsers.data?.[0] ?? null
  const board = useQuery({
    queryKey: ['guardian-board', activeUser?.id],
    queryFn: () => guardianLiveApi.board(activeUser!.id),
    enabled: Boolean(activeUser),
    refetchInterval: apiConfig.useMockApi ? false : 15000,
  })
  const aiContext = useQuery({
    queryKey: ['aac-ai-context', activeUser?.id],
    queryFn: () => recommendationsApi.context(activeUser!.id),
    enabled: Boolean(activeUser) && !apiConfig.useMockApi,
    staleTime: 30 * 1000,
  })
  const tutorialQuery = useQuery({
    queryKey: ['guardian-tutorial'],
    queryFn: guardianLiveApi.tutorial,
    enabled: !apiConfig.useMockApi,
    staleTime: 5 * 60 * 1000,
  })
  const todayKst = koreaDate()
  const routinesQuery = useQuery({
    queryKey: ['guardian-routines', activeUser?.id],
    queryFn: () => guardianLiveApi.routines(activeUser!.id),
    enabled: Boolean(activeUser) && routinePlannerAvailable,
    staleTime: 30_000,
  })
  const routineDayQuery = useQuery({
    queryKey: ['routine-planner', activeUser?.id, todayKst],
    queryFn: () => routinePlannerApi.day(activeUser!.id, todayKst),
    enabled: Boolean(activeUser) && routinePlannerAvailable,
    staleTime: 30_000,
  })
  const [categoryId, setCategoryId] = useState<string>('all')
  const [editMode, setEditMode] = useState(false)
  const [cardSearch, setCardSearch] = useState('')
  const [editing, setEditing] = useState<Sentence | null>(null)
  const [newCardOpen, setNewCardOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [phraseIds, setPhraseIds] = useState<string[]>([])
  const [recentIds, setRecentIds] = useState<string[]>([])
  const [recentReadyUserId, setRecentReadyUserId] = useState<number | null>(null)
  const [favoriteOverrides, setFavoriteOverrides] = useState<Record<string, boolean>>({})
  const [categoryIcons, setCategoryIcons] = useState<Record<string, string>>({})
  const [onboardingStep, setOnboardingStep] = useState(0)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressTriggered = useRef(false)
  const pressStart = useRef<{ x: number; y: number } | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)

  useEffect(() => {
    if (!activeUser) {
      setOnboardingStep(0)
      return
    }

    if (apiConfig.useMockApi) {
      setOnboardingStep(window.localStorage.getItem(ONBOARDING_KEY) === '1' ? 0 : 1)
      return
    }

    if (tutorialQuery.data) {
      setOnboardingStep(tutorialQuery.data.completed ? 0 : 1)
    }
  }, [activeUser?.id, tutorialQuery.data])

  useEffect(() => {
    if (!activeUser) return
    const key = `malmoa-category-icons-${activeUser.id}`
    try {
      const scoped = window.localStorage.getItem(key)
      const legacy = scoped ? null : window.localStorage.getItem('malmoa-category-icons')
      const raw = scoped ?? legacy
      setCategoryIcons(raw ? JSON.parse(raw) as Record<string, string> : {})
      if (legacy) {
        window.localStorage.setItem(key, legacy)
        window.localStorage.removeItem('malmoa-category-icons')
      }
    } catch {
      setCategoryIcons({})
    }
    setCategoryId('all')
    setCardSearch('')
    setSelectedId(null)
    setPhraseIds([])
    const recentKey = `malmoa-recent-cards-${activeUser.id}`
    try {
      const stored = JSON.parse(window.localStorage.getItem(recentKey) ?? '[]') as unknown
      setRecentIds(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string').slice(0, 12) : [])
    } catch {
      setRecentIds([])
    }
    setRecentReadyUserId(activeUser.id)
    if (apiConfig.useMockApi) {
      try {
        const stored = JSON.parse(window.localStorage.getItem(`malmoa-favorite-overrides-${activeUser.id}`) ?? '{}') as unknown
        setFavoriteOverrides(stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, boolean> : {})
      } catch {
        setFavoriteOverrides({})
      }
    } else {
      setFavoriteOverrides({})
    }
    setEditing(null)
    setNewCardOpen(false)
    setEditMode(false)
  }, [activeUser?.id])

  useEffect(() => {
    if (!activeUser || recentReadyUserId !== activeUser.id) return
    try {
      window.localStorage.setItem(`malmoa-recent-cards-${activeUser.id}`, JSON.stringify(recentIds))
    } catch {
      // Browser storage can be disabled; keep the session's recent cards.
    }
  }, [activeUser?.id, recentReadyUserId, recentIds])

  useEffect(() => {
    if (apiConfig.useMockApi || !activeUser || !aiContext.data) return
    const serverRecentIds = aiContext.data.prioritizedVocabulary
      .filter((item) => item.lastUsedAt)
      .sort((a, b) => new Date(b.lastUsedAt!).getTime() - new Date(a.lastUsedAt!).getTime())
      .slice(0, 12)
      .map((item) => String(item.cardId))
    setRecentIds(serverRecentIds)
    setRecentReadyUserId(activeUser.id)
  }, [activeUser?.id, aiContext.data])

  useEffect(() => {
    if (apiConfig.useMockApi || !activeUser) return
    const userId = activeUser.id
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', userId] })
      void queryClient.invalidateQueries({ queryKey: ['aac-ai-context', userId] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', userId] })
    }
    const cardUsed = (event: MessageEvent<string>) => {
      refresh()
      try {
        const payload = JSON.parse(event.data) as { cardId?: number | string }
        if (payload.cardId === undefined || payload.cardId === null) return
        const id = String(payload.cardId)
        setRecentIds((current) => [id, ...current.filter((item) => item !== id)].slice(0, 12))
      } catch {
        // Invalid SSE payload must not interrupt the live board subscription.
      }
    }
    return subscribeGuardianEvents(userId, {
      BOARD_UPDATED: refresh,
      SETTINGS_UPDATED: refresh,
      STATUS_UPDATED: refresh,
      CARD_USED: cardUsed,
    })
  }, [activeUser?.id, queryClient])

  const completeTutorialMutation = useMutation({
    mutationFn: guardianLiveApi.completeTutorial,
    onSuccess: (tutorial) => {
      queryClient.setQueryData(['guardian-tutorial'], tutorial)
      setOnboardingStep(0)
    },
    onError: (error) => showToast(error.message, 'error'),
  })

  const favoriteMutation = useMutation({
    mutationFn: async ({ id, favorite }: { id: LiveId; favorite: boolean }) => { await guardianLiveApi.setFavorite(activeUser!.id, id, favorite) },
    onSuccess: (_result, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', activeUser?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', activeUser?.id] })
      if (apiConfig.useMockApi && activeUser) {
        const next = { ...favoriteOverrides, [String(variables.id)]: variables.favorite }
        setFavoriteOverrides(next)
        try {
          window.localStorage.setItem(`malmoa-favorite-overrides-${activeUser.id}`, JSON.stringify(next))
        } catch {
          // Keep the current session working if local storage is unavailable.
        }
      }
      setEditing((current) => current && String(current.id) === String(variables.id)
        ? { ...current, favorite: variables.favorite }
        : current)
    },
    onError: (error) => showToast(error.message, 'error'),
  })
  const removeMutation = useMutation({
    mutationFn: (id: LiveId) => guardianLiveApi.deleteCard(activeUser!.id, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', activeUser?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', activeUser?.id] })
      void queryClient.invalidateQueries({ queryKey: ['routine-planner', activeUser?.id] })
      setEditing(null)
      setSelectedId(null)
      showToast('상징 카드가 삭제되었어요.')
    },
    onError: (error) => showToast(error.message, 'error'),
  })
  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: LiveId; input: { content?: string; imageUrl?: string | null } }) =>
      guardianLiveApi.updateCard(activeUser!.id, id, {
        text: input.content,
        // A photo-only edit must not replace a full spoken sentence with a short card label.
        ttsText: board.data?.cards.find(card => String(card.id) === String(id))?.text === input.content
          ? undefined : input.content,
        imageUrl: input.imageUrl,
      }),
    onSuccess: (_result, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', activeUser?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', activeUser?.id] })
      setEditing(null)
      showToast('상징 카드가 저장되었어요.')
    },
    onError: (error) => showToast(error.message, 'error'),
  })

  const inlineTextMutation = useMutation({
    mutationFn: ({ id, text }: { id: LiveId; text: string }) =>
      guardianLiveApi.updateCard(activeUser!.id, id, { text, ttsText: text }),
    onSuccess: (_result, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', activeUser?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', activeUser?.id] })
      setEditing((current) => current && String(current.id) === String(variables.id)
        ? { ...current, content: variables.text }
        : current)
      showToast('카드 텍스트가 저장되었어요.')
    },
    onError: (error) => showToast(error.message, 'error'),
  })

  const reorderMutation = useMutation({
    mutationFn: async ({ fromId, toId }: { fromId: string; toId: string }) => {
      if (!activeUser || !board.data) throw new Error('연결된 사용자 판이 없습니다.')
      const cards = [...board.data.cards].sort((a, b) => a.displayOrder - b.displayOrder)
      const fromIndex = cards.findIndex((item) => String(item.id) === fromId)
      const toIndex = cards.findIndex((item) => String(item.id) === toId)
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return
      const [moved] = cards.splice(fromIndex, 1)
      cards.splice(toIndex, 0, moved)
      // Initial board orders may contain gaps or duplicate values. Normalize the
      // whole board, not only the moved range, so every card keeps its place.
      for (let index = 0; index < cards.length; index += 1) {
        if (cards[index].displayOrder !== index) {
          await guardianLiveApi.updateCard(activeUser.id, cards[index].id, { displayOrder: index })
        }
      }
    },
    onSuccess: () => showToast(apiConfig.useMockApi ? '시연용 카드 순서가 이 브라우저에 저장되었습니다.' : '카드 순서가 사용자 판에 저장되었습니다.'),
    onError: (error) => showToast(error.message, 'error'),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', activeUser?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', activeUser?.id] })
    },
  })

  const isLoading = aacUsers.isLoading || (Boolean(activeUser) && board.isLoading)
  const error = aacUsers.error ?? board.error
  // On a fresh D1 account there is no AAC user yet. Enter the original
  // onboarding flow instead of rendering the legacy placeholder dashboard.
  // Wait for a fresh list so a cached empty result cannot redirect a user
  // who has just completed onboarding.
  useEffect(() => {
    if (!isLoading && !aacUsers.isFetching && !error && !activeUser) {
      router.replace('/onboarding/profile')
    }
  }, [activeUser, aacUsers.isFetching, error, isLoading, router])
  const [playing, setPlaying] = useState(false)
  const [lastPhrase, setLastPhrase] = useState('')
  useEffect(() => {
    setLastPhrase('')
    setPlaying(false)
    return stopKorean
  }, [activeUser?.id])

  if (isLoading) return <PageLoader label="AAC 판을 불러오는 중입니다." />
  if (error) return <ErrorState message={error.message} onRetry={() => { aacUsers.refetch(); board.refetch() }} />
  if (!activeUser) return <PageLoader label="사용자 등록 화면으로 이동하는 중입니다." />
  if (!board.data) return <ErrorState message="사용자 AAC 판을 불러오지 못했습니다." onRetry={() => board.refetch()} />

  const categoryItems = [...board.data.categories]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((item) => ({ id: String(item.id), name: item.name, color: item.color, icon: item.icon, order: item.displayOrder, sentenceCount: 0 }))
  const sentenceItems: Sentence[] = [...board.data.cards]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((item) => ({
      id: String(item.id),
      content: item.text,
      categoryId: String(item.categoryId),
      categoryName: board.data?.categories.find((category) => String(category.id) === String(item.categoryId))?.name,
      favorite: apiConfig.useMockApi ? (favoriteOverrides[String(item.id)] ?? item.favorite) : item.favorite,
      source: 'manual',
      useCount: 0,
      lastUsedAt: null,
      createdAt: '',
      imageUrl: item.imageUrl,
    }))
  const columns = board.data.gridSize === 'GRID_2X2' ? 2 : board.data.gridSize === 'GRID_3X3' ? 3 : 4
  const recommendedIds = [...new Set([...recentIds, ...sentenceItems.filter((item) => item.favorite).map((item) => item.id)])]
  const searchTerm = cardSearch.trim().normalize('NFC').toLocaleLowerCase('ko-KR')
  const matchesSearch = (item: Sentence) => `${item.content} ${item.categoryName ?? ''}`.normalize('NFC').toLocaleLowerCase('ko-KR').includes(searchTerm)
  const visible = searchTerm ? sentenceItems.filter(matchesSearch) : categoryId === 'all'
    ? sentenceItems
    : categoryId === 'recommend'
      ? recommendedIds.map((id) => sentenceItems.find((item) => item.id === id)).filter((item): item is Sentence => Boolean(item))
    : categoryId === 'recent'
      ? recentIds.map((id) => sentenceItems.find((item) => item.id === id)).filter((item): item is Sentence => Boolean(item))
      : categoryId === 'favorite'
        ? sentenceItems.filter((item) => item.favorite)
        : sentenceItems.filter((item) => item.categoryId === categoryId)
  const phraseItems = phraseIds
    .map((id) => sentenceItems.find((item) => item.id === id))
    .filter((item): item is Sentence => Boolean(item))
  const hasEmergency = board.data.status === 'EMERGENCY'

  function beginPress(sentence: Sentence, x: number, y: number) {
    if (pressTimer.current) clearTimeout(pressTimer.current)
    pressStart.current = { x, y }
    pressTriggered.current = false
    pressTimer.current = setTimeout(() => {
      pressTriggered.current = true
      setEditing(sentence)
    }, 1000)
  }
  function endPress() {
    if (pressTimer.current) clearTimeout(pressTimer.current)
    pressTimer.current = null
    pressStart.current = null
  }
  function movePress(x: number, y: number) {
    if (pressStart.current && Math.hypot(x - pressStart.current.x, y - pressStart.current.y) > 12) endPress()
  }
  function closeOnboarding() {
    if (apiConfig.useMockApi) {
      window.localStorage.setItem(ONBOARDING_KEY, '1')
      setOnboardingStep(0)
      return
    }

    setOnboardingStep(0)
    completeTutorialMutation.mutate()
  }

  function togglePhrase(id: string) {
    setPhraseIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id)
      if (current.length >= MAX_COMPOSED_WORDS) {
        showToast(`상징은 최대 ${MAX_COMPOSED_WORDS}개까지 선택할 수 있어요.`, 'error')
        return current
      }
      return [...current, id]
    })
    setRecentIds((current) => [id, ...current.filter((item) => item !== id)].slice(0, 12))
  }

  function speakText(text: string) {
    if (!text.trim()) return
    const ok = speakKorean(text, activeUser?.voiceType ?? 'CHILD_MALE', activeUser?.speechRate ?? 1,
      activeUser?.speechVolume ?? 1, success => {
        setPlaying(false)
        if (!success) showToast('한국어 음성을 재생하지 못했어요.', 'error')
      })
    setPlaying(ok)
    setLastPhrase(text)
    if (!ok) {
      showToast('이 기기에서는 음성 출력을 지원하지 않습니다.', 'error')
      return
    }
  }

  function speakPhrase() {
    if (!phraseItems.length) return showToast('먼저 상징을 선택해 주세요.', 'error')
    const phrases = phraseItems.map(item =>
      board.data?.cards.find(card => String(card.id) === item.id)?.ttsText?.trim() || item.content,
    )
    speakText(phrases.join(' '))
  }

  return (
    <div className="gp-home">
      <header className="gp-home__header">
        <Link href="/" className="gp-wordmark">Mal<span>Moa</span></Link>
        <div className="gp-home__actions">
          <NotificationBell />
          <Link href="/settings/care" className="gp-head-btn" title="보호자 소통 센터"><HeartHandshake size={18} /> 소통 센터</Link>
          <Link href="/settings" className="gp-head-btn"><Settings size={18} /> 설정</Link>
          <button type="button" className={editMode ? 'gp-edit-toggle is-on' : 'gp-edit-toggle'} onClick={() => setEditMode((value) => !value)}><SlidersHorizontal size={18} /> 보호자 편집 모드 <b>{editMode ? 'ON' : 'OFF'}</b></button>
          <Link href="/connect" className={!apiConfig.useMockApi && hasEmergency ? 'gp-status is-alert' : 'gp-status'} aria-label={apiConfig.useMockApi ? '시연 모드 · 실제 사용자 상태가 아닙니다' : '사용자 연결 관리'}><i />{apiConfig.useMockApi ? '시연 모드' : hasEmergency ? '긴급' : '안정'}</Link>
        </div>
      </header>

      {editMode ? (
        <div className="gp-edit-toolbar">
          <button type="button" onClick={() => setNewCardOpen(true)}><Plus size={17} /> 신규 카드 추가</button>
          <button type="button" disabled={!selectedId} onClick={() => { const item = sentenceItems.find((sentence) => sentence.id === selectedId); if (item && window.confirm('상징 카드를 삭제하시겠습니까?')) removeMutation.mutate(item.id) }}><Trash2 size={17} /> 선택 카드 삭제</button>
          <Link href="/settings/categories"><Folder size={17} /> 카테고리 편집</Link>
          <button type="button" disabled={!selectedId} onClick={() => { const item = sentenceItems.find((sentence) => sentence.id === selectedId); if (item) favoriteMutation.mutate({ id: item.id, favorite: !item.favorite }) }}><Star size={17} /> 즐겨찾기 등록 및 해제</button>
        </div>
      ) : null}

      <div className="gp-live">
        <aside className="gp-categories" aria-label="AAC 카테고리">
          <button type="button" className={!searchTerm && categoryId === 'all' ? 'is-active' : ''} onClick={() => { setCardSearch(''); setCategoryId('all') }}><span>▦</span><b>전체</b></button>
          <button type="button" title="즐겨찾기와 이 화면에서 선택했거나 사용자 기기에서 사용한 상징을 보여줍니다" className={!searchTerm && categoryId === 'recommend' ? 'is-active is-recommend' : 'is-recommend'} onClick={() => { setCardSearch(''); setCategoryId('recommend') }}><span>✦</span><b>추천</b></button>
          <button type="button" title="이 화면에서 선택했거나 사용자 기기에서 사용한 상징(접속 중 수신 기록)" className={!searchTerm && categoryId === 'recent' ? 'is-active' : ''} onClick={() => { setCardSearch(''); setCategoryId('recent') }}><span>↺</span><b>최근</b></button>
          <button type="button" className={!searchTerm && categoryId === 'favorite' ? 'is-active' : ''} onClick={() => { setCardSearch(''); setCategoryId('favorite') }}><span>★</span><b>즐겨찾기</b></button>
          {categoryItems.map((category, index) => <button type="button" key={category.id} className={!searchTerm && categoryId === category.id ? 'is-active' : ''} onClick={() => { setCardSearch(''); setCategoryId(category.id) }}><span>{category.icon || categoryIcons[category.id] || DEFAULT_CATEGORY_ICONS[category.name] || CARD_EMOJI[index % CARD_EMOJI.length]}</span><b>{category.name}</b></button>)}
        </aside>

        <section className="gp-board" aria-label="사용자 AAC 라이브 판">
          <div className="gp-card-search"><Search size={18} aria-hidden="true" /><input type="search" aria-label="전체 AAC 카드 검색" placeholder="카드 문장 또는 카테고리 검색" maxLength={80} value={cardSearch} onChange={event => { setCardSearch(event.target.value); setSelectedId(null) }} />{cardSearch ? <button type="button" aria-label="검색어 지우기" onClick={() => setCardSearch('')}><X size={18} /></button> : null}</div>
          {searchTerm ? <p className="gp-card-search-count" role="status">전체 카드에서 {visible.length}개 검색됨</p> : null}
          <div className={`gp-board-grid gp-board-grid--${columns}`} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {visible.length === 0 ? <div className="gp-empty">{searchTerm ? '검색 결과가 없어요. 다른 단어나 카테고리를 검색해 보세요.' : categoryId === 'recommend' ? '즐겨찾기를 등록하거나 상징을 선택하면 이곳에 표시돼요.' : '이 카테고리에 표시할 카드가 아직 없어요.'}</div> : visible.map((sentence, index) => {
              const selected = selectedId === sentence.id
              const displayText = sentence.content
              const displayImage = sentence.imageUrl || ''
              const categoryIndex = categoryItems.findIndex((category) => category.id === sentence.categoryId)
              const category = categoryItems[categoryIndex]
              return (
                <div
                  key={sentence.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`${displayText} 상징`}
                  aria-pressed={editMode ? selected : phraseIds.includes(sentence.id)}
                  className="gp-symbol"
                  draggable={editMode && !reorderMutation.isPending}
                  style={{ '--card-color': category?.color || symbolColor(category?.name) || CARD_COLORS[index % CARD_COLORS.length], outline: selected ? '3px solid #149E69' : undefined } as React.CSSProperties}
                  onClick={() => {
                    if (pressTriggered.current) {
                      pressTriggered.current = false
                      return
                    }
                    if (editMode) setSelectedId((current) => current === sentence.id ? null : sentence.id)
                    else togglePhrase(sentence.id)
                  }}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return
                    if (event.key === 'F2') {
                      event.preventDefault()
                      setEditing(sentence)
                      return
                    }
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    if (editMode) setSelectedId((current) => current === sentence.id ? null : sentence.id)
                    else togglePhrase(sentence.id)
                  }}
                  onPointerDown={(event) => { if (event.button === 0 && !reorderMutation.isPending) beginPress(sentence, event.clientX, event.clientY) }}
                  onPointerMove={(event) => movePress(event.clientX, event.clientY)}
                  onPointerUp={endPress}
                  onPointerCancel={endPress}
                  onPointerLeave={endPress}
                  onContextMenu={(event) => { event.preventDefault(); endPress(); pressTriggered.current = true; setEditing(sentence) }}
                  onDragStart={(event) => { endPress(); setDragId(sentence.id); event.dataTransfer.setData('text/plain', sentence.id); event.dataTransfer.effectAllowed = 'move' }}
                  onDragOver={(event) => { if (editMode && !reorderMutation.isPending) event.preventDefault() }}
                  onDrop={(event) => {
                    event.preventDefault()
                    const source = dragId || event.dataTransfer.getData('text/plain')
                    if (editMode && source && source !== sentence.id && !reorderMutation.isPending) reorderMutation.mutate({ fromId: source, toId: sentence.id })
                    setDragId(null)
                  }}
                  onDragEnd={() => setDragId(null)}
                >
                  <button
                    type="button"
                    className={sentence.favorite ? 'gp-star is-on' : 'gp-star'}
                    aria-label={sentence.favorite ? `${displayText} 즐겨찾기 해제` : `${displayText} 즐겨찾기 등록`}
                    disabled={favoriteMutation.isPending}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => { event.stopPropagation(); favoriteMutation.mutate({ id: sentence.id, favorite: !sentence.favorite }) }}
                  >{sentence.favorite ? '★' : '☆'}</button>
                  {displayImage ? <img src={displayImage.startsWith('/api/') ? `${apiConfig.baseUrl}${displayImage}` : displayImage} alt="" className="gp-symbol__visual" style={{ objectFit: 'cover' }} /> : <span className="gp-symbol__visual"><AacSymbol label={displayText} /></span>}
                  <strong>{displayText}</strong>
                </div>
              )
            })}
          </div>
        </section>

        <aside className="gp-composer" aria-label="문장 조합 영역">
          <div className="gp-composer__selection">
            {phraseItems.length === 0 ? (
              <div className="gp-composer__empty">상징을 골라 보세요</div>
            ) : (
              <div className="gp-composer__chips">
                {phraseItems.map((item) => (
                  <button type="button" key={item.id} onClick={() => togglePhrase(item.id)}>
                    <span>{item.imageUrl ? <img src={item.imageUrl.startsWith('/api/') ? `${apiConfig.baseUrl}${item.imageUrl}` : item.imageUrl} alt="" /> : <AacSymbol label={item.content} size={32} />}</span>
                    <strong>{item.content}</strong>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="gp-composer__actions">
            <button type="button" className="is-reset" onClick={() => setPhraseIds([])}><RotateCcw size={18} />초기화</button>
            <button type="button" className="is-ai" onClick={() => showToast(phraseItems.length ? 'AI 문장 변환은 아직 연결되지 않았어요.' : '먼저 상징을 선택해 주세요.', 'error')}><WandSparkles size={18} />AI 변환</button>
            <button type="button" className="is-speak" disabled={!lastPhrase || playing} onClick={() => speakText(lastPhrase)}>다시 듣기</button>
            <button type="button" className="is-speak" aria-label={playing ? '정지' : '말하기'} disabled={!playing && !phraseItems.length} onClick={playing ? () => { stopKorean(); setPlaying(false) } : speakPhrase}>
              {playing ? '■ 정지' : <><Volume2 size={18} />말하기</>}
            </button>
          </div>
        </aside>
      </div>

      <div className="gp-quickbar" aria-label="빠른 대화">
        {['네', '아니요', '잠깐만요', '몰라요', '뭐예요'].map((text) => <button type="button" key={text} onClick={() => speakText(text)}>{text}</button>)}
      </div>

      {editing ? <CardEditor userId={activeUser.id} sentence={editing} routines={routinePlannerAvailable ? routinesQuery.data ?? [] : []} routineDay={routineDayQuery.data} saving={updateMutation.isPending || inlineTextMutation.isPending} onClose={() => setEditing(null)} onUploadImage={(file) => guardianLiveApi.uploadImage(activeUser.id, file).then((result) => result.url)} onSave={(next) => {
        updateMutation.mutate({
          id: editing.id,
          input: {
            content: next.text?.trim() || editing.content,
            // The backend PATCH treats null as "unchanged"; an empty string clears the image.
            imageUrl: next.imageUrl === '' ? '' : next.imageUrl ?? editing.imageUrl ?? '',
          },
        })
      }} onCommitText={(text) => inlineTextMutation.mutate({ id: editing.id, text })} onFavorite={() => favoriteMutation.mutate({ id: editing.id, favorite: !editing.favorite })} onDelete={() => { if (window.confirm('상징 카드를 삭제하시겠습니까?')) removeMutation.mutate(editing.id) }} /> : null}
      {newCardOpen ? <NewCardModal userId={activeUser.id} categories={categoryItems} routines={routinePlannerAvailable ? routinesQuery.data ?? [] : []} routineDay={routineDayQuery.data} nextOrder={Math.max(-1, ...board.data.cards.map((item) => item.displayOrder)) + 1} onClose={() => setNewCardOpen(false)} /> : null}
      {onboardingStep ? <Onboarding step={onboardingStep} onNext={() => onboardingStep === 1 ? setOnboardingStep(2) : closeOnboarding()} onSkip={closeOnboarding} /> : null}
    </div>
  )
}

function CardEditor({ userId, sentence, routines, routineDay, saving, onClose, onUploadImage, onSave, onCommitText, onFavorite, onDelete }: { userId: number; sentence: Sentence; routines: LiveRoutine[]; routineDay?: RoutineDayData; saving: boolean; onClose: () => void; onUploadImage: (file: File) => Promise<string>; onSave: (next: CardCustomization) => void; onCommitText: (text: string) => void; onFavorite: () => void; onDelete: () => void }) {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const [text, setText] = useState(sentence.content)
  const [imageUrl, setImageUrl] = useState(sentence.imageUrl ?? '')
  const [uploading, setUploading] = useState(false)
  const numericCardId = /^\d+$/.test(sentence.id) ? Number(sentence.id) : null
  const activeRoutines = routines.filter((r) => r.enabled)
  const toggleRoutineLink = useMutation({
    mutationFn: async (routine: LiveRoutine) => {
      if (numericCardId === null) throw new Error('카드 번호를 확인할 수 없어요.')
      const currentLinks = (routineDay?.links ?? [])
        .filter((l) => String(l.routineId) === String(routine.id))
        .map((l) => l.cardId)
      const isLinked = currentLinks.includes(numericCardId)
      if (!isLinked && currentLinks.length >= MAX_ROUTINE_CARDS) {
        throw new Error(`루틴에는 최대 ${MAX_ROUTINE_CARDS}개의 카드만 연결할 수 있어요.`)
      }
      const next = isLinked
        ? currentLinks.filter((id) => id !== numericCardId)
        : [...currentLinks, numericCardId]
      await routinePlannerApi.cards(userId, Number(routine.id), next)
      return !isLinked
    },
    onSuccess: async (linked) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['routine-planner', userId] }),
        queryClient.invalidateQueries({ queryKey: ['care-device-versions', userId] }),
        queryClient.invalidateQueries({ queryKey: ['routine-summary', userId] }),
      ])
      showToast(linked ? '루틴에 이 카드를 연결했어요.' : '루틴 연결을 해제했어요.')
    },
    onError: (err) => showToast(err.message, 'error'),
  })
  async function loadImage(file?: File) {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      showToast('JPEG, PNG, WEBP 이미지를 5MB 이하로 선택해 주세요.', 'error')
      return
    }
    setUploading(true)
    try {
      setImageUrl(await onUploadImage(file))
    } catch (error) {
      showToast(error instanceof Error ? error.message : '이미지를 업로드하지 못했습니다.', 'error')
    } finally {
      setUploading(false)
    }
  }
  return (
    <div className="gp-edit-modal-backdrop">
      <section className="gp-edit-modal" role="dialog" aria-modal="true" aria-label="상징 카드 편집">
        <button type="button" className="gp-modal-x" aria-label="닫기" onClick={onClose}><X /></button>
        <h2>상징 카드 편집</h2>
        <label>카드 텍스트<input maxLength={80} value={text} onChange={(event) => setText(event.target.value)} onBlur={(event) => {
          const nextText = event.currentTarget.value.trim()
          if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.dataset.cardSave === 'true') return
          if (nextText && nextText !== sentence.content && !saving) onCommitText(nextText)
        }} /></label>
        <label>이미지 변경
          {imageUrl ? <img src={imageUrl.startsWith('/api/') ? `${apiConfig.baseUrl}${imageUrl}` : imageUrl} alt="선택한 상징 미리보기" className="gp-card-image-preview" /> : null}
          <span className="gp-head-btn" style={{ justifyContent: 'center' }}><ImagePlus size={18} /> {uploading ? '업로드 중…' : '이미지 선택'}<input hidden disabled={uploading} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => loadImage(event.target.files?.[0])} /></span>
          {imageUrl ? <button type="button" className="gp-image-remove" onClick={() => setImageUrl('')}>이미지 제거</button> : null}
        </label>
        <button type="button" className="gp-head-btn" style={{ width: '100%', justifyContent: 'center' }} onClick={onFavorite}><Star size={18} />{sentence.favorite ? '즐겨찾기 해제' : '즐겨찾기 등록'}</button>
        {routinePlannerAvailable && numericCardId !== null && activeRoutines.length > 0 ? (
          <div className="gp-routine-bridge">
            <div className="gp-routine-bridge__head">
              <span>연결된 루틴</span>
              <Link href="/recommendations/routine">루틴 관리 →</Link>
            </div>
            <div className="gp-routine-bridge__chips">
              {activeRoutines.map((routine) => {
                const isLinked = (routineDay?.links ?? []).some(
                  (l) => String(l.routineId) === String(routine.id) && l.cardId === numericCardId,
                )
                return (
                  <button
                    key={String(routine.id)}
                    type="button"
                    aria-pressed={isLinked}
                    disabled={toggleRoutineLink.isPending || saving}
                    className={`gp-routine-bridge__chip ${isLinked ? 'is-linked' : ''}`}
                    onClick={() => toggleRoutineLink.mutate(routine)}
                  >
                    {routine.timeOfDay.slice(0, 5)} {routine.title}{isLinked ? ' ✓' : ''}
                  </button>
                )
              })}
            </div>
            <p className="gp-routine-bridge__hint">누르면 해당 루틴에 이 카드를 바로 연결하거나 해제해요.</p>
          </div>
        ) : null}
        <div className="gp-edit-modal__actions"><button type="button" className="danger" onClick={onDelete}><Trash2 size={17} /> 삭제</button><button type="button" className="primary" data-card-save="true" disabled={uploading || saving} onClick={() => onSave({ text: text.trim() || sentence.content, imageUrl })}>{saving ? '저장 중…' : '저장'}</button></div>
      </section>
    </div>
  )
}

function NewCardModal({ userId, categories, routines, routineDay, nextOrder, onClose }: { userId: number; categories: Array<{ id: string; name: string }>; routines: LiveRoutine[]; routineDay?: RoutineDayData; nextOrder: number; onClose: () => void }) {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const [content, setContent] = useState('')
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '')
  const [imageUrl, setImageUrl] = useState('')
  const [uploading, setUploading] = useState(false)
  const [selectedRoutineIds, setSelectedRoutineIds] = useState<string[]>([])
  const activeRoutines = routines.filter((r) => r.enabled)

  useEffect(() => {
    if (categories.length === 0) {
      setCategoryId('')
      return
    }
    if (!categories.some((category) => category.id === categoryId)) {
      setCategoryId(categories[0].id)
    }
  }, [categories, categoryId])

  const mutation = useMutation({
    mutationFn: async () => {
      const created = await guardianLiveApi.createCard(userId, {
        categoryId: /^\d+$/.test(categoryId) ? Number(categoryId) : categoryId,
        text: content.trim(),
        imageUrl: imageUrl || null,
        displayOrder: nextOrder,
      })
      let linked = 0
      if (routinePlannerAvailable && selectedRoutineIds.length > 0 && /^\d+$/.test(String(created.id))) {
        const cardId = Number(created.id)
        for (const rId of selectedRoutineIds) {
          const existing = (routineDay?.links ?? [])
            .filter((l) => String(l.routineId) === rId)
            .map((l) => l.cardId)
          if (existing.includes(cardId) || existing.length >= MAX_ROUTINE_CARDS) continue
          await routinePlannerApi.cards(userId, Number(rId), [...existing, cardId])
          linked++
        }
      }
      return linked
    },
    onSuccess: (linked) => {
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', userId] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', userId] })
      void queryClient.invalidateQueries({ queryKey: ['routine-planner', userId] })
      void queryClient.invalidateQueries({ queryKey: ['routine-summary', userId] })
      showToast(linked > 0 ? `새 카드를 추가하고 루틴 ${linked}개에 연결했어요.` : '새 카드가 추가되었어요.')
      onClose()
    },
    onError: (error) => showToast(error.message, 'error'),
  })

  async function uploadImage(file?: File) {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      showToast('JPEG, PNG, WEBP 이미지를 5MB 이하로 선택해 주세요.', 'error')
      return
    }
    setUploading(true)
    try {
      const result = await guardianLiveApi.uploadImage(userId, file)
      setImageUrl(result.url)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '이미지를 업로드하지 못했습니다.', 'error')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="gp-edit-modal-backdrop">
      <section className="gp-edit-modal" role="dialog" aria-modal="true" aria-label="신규 카드 추가">
        <button type="button" className="gp-modal-x" onClick={onClose} aria-label="닫기"><X /></button>
        <h2>신규 카드 추가</h2>
        <label>카드 텍스트<input autoFocus maxLength={80} placeholder="예: 물 주세요" value={content} onChange={(event) => setContent(event.target.value)} /></label>
        <label>카테고리
          <select value={categoryId} disabled={categories.length === 0} onChange={(event) => setCategoryId(event.target.value)} style={{ height: 50, border: '1px solid #dedee5', borderRadius: 12, padding: '0 14px' }}>
            <option value="" disabled>{categories.length === 0 ? '등록된 카테고리가 없습니다' : '카테고리를 선택하세요'}</option>
            {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {categories.length === 0 ? <small>카테고리를 불러오지 못했어요. <Link href="/settings/categories">카테고리 편집에서 추가하기</Link></small> : null}
        </label>
        <label>상징 이미지 (선택)
          {imageUrl ? <img src={imageUrl.startsWith('/api/') ? apiConfig.baseUrl + imageUrl : imageUrl} alt="새 카드 이미지 미리보기" className="gp-card-image-preview" /> : null}
          <span className="gp-head-btn" style={{ justifyContent: 'center' }}><ImagePlus size={18} />{uploading ? '업로드 중…' : '이미지 선택'}<input hidden type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading || mutation.isPending} onChange={(event) => void uploadImage(event.target.files?.[0])} /></span>
          {imageUrl ? <button type="button" className="gp-image-remove" onClick={() => setImageUrl('')}>이미지 제거</button> : null}
        </label>
        {routinePlannerAvailable && activeRoutines.length > 0 ? (
          <div className="gp-routine-bridge">
            <div className="gp-routine-bridge__head"><span>함께 연결할 루틴 (선택)</span></div>
            <div className="gp-routine-bridge__chips">
              {activeRoutines.map((routine) => {
                const rid = String(routine.id)
                const picked = selectedRoutineIds.includes(rid)
                return (
                  <button
                    key={rid}
                    type="button"
                    aria-pressed={picked}
                    className={`gp-routine-bridge__chip ${picked ? 'is-linked' : ''}`}
                    onClick={() =>
                      setSelectedRoutineIds((curr) =>
                        curr.includes(rid) ? curr.filter((x) => x !== rid) : [...curr, rid],
                      )
                    }
                  >
                    {routine.timeOfDay.slice(0, 5)} {routine.title}{picked ? ' ✓' : ''}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}
        <div className="gp-edit-modal__actions">
          <button type="button" onClick={onClose}>취소</button>
          <button type="button" className="primary" disabled={!content.trim() || !categoryId || uploading || mutation.isPending} onClick={() => mutation.mutate()}>{mutation.isPending ? '추가 중…' : '추가'}</button>
        </div>
      </section>
    </div>
  )
}

function Onboarding({ step, onNext, onSkip }: { step: number; onNext: () => void; onSkip: () => void }) {
  return (
    <div className="gp-onboarding-backdrop">
      <section className="gp-onboarding" role="dialog" aria-modal="true" aria-label="말모아 시작 안내">
        <span className="gp-onboarding__step">{step} / 2</span>
        {step === 1 ? <><Sparkles size={46} /><h2>사용자 문장 이해 수준 설정</h2><p>사용자의 언어 발달 수준에 맞춰 AI 추천 문장 길이를 맞춤 설정할 수 있어요.</p><Link href="/settings/language">언어 수준 바로 설정하기</Link></> : <><SlidersHorizontal size={46} /><h2>보호자 편집 모드</h2><p>보호자 편집 모드 버튼을 켜거나 상징 카드를 꾹 누르면 글자 수정, 즐겨찾기, 루틴 연결까지 할 수 있어요.</p><div className="gp-longpress"><span>꾹</span><strong>상징 카드를 1초 이상 눌러보세요</strong></div></>}
        <div className="gp-onboarding__dots" aria-hidden="true">
          <span className={step === 1 ? 'is-active' : ''} />
          <span className={step === 2 ? 'is-active' : ''} />
        </div>
        <div className="gp-onboarding__actions"><button type="button" onClick={onSkip}>건너뛰기</button><button type="button" onClick={onNext}>{step === 2 ? '시작하기' : '다음'}</button></div>
      </section>
    </div>
  )
}
