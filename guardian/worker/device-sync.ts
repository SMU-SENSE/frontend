import type { D1Database } from '@cloudflare/workers-types'
import type { Hono } from 'hono'
import { HttpError, jsonBody, ok, sha256, type AppContext, type Env } from './common'
import { deviceRoutineDay } from './guardian-routines'

export type AuthorizedDevice = {
  id: number
  device_id: string
  user_id: number
  device_name: string | null
  access_token_hash: string
}

export type SyncRevision = {
  syncVersion: number
  boardVersion: number
  settingsVersion: number
  routinesVersion: number
  updatedAt: string
}

export type SyncDomain = 'board' | 'settings' | 'routines'
export type DeviceSyncStatus = 'UP_TO_DATE' | 'SERVED_UNCONFIRMED' | 'PENDING' | 'FAILED' | 'REVOKED'

const ALLOWED_USAGE_ACTIONS = new Set(['SELECT', 'SPEAK', 'FAVORITE', 'EMERGENCY'])
const MAX_BATCH_EVENTS = 200
const MAX_PAST_MS = 90 * 24 * 60 * 60_000
const MAX_FUTURE_MS = 5 * 60_000
const ONLINE_WINDOW_MS = 5 * 60_000
const SSE_POLL_MS = 2_000
const SSE_MAX_MS = 20_000

export async function authorizedDevice(c: AppContext): Promise<AuthorizedDevice> {
  const token = c.req.header('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) throw new HttpError(401, '기기 인증이 필요합니다.', 'UNAUTHORIZED')
  const result = await c.env.DB.prepare(
    `SELECT id,device_id,user_id,device_name,access_token_hash FROM devices
     WHERE access_token_hash=? AND access_token_expires_at>? AND status='CONNECTED'`,
  ).bind(await sha256(token), Date.now()).first<AuthorizedDevice>()
  if (!result) throw new HttpError(401, '기기 연결이 만료되었거나 해제됐어요.', 'UNAUTHORIZED')
  return result
}

export function formatSqliteUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

function parseUtcTimestamp(value: string | null | undefined): number | null {
  if (!value) return null
  const normalized = /Z$|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function toIsoOrNull(value: string | null | undefined): string | null {
  const ms = parseUtcTimestamp(value)
  return ms === null ? null : new Date(ms).toISOString()
}

function parseOptionalVersion(value: unknown, label: string, max: number): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new HttpError(400, `${label} 값을 확인해 주세요.`, 'VALIDATION_FAILED')
  }
  return value
}

export async function getUserSyncRevision(db: D1Database, userId: number): Promise<SyncRevision> {
  let row = await db.prepare(
    `SELECT sync_version AS syncVersion, board_version AS boardVersion,
            settings_version AS settingsVersion, routines_version AS routinesVersion,
            updated_at AS updatedAt
     FROM device_sync_revisions WHERE user_id=?`,
  ).bind(userId).first<SyncRevision>()
  if (!row) {
    const user = await db.prepare('SELECT board_version AS boardVersion FROM aac_users WHERE id=?')
      .bind(userId).first<{ boardVersion: number }>()
    if (!user) throw new HttpError(404, '사용자를 찾을 수 없어요.', 'NOT_FOUND')
    const baseVersion = Math.max(1, Number(user.boardVersion) || 1)
    await db.prepare(
      `INSERT OR IGNORE INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version)
       VALUES(?, ?, ?, 1, 1)`,
    ).bind(userId, baseVersion, baseVersion).run()
    row = await db.prepare(
      `SELECT sync_version AS syncVersion, board_version AS boardVersion,
              settings_version AS settingsVersion, routines_version AS routinesVersion,
              updated_at AS updatedAt
       FROM device_sync_revisions WHERE user_id=?`,
    ).bind(userId).first<SyncRevision>()
  }
  if (!row) throw new HttpError(404, '사용자를 찾을 수 없어요.', 'NOT_FOUND')
  return {
    syncVersion: Number(row.syncVersion),
    boardVersion: Number(row.boardVersion),
    settingsVersion: Number(row.settingsVersion),
    routinesVersion: Number(row.routinesVersion),
    updatedAt: row.updatedAt,
  }
}

