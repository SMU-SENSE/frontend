import { ApiError, apiConfig, apiRawRequest, apiRequest } from './client'
import type { AacUserResponse, BackendGridSize, Category, Sentence } from '../types/models'

export type LiveId = string | number
export type LiveStatus = 'STABLE' | 'EMERGENCY'

export interface LiveBoardCategory {
  id: LiveId
  name: string
  color: string
  icon?: string | null
  displayOrder: number
}

export interface LiveBoardCard {
  id: LiveId
  categoryId: LiveId
  text: string
  imageUrl: string | null
  ttsText: string | null
  emergency: boolean
  favorite: boolean
  displayOrder: number
}

export interface LiveBoard {
  aacUserId: number
  version: number
  gridSize: BackendGridSize
  status: LiveStatus
  categories: LiveBoardCategory[]
  cards: LiveBoardCard[]
}

export interface PairingResponse {
  pairingId: number
  qrPayload: string
  inviteCode: string
  expiresAt: string
  remainingSeconds: number
}

export interface CurrentPairingResponse {
  pairingId: number
  status: 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED'
  expiresAt: string
  remainingSeconds: number
}

export interface DeviceResponse {
  id: number
  deviceId: string
  deviceName: string | null
  deviceType: 'TABLET' | 'MOBILE' | 'WEB' | 'UNKNOWN'
  status: string
  pairedAt: string
  lastSeenAt: string | null
}

export interface LiveRoutine {
  id: LiveId
  title: string
  message: string
  timeOfDay: string
  daysOfWeek: string[]
  timezone: string
  enabled: boolean
  lastTriggeredDate?: string | null
}

export interface LivePlace {
  id: LiveId
  name: string
  placeType: 'HOME' | 'SCHOOL' | 'HOSPITAL' | 'THERAPY' | 'OTHER' | string
  address: string
  latitude: number
  longitude: number
  radiusMeters: number
  activeFrom: string
  activeTo: string
}

export interface LiveLocation {
  id: LiveId
  latitude: number
  longitude: number
  accuracyMeters: number | null
  recordedAt: string
  outsidePlaceIds: number[]
}

export interface ReportCountItem { id: LiveId; name: string; count: number }
export interface ReportShareItem { id: LiveId; name: string; count: number; percent: number }
export interface ReportSensorItem { type: string; value: number | null; label: string | null; recordedAt: string }
export interface LiveReport {
  aacUserId: number
  from: string
  to: string
  totalCardActions: number
  emergencyCount: number
  topCards: ReportCountItem[]
  categoryShares: ReportShareItem[]
  sensors: ReportSensorItem[]
  insights: string[]
}

export interface GuardianTutorial {
  currentVersion: number
  completed: boolean
  completedAt: string | null
}

export interface CommunicationProfile {
  aacUserId: number
  sentenceLevel: 1 | 2 | 3 | 4
  maxRecommendedSentenceWords: number
  easyWordsPreferred: boolean
  abstractExpressionsRestricted: boolean
  complexGrammarRestricted: boolean
  conciseDirectPreferred: boolean
}

const pairingKey = (userId: number) => `malmoa-live-pairing-${userId}`
const routineKey = (userId: number) => `malmoa-live-routines-${userId}`
const placeKey = (userId: number) => `malmoa-live-places-${userId}`

function readLocal<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) as T : fallback
  } catch {
    return fallback
  }
}

function writeLocal(key: string, value: unknown) {
  if (typeof window !== 'undefined') window.localStorage.setItem(key, JSON.stringify(value))
}

function categoryToLive(item: Category): LiveBoardCategory {
  return {
    id: item.id,
    name: item.name,
    color: item.color,
    displayOrder: item.order,
  }
}

function sentenceToLive(item: Sentence, displayOrder = 0): LiveBoardCard {
  return {
    id: item.id,
    categoryId: item.categoryId ?? 'uncategorized',
    text: item.content,
    imageUrl: item.imageUrl ?? null,
    ttsText: item.content,
    emergency: item.categoryName === '긴급어',
    favorite: item.favorite,
    displayOrder: item.displayOrder ?? displayOrder,
  }
}