export async function recordDeviceServed(
  db: D1Database,
  device: AuthorizedDevice,
  syncVersion: number,
  boardVersion: number,
) {
  await db.batch([
    db.prepare(
      `INSERT INTO guardian_device_board_reads(device_row_id,user_id,version,read_at)
       SELECT id,user_id,?,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM devices
       WHERE id=? AND user_id=? AND access_token_hash=? AND status='CONNECTED'
       ON CONFLICT(device_row_id) DO UPDATE SET version=excluded.version,read_at=excluded.read_at
       WHERE excluded.version>=guardian_device_board_reads.version`,
    ).bind(boardVersion, device.id, device.user_id, device.access_token_hash),
    db.prepare(
      `INSERT INTO device_sync_states(device_row_id,user_id,served_sync_version,served_at,sync_status,updated_at)
       SELECT id,user_id,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),'PENDING',strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM devices
       WHERE id=? AND user_id=? AND access_token_hash=? AND status='CONNECTED'
       ON CONFLICT(device_row_id) DO UPDATE SET
         served_sync_version=MAX(COALESCE(device_sync_states.served_sync_version,0), excluded.served_sync_version),
         served_at=excluded.served_at,
         updated_at=excluded.updated_at`,
    ).bind(syncVersion, device.id, device.user_id, device.access_token_hash),
    db.prepare("UPDATE devices SET last_seen_at=datetime('now') WHERE id=? AND access_token_hash=? AND status='CONNECTED'")
      .bind(device.id, device.access_token_hash),
  ])
}

export function buildBoardResponse(
  u: Record<string, unknown>,
  categories: Record<string, unknown>[],
  cards: Record<string, unknown>[],
) {
  return {
    aacUserId: u.id,
    version: u.board_version,
    gridSize: u.grid_size,
    status: u.status,
    categories: categories.map(x => ({
      id: x.id,
      name: x.name,
      color: x.color,
      icon: x.icon ?? null,
      displayOrder: x.display_order,
    })),
    cards: cards.map(x => ({
      id: x.id,
      categoryId: x.category_id,
      text: x.text,
      imageUrl: x.image_url,
      ttsText: x.tts_text,
      emergency: !!x.emergency,
      favorite: !!x.favorite,
      displayOrder: x.display_order,
    })),
  }
}

function buildSettingsResponse(u: Record<string, unknown>) {
  return {
    gridSize: u.grid_size,
    voiceType: u.voice_type,
    speechRate: u.speech_rate,
    status: u.status,
    communicationProfile: {
      sentenceLevel: u.sentence_level,
      maxRecommendedSentenceWords: u.max_recommended_sentence_words,
      easyWordsPreferred: !!u.easy_words_preferred,
      abstractExpressionsRestricted: !!u.abstract_expressions_restricted,
      complexGrammarRestricted: !!u.complex_grammar_restricted,
      conciseDirectPreferred: !!u.concise_direct_preferred,
    },
  }
}

function computeChangedDomains(
  rev: SyncRevision,
  sinceVersion: number | null,
  sinceBoard: number | null,
  sinceSettings: number | null,
  sinceRoutines: number | null,
): SyncDomain[] {
  if (sinceBoard !== null || sinceSettings !== null || sinceRoutines !== null) {
    const changed: SyncDomain[] = []
    if (sinceBoard === null || rev.boardVersion > sinceBoard) changed.push('board')
    if (sinceSettings === null || rev.settingsVersion > sinceSettings) changed.push('settings')
    if (sinceRoutines === null || rev.routinesVersion > sinceRoutines) changed.push('routines')
    return changed
  }
  if (sinceVersion !== null && sinceVersion >= rev.syncVersion) return []
  return ['board', 'settings', 'routines']
}

function parseQueryNonNegInt(raw: string | undefined): number | null {
  if (raw === undefined || raw === '') return null
  if (!/^\d+$/.test(raw)) throw new HttpError(400, '동기화 버전 형식을 확인해 주세요.', 'VALIDATION_FAILED')
  const num = Number(raw)
  if (!Number.isSafeInteger(num)) throw new HttpError(400, '동기화 버전 범위를 확인해 주세요.', 'VALIDATION_FAILED')
  return num
}

export async function getGuardianDevicesSyncView(db: D1Database, userId: number) {
  const [user, revision, rows] = await Promise.all([
    db.prepare('SELECT board_version AS version FROM aac_users WHERE id=?')
      .bind(userId).first<{ version: number }>(),
    getUserSyncRevision(db, userId),
    db.prepare(
      `SELECT d.id, d.device_id AS deviceId, d.device_name AS name, d.device_type AS deviceType,
              d.status, d.paired_at AS pairedAt, d.last_seen_at AS lastSeenAt,
              r.version AS servedVersion, r.read_at AS servedAt,
              s.served_sync_version AS servedSyncVersion, s.served_at AS servedSyncAt,
              s.applied_sync_version AS appliedSyncVersion,
              s.applied_board_version AS appliedBoardVersion,
              s.applied_settings_version AS appliedSettingsVersion,
              s.applied_routines_version AS appliedRoutinesVersion,
              s.applied_at AS appliedAt,
              s.sync_status AS rawSyncStatus,
              s.last_error_code AS lastErrorCode,
              s.last_error_message AS lastErrorMessage,
              s.offline_queue_count AS offlineQueueCount,
              s.app_version AS appVersion
       FROM devices d
       LEFT JOIN guardian_device_board_reads r ON r.device_row_id=d.id AND r.user_id=d.user_id
       LEFT JOIN device_sync_states s ON s.device_row_id=d.id AND s.user_id=d.user_id
       WHERE d.user_id=? ORDER BY d.id`,
    ).bind(userId).all<Record<string, unknown>>(),
  ])
  const nowMs = Date.now()
  const devices = rows.results.map(d => {
    const status = String(d.status ?? '')
    const servedSyncVersion = d.servedSyncVersion == null ? null : Number(d.servedSyncVersion)
    const appliedSyncVersion = d.appliedSyncVersion == null ? null : Number(d.appliedSyncVersion)
    const appliedBoardVersion = d.appliedBoardVersion == null ? null : Number(d.appliedBoardVersion)
    const appliedSettingsVersion = d.appliedSettingsVersion == null ? null : Number(d.appliedSettingsVersion)
    const appliedRoutinesVersion = d.appliedRoutinesVersion == null ? null : Number(d.appliedRoutinesVersion)
    const rawSyncStatus = String(d.rawSyncStatus ?? 'UNKNOWN')

    let syncStatus: DeviceSyncStatus
    if (status !== 'CONNECTED') syncStatus = 'REVOKED'
    else if (rawSyncStatus === 'FAILED') syncStatus = 'FAILED'
    else if (appliedSyncVersion !== null && appliedSyncVersion >= revision.syncVersion) syncStatus = 'UP_TO_DATE'
    else if (servedSyncVersion !== null && servedSyncVersion >= revision.syncVersion) syncStatus = 'SERVED_UNCONFIRMED'
    else syncStatus = 'PENDING'

    const pendingDomains: SyncDomain[] = []
    if (status === 'CONNECTED' && syncStatus !== 'UP_TO_DATE') {
      if (appliedBoardVersion === null || appliedBoardVersion < revision.boardVersion) pendingDomains.push('board')
      if (appliedSettingsVersion === null || appliedSettingsVersion < revision.settingsVersion) pendingDomains.push('settings')
      if (appliedRoutinesVersion === null || appliedRoutinesVersion < revision.routinesVersion) pendingDomains.push('routines')
    }

    const lastSeenMs = parseUtcTimestamp(d.lastSeenAt as string | null)
    const online = status === 'CONNECTED' && lastSeenMs !== null && nowMs - lastSeenMs <= ONLINE_WINDOW_MS

    return {
      id: d.id,
      deviceId: d.deviceId,
      name: d.name,
      deviceType: d.deviceType,
      status,
      pairedAt: toIsoOrNull(d.pairedAt as string | null),
      lastSeenAt: d.lastSeenAt,
      servedVersion: d.servedVersion,
      servedAt: d.servedAt,
      servedSyncVersion,
      servedSyncAt: d.servedSyncAt ?? null,
      appliedSyncVersion,
      appliedBoardVersion,
      appliedSettingsVersion,
      appliedRoutinesVersion,
      appliedAt: d.appliedAt ?? null,
      syncStatus,
      pendingDomains,
      offlineQueueCount: Number(d.offlineQueueCount ?? 0),
      lastErrorCode: d.lastErrorCode ?? null,
      lastErrorMessage: d.lastErrorMessage ?? null,
      appVersion: d.appVersion ?? null,
      online,
    }
  })

  return {
    version: user?.version ?? null,
    syncVersion: revision.syncVersion,
    revisions: revision,
    serverTime: new Date(nowMs).toISOString(),
    devices,
  }
}