async function mockBoard(userId: number): Promise<LiveBoard> {
  const [categories, sentences, users] = await Promise.all([
    apiRequest<Category[]>('/api/v1/categories'),
    apiRequest<Sentence[]>('/api/v1/sentences?type=all'),
    apiRequest<AacUserResponse[]>('/api/v1/me/aac-users'),
  ])
  const user = users.find((item) => item.id === userId)
  return {
    aacUserId: userId,
    version: Date.now(),
    gridSize: user?.gridSize ?? 'GRID_4X4',
    status: user?.status ?? 'STABLE',
    categories: categories.map((item) => ({
      id: item.id,
      name: item.name,
      color: item.color,
      displayOrder: item.order,
    })),
    cards: sentences.map((item, index) => ({
      id: item.id,
      categoryId: item.categoryId ?? categories[0]?.id ?? 'uncategorized',
      text: item.content,
      imageUrl: item.imageUrl ?? null,
      ttsText: item.content,
      emergency: item.categoryName === '긴급어',
      favorite: item.favorite,
      displayOrder: item.displayOrder ?? index,
    })),
  }
}

function mockPairing(userId: number, refresh = false): PairingResponse {
  const existing = readLocal<PairingResponse | null>(pairingKey(userId), null)
  if (!refresh && existing && new Date(existing.expiresAt).getTime() > Date.now()) return existing
  const inviteCode = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')
  const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
  const next: PairingResponse = {
    pairingId: Date.now(),
    qrPayload: `malmoa://pair?token=${token}`,
    inviteCode,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    remainingSeconds: 600,
  }
  writeLocal(pairingKey(userId), next)
  return next
}

/** Pairing secrets must never survive logout or a different guardian account. */
export function clearPairingSecrets() {
  if (typeof window === 'undefined') return
  try {
    for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = window.sessionStorage.key(index)
      if (key?.startsWith('malmoa-pairing-secret-')) {
        window.sessionStorage.removeItem(key)
      }
    }
  } catch {
    // Private browsing can deny storage; do not block account cleanup.
  }
}

/** Backend image upload returns an absolute-path URL, not a Vercel asset URL. */
function resolveMediaUrl(url: string | null): string | null {
  if (!url || apiConfig.useMockApi) return url
  // Only rewrite paths that the authenticated backend itself serves.
  if (/^\/api\/v1\/me\/aac-users\/\d+\/media\/images\/[0-9a-fA-F-]+\.(jpg|png|webp)$/.test(url)) {
    return `${apiConfig.baseUrl}${url}`
  }
  return url
}