export function registerDeviceSync(app: Hono<{ Bindings: Env }>) {
  app.get('/api/v1/device/sync', async c => {
    const device = await authorizedDevice(c)
    const sinceVersion = parseQueryNonNegInt(c.req.query('sinceVersion'))
    const sinceBoard = parseQueryNonNegInt(c.req.query('sinceBoardVersion'))
    const sinceSettings = parseQueryNonNegInt(c.req.query('sinceSettingsVersion'))
    const sinceRoutines = parseQueryNonNegInt(c.req.query('sinceRoutinesVersion'))
    const include = c.req.query('include') ?? 'full'
    if (include !== 'full' && include !== 'summary') {
      throw new HttpError(400, 'include 파라미터는 full 또는 summary여야 해요.', 'VALIDATION_FAILED')
    }

    const revision = await getUserSyncRevision(c.env.DB, device.user_id)
    const etag = `"sync-v${revision.syncVersion}"`
    c.header('ETag', etag)
    c.header('Cache-Control', 'private, no-store')

    const ifNoneMatch = c.req.header('If-None-Match')
    if (ifNoneMatch && ifNoneMatch.split(',').map(v => v.trim()).includes(etag)) {
      await c.env.DB.prepare("UPDATE devices SET last_seen_at=datetime('now') WHERE id=? AND access_token_hash=? AND status='CONNECTED'")
        .bind(device.id, device.access_token_hash).run()
      return c.body(null, 304)
    }

    const changedDomains = computeChangedDomains(revision, sinceVersion, sinceBoard, sinceSettings, sinceRoutines)
    const basePayload = {
      aacUserId: device.user_id,
      syncVersion: revision.syncVersion,
      revisions: revision,
      changedDomains,
      serverTime: new Date().toISOString(),
      recommendedPollIntervalMs: 15_000,
    }

    if (include === 'summary') {
      await c.env.DB.prepare("UPDATE devices SET last_seen_at=datetime('now') WHERE id=? AND access_token_hash=? AND status='CONNECTED'")
        .bind(device.id, device.access_token_hash).run()
      return ok(c, basePayload)
    }

    const [users, cats, cards] = await c.env.DB.batch<Record<string, unknown>>([
      c.env.DB.prepare('SELECT * FROM aac_users WHERE id=?').bind(device.user_id),
      c.env.DB.prepare('SELECT * FROM board_categories WHERE user_id=? ORDER BY display_order,id').bind(device.user_id),
      c.env.DB.prepare('SELECT * FROM board_cards WHERE user_id=? ORDER BY display_order,id').bind(device.user_id),
    ])
    const user = users.results[0]
    if (!user) throw new HttpError(404, '사용자를 찾을 수 없어요.', 'NOT_FOUND')

    const routinesToday = await deviceRoutineDay(c, device.user_id)
    await recordDeviceServed(c.env.DB, device, revision.syncVersion, Number(user.board_version))

    return ok(c, {
      ...basePayload,
      settings: buildSettingsResponse(user),
      board: buildBoardResponse(user, cats.results, cards.results),
      routinesToday,
    })
  })

  app.post('/api/v1/device/sync/ack', async c => {
    const device = await authorizedDevice(c)
    const revision = await getUserSyncRevision(c.env.DB, device.user_id)
    const body = await jsonBody<{
      syncVersion?: unknown
      boardVersion?: unknown
      settingsVersion?: unknown
      routinesVersion?: unknown
      status?: unknown
      errorCode?: unknown
      errorMessage?: unknown
      offlineQueueCount?: unknown
      appVersion?: unknown
    }>(c)

    if (typeof body.syncVersion !== 'number' || !Number.isSafeInteger(body.syncVersion) ||
        body.syncVersion < 0 || body.syncVersion > revision.syncVersion) {
      throw new HttpError(400, '확인할 동기화 버전을 확인해 주세요.', 'VALIDATION_FAILED')
    }
    if (body.status !== 'APPLIED' && body.status !== 'FAILED') {
      throw new HttpError(400, '동기화 상태는 APPLIED 또는 FAILED여야 해요.', 'VALIDATION_FAILED')
    }

    const boardVersion = parseOptionalVersion(body.boardVersion, '보드 버전', revision.boardVersion)
    const settingsVersion = parseOptionalVersion(body.settingsVersion, '설정 버전', revision.settingsVersion)
    const routinesVersion = parseOptionalVersion(body.routinesVersion, '루틴 버전', revision.routinesVersion)

    const offlineQueueCount = body.offlineQueueCount === undefined || body.offlineQueueCount === null
      ? 0
      : body.offlineQueueCount
    if (typeof offlineQueueCount !== 'number' || !Number.isSafeInteger(offlineQueueCount) ||
        offlineQueueCount < 0 || offlineQueueCount > 10_000) {
      throw new HttpError(400, '오프라인 대기 건수를 확인해 주세요.', 'VALIDATION_FAILED')
    }

    const errorCode = body.errorCode == null ? null : (typeof body.errorCode === 'string' ? body.errorCode.trim().slice(0, 64) : null)
    const errorMessage = body.errorMessage == null ? null : (typeof body.errorMessage === 'string' ? body.errorMessage.trim().slice(0, 240) : null)
    const appVersion = body.appVersion == null ? null : (typeof body.appVersion === 'string' ? body.appVersion.trim().slice(0, 40) : null)
    const nowIso = new Date().toISOString()

    if (body.status === 'APPLIED') {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO device_sync_states(
             device_row_id, user_id, applied_sync_version, applied_board_version,
             applied_settings_version, applied_routines_version, applied_at,
             sync_status, last_error_code, last_error_message, offline_queue_count, app_version, updated_at
           )
           SELECT id, user_id, ?, ?, ?, ?, ?, 'APPLIED', NULL, NULL, ?, ?, ?
           FROM devices WHERE id=? AND user_id=? AND access_token_hash=? AND status='CONNECTED'
           ON CONFLICT(device_row_id) DO UPDATE SET
             applied_sync_version = CASE
               WHEN excluded.applied_sync_version >= COALESCE(device_sync_states.applied_sync_version, 0)
               THEN excluded.applied_sync_version ELSE device_sync_states.applied_sync_version END,
             applied_board_version = CASE
               WHEN excluded.applied_board_version IS NOT NULL
               THEN MAX(COALESCE(device_sync_states.applied_board_version, 0), excluded.applied_board_version)
               ELSE device_sync_states.applied_board_version END,
             applied_settings_version = CASE
               WHEN excluded.applied_settings_version IS NOT NULL
               THEN MAX(COALESCE(device_sync_states.applied_settings_version, 0), excluded.applied_settings_version)
               ELSE device_sync_states.applied_settings_version END,
             applied_routines_version = CASE
               WHEN excluded.applied_routines_version IS NOT NULL
               THEN MAX(COALESCE(device_sync_states.applied_routines_version, 0), excluded.applied_routines_version)
               ELSE device_sync_states.applied_routines_version END,
             applied_at = CASE
               WHEN excluded.applied_sync_version >= COALESCE(device_sync_states.applied_sync_version, 0)
               THEN excluded.applied_at ELSE device_sync_states.applied_at END,
             sync_status = CASE
               WHEN excluded.applied_sync_version >= COALESCE(device_sync_states.applied_sync_version, 0)
               THEN 'APPLIED' ELSE device_sync_states.sync_status END,
             last_error_code = CASE
               WHEN excluded.applied_sync_version >= COALESCE(device_sync_states.applied_sync_version, 0)
               THEN NULL ELSE device_sync_states.last_error_code END,
             last_error_message = CASE
               WHEN excluded.applied_sync_version >= COALESCE(device_sync_states.applied_sync_version, 0)
               THEN NULL ELSE device_sync_states.last_error_message END,
             offline_queue_count = excluded.offline_queue_count,
             app_version = COALESCE(excluded.app_version, device_sync_states.app_version),
             updated_at = excluded.updated_at`,
        ).bind(
          body.syncVersion,
          boardVersion ?? (body.syncVersion === revision.syncVersion ? revision.boardVersion : null),
          settingsVersion ?? (body.syncVersion === revision.syncVersion ? revision.settingsVersion : null),
          routinesVersion ?? (body.syncVersion === revision.syncVersion ? revision.routinesVersion : null),
          nowIso,
          offlineQueueCount,
          appVersion,
          nowIso,
          device.id,
          device.user_id,
          device.access_token_hash,
        ),
        c.env.DB.prepare("UPDATE devices SET last_seen_at=datetime('now') WHERE id=? AND access_token_hash=? AND status='CONNECTED'")
          .bind(device.id, device.access_token_hash),
      ])
    } else {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO device_sync_states(
             device_row_id, user_id, sync_status, last_error_code, last_error_message,
             offline_queue_count, app_version, updated_at
           )
           SELECT id, user_id, 'FAILED', ?, ?, ?, ?, ?
           FROM devices WHERE id=? AND user_id=? AND access_token_hash=? AND status='CONNECTED'
           ON CONFLICT(device_row_id) DO UPDATE SET
             sync_status = 'FAILED',
             last_error_code = excluded.last_error_code,
             last_error_message = excluded.last_error_message,
             offline_queue_count = excluded.offline_queue_count,
             app_version = COALESCE(excluded.app_version, device_sync_states.app_version),
             updated_at = excluded.updated_at`,
        ).bind(errorCode, errorMessage, offlineQueueCount, appVersion, nowIso, device.id, device.user_id, device.access_token_hash),
        c.env.DB.prepare("UPDATE devices SET last_seen_at=datetime('now') WHERE id=? AND access_token_hash=? AND status='CONNECTED'")
          .bind(device.id, device.access_token_hash),
      ])
    }

    const state = await c.env.DB.prepare(
      `SELECT applied_sync_version AS appliedSyncVersion, sync_status AS syncStatus, applied_at AS appliedAt
       FROM device_sync_states WHERE device_row_id=? AND user_id=?`,
    ).bind(device.id, device.user_id).first<{ appliedSyncVersion: number | null; syncStatus: string; appliedAt: string | null }>()

    const appliedSyncVersion = state?.appliedSyncVersion == null ? null : Number(state.appliedSyncVersion)
    c.header('Cache-Control', 'private, no-store')
    return ok(c, {
      syncVersion: body.syncVersion,
      appliedSyncVersion,
      latestSyncVersion: revision.syncVersion,
      upToDate: appliedSyncVersion !== null && appliedSyncVersion >= revision.syncVersion && state?.syncStatus === 'APPLIED',
      syncStatus: state?.syncStatus ?? body.status,
      appliedAt: state?.appliedAt ?? null,
      serverTime: nowIso,
    })
  })

  app.post('/api/v1/device/usage-batch', async c => {
    const device = await authorizedDevice(c)
    const body = await jsonBody<{ events?: unknown }>(c)
    if (!body || !Array.isArray(body.events) || body.events.length === 0 || body.events.length > MAX_BATCH_EVENTS) {
      throw new HttpError(400, `사용 기록 배치는 1~${MAX_BATCH_EVENTS}건이어야 해요.`, 'VALIDATION_FAILED')
    }

    const parsed: Array<{
      clientEventId: string
      cardId: number
      action: string
      spokenText: string | null
      occurredAt: string
    }> = []
    const rejected: Array<{ clientEventId: string; reason: string }> = []
    const nowMs = Date.now()
    const seenInPayload = new Set<string>()
    let duplicates = 0

    for (const raw of body.events) {
      if (!raw || typeof raw !== 'object') {
        throw new HttpError(400, '배치 항목 형식이 올바르지 않아요.', 'VALIDATION_FAILED')
      }
      const item = raw as {
        clientEventId?: unknown
        cardId?: unknown
        action?: unknown
        spokenText?: unknown
        occurredAt?: unknown
      }
      if (typeof item.clientEventId !== 'string' || !item.clientEventId.trim() || item.clientEventId.trim().length > 120) {
        throw new HttpError(400, '각 이벤트의 clientEventId(1~120자)가 필요해요.', 'VALIDATION_FAILED')
      }
      const clientEventId = item.clientEventId.trim()
      if (seenInPayload.has(clientEventId)) {
        duplicates++
        continue
      }
      seenInPayload.add(clientEventId)

      if (typeof item.action !== 'string' || !ALLOWED_USAGE_ACTIONS.has(item.action)) {
        rejected.push({ clientEventId, reason: 'INVALID_ACTION' })
        continue
      }
      if (typeof item.cardId !== 'number' || !Number.isSafeInteger(item.cardId) || item.cardId < 1) {
        rejected.push({ clientEventId, reason: 'INVALID_CARD_ID' })
        continue
      }
      let occurredMs = nowMs
      if (item.occurredAt !== undefined && item.occurredAt !== null && item.occurredAt !== '') {
        if (typeof item.occurredAt !== 'string') {
          rejected.push({ clientEventId, reason: 'INVALID_TIMESTAMP' })
          continue
        }
        const parsedMs = parseUtcTimestamp(item.occurredAt)
        if (parsedMs === null || parsedMs > nowMs + MAX_FUTURE_MS || parsedMs < nowMs - MAX_PAST_MS) {
          rejected.push({ clientEventId, reason: 'INVALID_TIMESTAMP' })
          continue
        }
        occurredMs = parsedMs
      }
      const spokenText = item.spokenText == null
        ? null
        : typeof item.spokenText === 'string'
          ? item.spokenText.slice(0, 500)
          : null

      parsed.push({
        clientEventId,
        cardId: item.cardId,
        action: item.action,
        spokenText,
        occurredAt: formatSqliteUtc(new Date(occurredMs)),
      })
    }

    let accepted = 0
    if (parsed.length > 0) {
      const uniqueCardIds = [...new Set(parsed.map(e => e.cardId))]
      const eventIds = parsed.map(e => e.clientEventId)
      const [ownedCards, existingEvents] = await Promise.all([
        c.env.DB.prepare(
          `SELECT id FROM board_cards WHERE user_id=? AND id IN (${uniqueCardIds.map(() => '?').join(',')})`,
        ).bind(device.user_id, ...uniqueCardIds).all<{ id: number }>(),
        c.env.DB.prepare(
          `SELECT client_event_id AS id FROM device_usage_idempotency
           WHERE device_row_id=? AND client_event_id IN (${eventIds.map(() => '?').join(',')})`,
        ).bind(device.id, ...eventIds).all<{ id: string }>(),
      ])

      const validCardSet = new Set(ownedCards.results.map(r => Number(r.id)))
      const existingSet = new Set(existingEvents.results.map(r => r.id))

      for (const item of parsed) {
        if (existingSet.has(item.clientEventId)) {
          duplicates++
          continue
        }
        if (!validCardSet.has(item.cardId)) {
          rejected.push({ clientEventId: item.clientEventId, reason: 'CARD_NOT_FOUND' })
          continue
        }
        const results = await c.env.DB.batch([
          c.env.DB.prepare(
            `INSERT OR IGNORE INTO device_usage_idempotency(device_row_id, user_id, client_event_id, occurred_at)
             VALUES(?, ?, ?, ?)`,
          ).bind(device.id, device.user_id, item.clientEventId, item.occurredAt),
          c.env.DB.prepare(
            `INSERT INTO usage_logs(user_id, card_id, action, spoken_text, occurred_at)
             SELECT ?, ?, ?, ?, ? WHERE changes() > 0`,
          ).bind(device.user_id, item.cardId, item.action, item.spokenText, item.occurredAt),
          c.env.DB.prepare(
            `UPDATE device_usage_idempotency SET usage_log_id=last_insert_rowid()
             WHERE device_row_id=? AND client_event_id=? AND usage_log_id IS NULL AND changes() > 0`,
          ).bind(device.id, item.clientEventId),
        ])
        if (results[0].meta.changes > 0) accepted++
        else duplicates++
      }
    }

    await c.env.DB.prepare("UPDATE devices SET last_seen_at=datetime('now') WHERE id=? AND access_token_hash=? AND status='CONNECTED'")
      .bind(device.id, device.access_token_hash).run()

    c.header('Cache-Control', 'private, no-store')
    return ok(c, {
      accepted,
      duplicates,
      rejected,
      serverTime: new Date(nowMs).toISOString(),
    })
  })

  app.get('/api/v1/device/events', async c => {
    const device = await authorizedDevice(c)
    const initial = await getUserSyncRevision(c.env.DB, device.user_id)
    const once = c.req.query('once') === '1'
    const encoder = new TextEncoder()

    const formatSyncEvent = (rev: SyncRevision) =>
      `event: sync\ndata: ${JSON.stringify({
        aacUserId: device.user_id,
        syncVersion: rev.syncVersion,
        revisions: rev,
        serverTime: new Date().toISOString(),
      })}\n\n`

    if (once) {
      const payload = `retry: 5000\n\n${formatSyncEvent(initial)}`
      return new Response(payload, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'private, no-store',
          'X-Accel-Buffering': 'no',
        },
      })
    }

    const signal = c.req.raw.signal
    const stream = new ReadableStream({
      async start(controller) {
        let lastVersion = initial.syncVersion
        const started = Date.now()
        try {
          controller.enqueue(encoder.encode(`retry: 5000\n\n${formatSyncEvent(initial)}`))
          while (!signal.aborted && Date.now() - started < SSE_MAX_MS) {
            await new Promise<void>(resolve => {
              const timer = setTimeout(resolve, SSE_POLL_MS)
              signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
            })
            if (signal.aborted) break
            const current = await getUserSyncRevision(c.env.DB, device.user_id)
            if (current.syncVersion > lastVersion) {
              lastVersion = current.syncVersion
              controller.enqueue(encoder.encode(formatSyncEvent(current)))
            } else {
              controller.enqueue(encoder.encode(': keepalive\n\n'))
            }
          }
        } catch {
          // 클라이언트 연결 종료 또는 일시 오류 시 조용히 스트림을 닫아 자동 재연결 유도
        } finally {
          try { controller.close() } catch { /* already closed */ }
        }
      },
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Accel-Buffering': 'no',
      },
    })
  })
}