export const guardianLiveApi = {
  tutorial(): Promise<GuardianTutorial> {
    return apiRequest<GuardianTutorial>('/api/v1/me/tutorial')
  },

  completeTutorial(): Promise<GuardianTutorial> {
    return apiRequest<GuardianTutorial>('/api/v1/me/tutorial/complete', { method: 'POST' })
  },

  async board(userId: number): Promise<LiveBoard> {
    if (apiConfig.useMockApi) return mockBoard(userId)
    const board = await apiRequest<LiveBoard>(`/api/v1/me/aac-users/${userId}/board`)
    return {
      ...board,
      cards: board.cards.map((card) => ({
        ...card,
        imageUrl: resolveMediaUrl(card.imageUrl),
      })),
    }
  },

  async issuePairing(userId: number): Promise<PairingResponse> {
    const cacheKey = `malmoa-pairing-secret-${userId}`
    if (typeof window !== 'undefined') {
      try {
        const raw = window.sessionStorage.getItem(cacheKey)
        if (raw) {
          const cached = JSON.parse(raw) as PairingResponse
          if (new Date(cached.expiresAt).getTime() > Date.now()) {
            if (apiConfig.useMockApi) return cached
            // A claim consumes the pairing immediately. Never show an already-used
            // code/QR merely because its original 10-minute TTL has not elapsed.
            try {
              const current = await this.currentPairing(userId)
              if (current.status === 'ACTIVE' && current.pairingId === cached.pairingId) {
                return cached
              }
            } catch (error) {
              if (!(error instanceof ApiError) || ![404, 410].includes(error.status)) {
                throw error
              }
            }
          }
          window.sessionStorage.removeItem(cacheKey)
        }
      } catch (error) {
        if (error instanceof ApiError) throw error
        // Ignore malformed or blocked session storage; the server remains authoritative.
      }
    }
    const issued = apiConfig.useMockApi
      ? mockPairing(userId, false)
      : await apiRequest<PairingResponse>(`/api/v1/me/aac-users/${userId}/device-pairings`, { method: 'POST' })
    if (typeof window !== 'undefined') window.sessionStorage.setItem(cacheKey, JSON.stringify(issued))
    return issued
  },

  async refreshPairing(userId: number): Promise<PairingResponse> {
    const refreshed = apiConfig.useMockApi
      ? mockPairing(userId, true)
      : await apiRequest<PairingResponse>(`/api/v1/me/aac-users/${userId}/device-pairings/refresh`, { method: 'POST' })
    if (typeof window !== 'undefined') window.sessionStorage.setItem(`malmoa-pairing-secret-${userId}`, JSON.stringify(refreshed))
    return refreshed
  },

  currentPairing(userId: number): Promise<CurrentPairingResponse> {
    if (apiConfig.useMockApi) {
      const pairing = readLocal<PairingResponse | null>(pairingKey(userId), null)
      if (!pairing) return Promise.reject(new Error('활성 기기 연결 세션이 없습니다.'))
      const remainingSeconds = Math.max(0, Math.floor((new Date(pairing.expiresAt).getTime() - Date.now()) / 1000))
      return Promise.resolve({ pairingId: pairing.pairingId, status: remainingSeconds > 0 ? 'ACTIVE' : 'EXPIRED', expiresAt: pairing.expiresAt, remainingSeconds })
    }
    return apiRequest<CurrentPairingResponse>(`/api/v1/me/aac-users/${userId}/device-pairings/current`)
  },

  devices(userId: number): Promise<DeviceResponse[]> {
    return apiConfig.useMockApi
      ? Promise.resolve([])
      : apiRequest<DeviceResponse[]>(`/api/v1/me/aac-users/${userId}/devices`)
  },

  revokeDevice(userId: number, deviceId: number) {
    return apiRequest<void>(`/api/v1/me/aac-users/${userId}/devices/${deviceId}`, { method: 'DELETE' })
  },

  async createCategory(userId: number, input: { name: string; color: string; icon?: string; displayOrder: number }): Promise<LiveBoardCategory> {
    if (apiConfig.useMockApi) {
      return categoryToLive(await apiRequest<Category>('/api/v1/categories', { method: 'POST', body: { name: input.name, color: input.color } }))
    }
    return apiRequest<LiveBoardCategory>(`/api/v1/me/aac-users/${userId}/board/categories`, { method: 'POST', body: input })
  },

  async updateCategory(userId: number, categoryId: LiveId, input: Partial<{ name: string; color: string; icon: string; displayOrder: number }>): Promise<LiveBoardCategory> {
    if (apiConfig.useMockApi) {
      return categoryToLive(await apiRequest<Category>(`/api/v1/categories/${categoryId}`, { method: 'PATCH', body: { name: input.name, color: input.color, order: input.displayOrder } }))
    }
    return apiRequest<LiveBoardCategory>(`/api/v1/me/aac-users/${userId}/board/categories/${categoryId}`, { method: 'PATCH', body: input })
  },

  deleteCategory(userId: number, categoryId: LiveId) {
    return apiConfig.useMockApi
      ? apiRequest<void>(`/api/v1/categories/${categoryId}`, { method: 'DELETE' })
      : apiRequest<void>(`/api/v1/me/aac-users/${userId}/board/categories/${categoryId}`, { method: 'DELETE' })
  },

  async createCard(userId: number, input: { categoryId: LiveId; text: string; imageUrl?: string | null; ttsText?: string | null; emergency?: boolean; displayOrder: number }): Promise<LiveBoardCard> {
    if (!apiConfig.useMockApi) {
      if (!input.text.trim() || input.text.length > 80) {
        throw new Error('AAC 카드의 표시 문장은 1~80자여야 해요. 문장을 줄인 다음 저장해 주세요.')
      }
      if (input.ttsText != null && input.ttsText.length > 200) {
        throw new Error('AAC 카드의 음성 출력 문장은 200자 이하여야 해요.')
      }
    }
    if (apiConfig.useMockApi) {
      return sentenceToLive(await apiRequest<Sentence>('/api/v1/sentences', {
        method: 'POST',
        body: { content: input.text, categoryId: String(input.categoryId), favorite: false, imageUrl: input.imageUrl ?? null, displayOrder: input.displayOrder },
      }), input.displayOrder)
    }
    return apiRequest<LiveBoardCard>(`/api/v1/me/aac-users/${userId}/board/cards`, { method: 'POST', body: input })
  },

  async updateCard(userId: number, cardId: LiveId, input: Partial<{ categoryId: LiveId; text: string; imageUrl: string | null; ttsText: string | null; emergency: boolean; displayOrder: number }>): Promise<LiveBoardCard> {
    if (!apiConfig.useMockApi) {
      if (input.text !== undefined && (!input.text.trim() || input.text.length > 80)) {
        throw new Error('AAC 카드의 표시 문장은 1~80자여야 해요.')
      }
      if (input.ttsText != null && input.ttsText.length > 200) {
        throw new Error('AAC 카드의 음성 출력 문장은 200자 이하여야 해요.')
      }
    }
    if (apiConfig.useMockApi) {
      return sentenceToLive(await apiRequest<Sentence>(`/api/v1/sentences/${cardId}`, {
        method: 'PATCH',
        body: { content: input.text, categoryId: input.categoryId ? String(input.categoryId) : undefined, imageUrl: input.imageUrl, displayOrder: input.displayOrder },
      }), input.displayOrder ?? 0)
    }
    return apiRequest<LiveBoardCard>(`/api/v1/me/aac-users/${userId}/board/cards/${cardId}`, { method: 'PATCH', body: input })
  },

  async setFavorite(userId: number, cardId: LiveId, favorite: boolean): Promise<LiveBoardCard> {
    if (apiConfig.useMockApi) {
      return sentenceToLive(await apiRequest<Sentence>(`/api/v1/sentences/${cardId}/favorite`, { method: 'PATCH', body: { favorite } }))
    }
    return apiRequest<LiveBoardCard>(`/api/v1/me/aac-users/${userId}/board/cards/${cardId}/favorite`, { method: 'PATCH', body: { favorite } })
  },

  deleteCard(userId: number, cardId: LiveId) {
    return apiConfig.useMockApi
      ? apiRequest<void>(`/api/v1/sentences/${cardId}`, { method: 'DELETE' })
      : apiRequest<void>(`/api/v1/me/aac-users/${userId}/board/cards/${cardId}`, { method: 'DELETE' })
  },

  communicationProfile(userId: number): Promise<CommunicationProfile> {
    return apiRequest<CommunicationProfile>(`/api/v1/me/aac-users/${userId}/communication-profile`)
  },

  updateCommunicationProfile(userId: number, input: Partial<Omit<CommunicationProfile, 'aacUserId'>>) {
    return apiRequest<CommunicationProfile>(`/api/v1/me/aac-users/${userId}/communication-profile`, {
      method: 'PATCH',
      body: input,
    })
  },

  sentenceLevel(userId: number, level: 1 | 2 | 3 | 4) {
    return apiRequest<unknown>(`/api/v1/me/aac-users/${userId}/sentence-level`, { method: 'PATCH', body: { level } })
  },

  status(userId: number, status: LiveStatus) {
    if (apiConfig.useMockApi) return Promise.resolve({ status })
    return apiRequest<unknown>(`/api/v1/me/aac-users/${userId}/status`, { method: 'PATCH', body: { status } })
  },

  async uploadImage(userId: number, file: File): Promise<{ url: string }> {
    if (apiConfig.useMockApi) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('이미지를 읽지 못했습니다.'))
        reader.onload = () => resolve({ url: String(reader.result ?? '') })
        reader.readAsDataURL(file)
      })
    }
    const form = new FormData()
    form.append('file', file)
    const uploaded = await apiRawRequest<{ url: string }>(`/api/v1/me/aac-users/${userId}/media/images`, { method: 'POST', body: form })
    return { url: resolveMediaUrl(uploaded.url) ?? uploaded.url }
  },

  routines(userId: number): Promise<LiveRoutine[]> {
    if (apiConfig.useMockApi) {
      const current = readLocal<LiveRoutine[]>(routineKey(userId), [])
      return Promise.resolve(current)
    }
    return apiRequest<LiveRoutine[]>(`/api/v1/me/aac-users/${userId}/routines`)
  },

  createRoutine(userId: number, input: Omit<LiveRoutine, 'id'>) {
    if (apiConfig.useMockApi) {
      const next: LiveRoutine = { ...input, id: crypto.randomUUID() }
      const list = readLocal<LiveRoutine[]>(routineKey(userId), [])
      writeLocal(routineKey(userId), [...list, next])
      return Promise.resolve(next)
    }
    return apiRequest<LiveRoutine>(`/api/v1/me/aac-users/${userId}/routines`, { method: 'POST', body: input })
  },

  updateRoutine(userId: number, routineId: LiveId, input: Omit<LiveRoutine, 'id'>) {
    if (apiConfig.useMockApi) {
      const list = readLocal<LiveRoutine[]>(routineKey(userId), [])
      const next = list.map((item) => String(item.id) === String(routineId) ? { ...input, id: routineId } : item)
      writeLocal(routineKey(userId), next)
      return Promise.resolve(next.find((item) => String(item.id) === String(routineId))!)
    }
    return apiRequest<LiveRoutine>(`/api/v1/me/aac-users/${userId}/routines/${routineId}`, { method: 'PUT', body: input })
  },

  deleteRoutine(userId: number, routineId: LiveId) {
    if (apiConfig.useMockApi) {
      const list = readLocal<LiveRoutine[]>(routineKey(userId), []).filter((item) => String(item.id) !== String(routineId))
      writeLocal(routineKey(userId), list)
      return Promise.resolve()
    }
    return apiRequest<void>(`/api/v1/me/aac-users/${userId}/routines/${routineId}`, { method: 'DELETE' })
  },

  places(userId: number): Promise<LivePlace[]> {
    if (apiConfig.useMockApi) return Promise.resolve(readLocal<LivePlace[]>(placeKey(userId), []))
    return apiRequest<LivePlace[]>(`/api/v1/me/aac-users/${userId}/places`)
  },

  createPlace(userId: number, input: Omit<LivePlace, 'id'>) {
    if (apiConfig.useMockApi) {
      const next: LivePlace = { ...input, id: crypto.randomUUID() }
      const list = readLocal<LivePlace[]>(placeKey(userId), [])
      writeLocal(placeKey(userId), [...list, next])
      return Promise.resolve(next)
    }
    return apiRequest<LivePlace>(`/api/v1/me/aac-users/${userId}/places`, { method: 'POST', body: input })
  },

  deletePlace(userId: number, placeId: LiveId) {
    if (apiConfig.useMockApi) {
      const list = readLocal<LivePlace[]>(placeKey(userId), []).filter((item) => String(item.id) !== String(placeId))
      writeLocal(placeKey(userId), list)
      return Promise.resolve()
    }
    return apiRequest<void>(`/api/v1/me/aac-users/${userId}/places/${placeId}`, { method: 'DELETE' })
  },

  async latestLocation(userId: number): Promise<LiveLocation | null> {
    // A demo account has no paired device: never fabricate a live GPS position.
    if (apiConfig.useMockApi) return null
    try {
      return await apiRequest<LiveLocation>(`/api/v1/me/aac-users/${userId}/locations/latest`)
    } catch (error) {
      // The backend returns 404 when no location sample has been received yet.
      if (error instanceof ApiError && error.status === 404 && error.message.includes('위치 정보가 없습니다')) return null
      throw error
    }
  },

  report(userId: number, from: string, to: string): Promise<LiveReport> {
    if (apiConfig.useMockApi) {
      // Demo data has no real event history; never invent usage counts or insights.
      return Promise.resolve({
        aacUserId: userId,
        from,
        to,
        totalCardActions: 0,
        emergencyCount: 0,
        topCards: [],
        categoryShares: [],
        sensors: [],
        insights: [],
      })
    }
    return apiRequest<LiveReport>(`/api/v1/me/aac-users/${userId}/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
  },

  async downloadReportPdf(userId: number, from: string, to: string) {
    if (apiConfig.useMockApi) {
      window.print()
      return
    }
    const blob = await apiRawRequest<Blob>(`/api/v1/me/aac-users/${userId}/report/pdf?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {
      method: 'GET',
      headers: { Accept: 'application/pdf' },
    })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'malmoa-report.pdf'
    anchor.click()
    URL.revokeObjectURL(url)
  },
}
