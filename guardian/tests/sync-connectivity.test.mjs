import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import ts from 'typescript'
import { Hono } from 'hono'
import { koreaDate } from '../src/lib/routinePlanner.ts'

const require = createRequire(import.meta.url)
require.extensions['.ts'] = (module, filename) => {
  module._compile(
    ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    filename,
  )
}

const { registerUsers } = require('../worker/users.ts')
const { registerBoard } = require('../worker/board.ts')
const { registerExtras } = require('../worker/extras.ts')
const { registerGuardianRoutines } = require('../worker/guardian-routines.ts')
const { registerGuardianManagement } = require('../worker/guardian-management.ts')
const { registerDevice } = require('../worker/device.ts')
const { HttpError, error } = require('../worker/common.ts')
const hash = token => createHash('sha256').update(token).digest('hex')

class D1 {
  constructor(db) { this.db = db }
  prepare(sql) {
    const db = this.db
    function bound(args = []) {
      const isSelect = /^\s*(SELECT|PRAGMA|WITH)\b/i.test(sql)
      return {
        bind(...values) { return bound(values) },
        async first() { return db.prepare(sql).get(...args) ?? null },
        async all() { return { results: db.prepare(sql).all(...args), success: true } },
        async run() {
          if (isSelect) return { results: db.prepare(sql).all(...args), success: true, meta: { changes: 0 } }
          const r = db.prepare(sql).run(...args)
          return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }
        },
      }
    }
    return bound()
  }
  async batch(stmts) {
    this.db.exec('BEGIN')
    try {
      const results = []
      for (const s of stmts) results.push(await s.run())
      this.db.exec('COMMIT')
      return results
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }
}

function setup() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys=ON;')
  const dir = new URL('../migrations/', import.meta.url)
  for (const name of readdirSync(dir).filter(s => s.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(name, dir), 'utf8'))
  }
  db.exec(`
    INSERT INTO accounts(id,email,name) VALUES(1,'a@example.test','보호자A'),(2,'b@example.test','보호자B');
    INSERT INTO aac_users(id,owner_account_id,name,board_version) VALUES(1,1,'민수',1),(2,2,'지우',1);
    INSERT INTO board_categories(id,user_id,name,color,display_order) VALUES(1,1,'기본','#149E69',0),(2,2,'기본','#149E69',0);
    INSERT INTO board_cards(id,user_id,category_id,text,display_order) VALUES(101,1,1,'물 주세요',0),(102,1,1,'화장실 가고 싶어요',1),(201,2,2,'다른 사용자 카드',0);
    INSERT INTO routines(id,user_id,title,message,time_of_day,days_of_week,timezone,enabled) VALUES
      (1,1,'아침 식사','물 주세요','08:30:00','["MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY","SATURDAY","SUNDAY"]','Asia/Seoul',1);
    INSERT INTO guardian_routine_records(user_id,routine_id,activity_date,title,time_of_day,status,note)
      VALUES(1,1,'${koreaDate()}','아침 식사','08:30:00','TRIED','절대 기기로 보내면 안 되는 보호자 메모');
  `)
  db.prepare('INSERT INTO sessions(token_hash,account_id,csrf_token,expires_at) VALUES(?,?,?,?)')
    .run(hash('owner'), 1, 'csrf-owner', Date.now() + 3600000)
  db.prepare('INSERT INTO sessions(token_hash,account_id,csrf_token,expires_at) VALUES(?,?,?,?)')
    .run(hash('other'), 2, 'csrf-other', Date.now() + 3600000)
  db.prepare('INSERT INTO devices(id,user_id,device_id,device_name,device_type,status,access_token_hash,access_token_expires_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(1, 1, 'tablet-1', '민수 태블릿', 'TABLET', 'CONNECTED', hash('dev1'), Date.now() + 3600000)

  const app = new Hono()
  registerUsers(app)
  registerBoard(app)
  registerExtras(app)
  registerGuardianRoutines(app)
  registerGuardianManagement(app)
  registerDevice(app)
  app.onError((e, c) => e instanceof HttpError ? error(c, e.status, e.message, e.code) : c.json({ message: e.message }, 500))
  const env = { DB: new D1(db) }
  const call = (path, { method = 'GET', body, session = 'owner', csrf = true, device, headers: extra = {} } = {}) => {
    const headers = { ...extra }
    if (session) {
      headers.Cookie = '__Host-malmoa_session=' + session
      if (csrf) headers['X-CSRF-TOKEN'] = 'csrf-' + session
    }
    if (device) headers.Authorization = 'Bearer ' + device
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    return app.request('https://malmoa.test' + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }, env)
  }
  return { db, call }
}

test('도메인별 리비전 자동 증가: 카드·음성·격자·소통프로필·루틴·연결카드', async () => {
  const { db, call } = setup()
  const rev = () => db.prepare('SELECT sync_version, board_version, settings_version, routines_version FROM device_sync_revisions WHERE user_id=1').get()
  const r0 = rev()
  assert.ok(r0.sync_version >= 1)

  // 보드 카드 추가 -> board_version & sync_version 증가
  const cRes = await call('/api/v1/me/aac-users/1/board/cards', {
    method: 'POST',
    body: { categoryId: 1, text: '잠깐 쉬고 싶어요', displayOrder: 2 },
  })
  assert.equal(cRes.status, 201)
  const r1 = rev()
  assert.ok(r1.board_version > r0.board_version)
  assert.ok(r1.sync_version > r0.sync_version)

  // 음성 설정 변경 -> settings_version & sync_version 증가
  const vRes = await call('/api/v1/me/aac-users/1/voice-settings', {
    method: 'PATCH',
    body: { voiceType: 'ADULT_FEMALE', speechRate: 1.1 },
  })
  assert.equal(vRes.status, 200)
  const r2 = rev()
  assert.ok(r2.settings_version > r1.settings_version)
  assert.ok(r2.sync_version > r1.sync_version)

  // 격자 변경 -> board_version & settings_version & sync_version 증가
  const gRes = await call('/api/v1/me/aac-users/1/onboarding/grid', {
    method: 'PATCH',
    body: { gridSize: 'GRID_4X4' },
  })
  assert.equal(gRes.status, 200)
  const r3 = rev()
  assert.ok(r3.board_version > r2.board_version)
  assert.ok(r3.settings_version > r2.settings_version)
  assert.ok(r3.sync_version > r2.sync_version)

  // 소통 프로필 변경 -> settings_version & sync_version 증가
  const pRes = await call('/api/v1/me/aac-users/1/communication-profile', {
    method: 'PATCH',
    body: { sentenceLevel: 3 },
  })
  assert.equal(pRes.status, 200)
  const r4 = rev()
  assert.ok(r4.settings_version > r3.settings_version)

  // 루틴 카드 연결 변경 -> routines_version & sync_version 증가
  const lRes = await call('/api/v1/me/aac-users/1/care-planning/routines/1/cards', {
    method: 'PUT',
    body: { cardIds: [101, 102] },
  })
  assert.equal(lRes.status, 200)
  const r5 = rev()
  assert.ok(r5.routines_version > r4.routines_version)
  assert.ok(r5.sync_version > r4.sync_version)

  // 사용자 CASCADE 삭제 시 트리거 FK 에러 없음
  db.exec('DELETE FROM aac_users WHERE id=1')
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM device_sync_revisions WHERE user_id=1').get().n, 0)
  db.close()
})

test('기기 sync 조회(ETag/304/summary) + 보호자 메모 비노출 + ACK 상태 전이/역행 방지/재페어링 리셋', async () => {
  const { db, call } = setup()
  const mgmt = '/api/v1/me/aac-users/1/care-management/devices'

  // 타 보호자 접근 차단
  assert.equal((await call(mgmt, { session: 'other' })).status, 404)

  // 초기 상태: PENDING
  let view = (await (await call(mgmt)).json()).data
  assert.equal(view.devices[0].syncStatus, 'PENDING')
  assert.deepEqual(view.devices[0].pendingDomains, ['board', 'settings', 'routines'])

  // 기기 sync full 조회 -> SERVED_UNCONFIRMED (ACK 전)
  const syncRes = await call('/api/v1/device/sync', { session: null, device: 'dev1' })
  assert.equal(syncRes.status, 200)
  assert.equal(syncRes.headers.get('Cache-Control'), 'private, no-store')
  const etag = syncRes.headers.get('ETag')
  assert.ok(etag)
  const syncText = await syncRes.text()
  assert.equal(syncText.includes('보호자 메모'), false)
  const syncData = JSON.parse(syncText).data
  assert.equal(syncData.board.cards.length, 2)
  assert.equal(syncData.routinesToday.routines.length, 1)
  assert.equal(syncData.settings.gridSize, 'GRID_3X3')

  // 동일 ETag -> 304 Not Modified
  const notMod = await call('/api/v1/device/sync', {
    session: null,
    device: 'dev1',
    headers: { 'If-None-Match': etag },
  })
  assert.equal(notMod.status, 304)

  // summary 조회
  const sumData = (await (await call('/api/v1/device/sync?include=summary&sinceVersion=' + syncData.syncVersion, {
    session: null,
    device: 'dev1',
  })).json()).data
  assert.deepEqual(sumData.changedDomains, [])
  assert.equal(sumData.board, undefined)

  view = (await (await call(mgmt)).json()).data
  assert.equal(view.devices[0].syncStatus, 'SERVED_UNCONFIRMED')

  // 미래 버전 ACK 스푸핑 차단
  const badAck = await call('/api/v1/device/sync/ack', {
    method: 'POST',
    session: null,
    device: 'dev1',
    body: { syncVersion: syncData.syncVersion + 5, status: 'APPLIED' },
  })
  assert.equal(badAck.status, 400)

  // 정상 ACK -> UP_TO_DATE
  const ackRes = await call('/api/v1/device/sync/ack', {
    method: 'POST',
    session: null,
    device: 'dev1',
    body: {
      syncVersion: syncData.syncVersion,
      boardVersion: syncData.revisions.boardVersion,
      settingsVersion: syncData.revisions.settingsVersion,
      routinesVersion: syncData.revisions.routinesVersion,
      status: 'APPLIED',
      offlineQueueCount: 0,
      appVersion: '1.2.0',
    },
  })
  assert.equal(ackRes.status, 200)
  assert.equal((await ackRes.json()).data.upToDate, true)

  view = (await (await call(mgmt)).json()).data
  assert.equal(view.devices[0].syncStatus, 'UP_TO_DATE')
  assert.equal(view.devices[0].online, true)
  assert.equal(view.devices[0].appVersion, '1.2.0')
  assert.deepEqual(view.devices[0].pendingDomains, [])

  // 낮은 버전 ACK 역행 방지
  const oldAck = await call('/api/v1/device/sync/ack', {
    method: 'POST',
    session: null,
    device: 'dev1',
    body: { syncVersion: Math.max(0, syncData.syncVersion - 1), status: 'APPLIED' },
  })
  assert.equal(oldAck.status, 200)
  assert.equal((await oldAck.json()).data.appliedSyncVersion, syncData.syncVersion)

  // FAILED 보고 시 마지막 정상 applied 버전은 유지하고 상태만 FAILED
  const failAck = await call('/api/v1/device/sync/ack', {
    method: 'POST',
    session: null,
    device: 'dev1',
    body: {
      syncVersion: syncData.syncVersion,
      status: 'FAILED',
      errorCode: 'STORAGE_FULL',
      errorMessage: '기기 저장 공간이 부족해요.',
      offlineQueueCount: 3,
    },
  })
  assert.equal(failAck.status, 200)
  view = (await (await call(mgmt)).json()).data
  assert.equal(view.devices[0].syncStatus, 'FAILED')
  assert.equal(view.devices[0].offlineQueueCount, 3)
  assert.equal(view.devices[0].appliedSyncVersion, syncData.syncVersion)
  assert.equal(view.devices[0].lastErrorCode, 'STORAGE_FULL')

  // 기기 재페어링 시 이전 토큰의 sync state 초기화
  db.prepare('UPDATE devices SET access_token_hash=? WHERE id=1').run(hash('dev1-new'))
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM device_sync_states WHERE device_row_id=1').get().n, 0)
  db.close()
})

test('오프라인 사용 기록 배치(usage-batch) 멱등성·시각 보존·타 사용자 격리 + SSE events', async () => {
  const { db, call } = setup()
  const pastIso = new Date(Date.now() - 2 * 60 * 60_000).toISOString()

  // 빈 배열 / 201건 초과 차단
  assert.equal((await call('/api/v1/device/usage-batch', { method: 'POST', session: null, device: 'dev1', body: { events: [] } })).status, 400)
  const tooMany = Array.from({ length: 201 }, (_, i) => ({ clientEventId: 'e-' + i, cardId: 101, action: 'SELECT' }))
  assert.equal((await call('/api/v1/device/usage-batch', { method: 'POST', session: null, device: 'dev1', body: { events: tooMany } })).status, 400)

  const batchBody = {
    events: [
      { clientEventId: 'evt-1', cardId: 101, action: 'SPEAK', spokenText: '물 주세요', occurredAt: pastIso },
      { clientEventId: 'evt-1', cardId: 101, action: 'SPEAK', spokenText: '물 주세요', occurredAt: pastIso }, // 배치 내 중복
      { clientEventId: 'evt-foreign', cardId: 201, action: 'SELECT' }, // 타 사용자 카드
      { clientEventId: 'evt-future', cardId: 102, action: 'SELECT', occurredAt: new Date(Date.now() + 24 * 3600_000).toISOString() },
      { clientEventId: 'evt-2', cardId: 102, action: 'SELECT' },
    ],
  }
  const r1 = (await (await call('/api/v1/device/usage-batch', { method: 'POST', session: null, device: 'dev1', body: batchBody })).json()).data
  assert.equal(r1.accepted, 2)
  assert.equal(r1.duplicates, 1)
  assert.equal(r1.rejected.length, 2)
  assert.equal(r1.rejected.find(x => x.clientEventId === 'evt-foreign').reason, 'CARD_NOT_FOUND')
  assert.equal(r1.rejected.find(x => x.clientEventId === 'evt-future').reason, 'INVALID_TIMESTAMP')

  // 동일 배치 재전송 -> 멱등성으로 신규 0건, 중복 3건
  const r2 = (await (await call('/api/v1/device/usage-batch', { method: 'POST', session: null, device: 'dev1', body: batchBody })).json()).data
  assert.equal(r2.accepted, 0)
  assert.equal(r2.duplicates, 3)

  // DB에 정확히 2건만 적재되고 과거 시각이 보존되는지 확인
  const logs = db.prepare('SELECT card_id, action, occurred_at FROM usage_logs WHERE user_id=1 ORDER BY id').all()
  assert.equal(logs.length, 2)
  assert.equal(logs[0].occurred_at, pastIso.slice(0, 19).replace('T', ' '))

  // SSE once 모드 검증 & 해제된 토큰 차단
  const sseRes = await call('/api/v1/device/events?once=1', { session: null, device: 'dev1' })
  assert.equal(sseRes.status, 200)
  assert.match(sseRes.headers.get('Content-Type'), /text\/event-stream/)
  const sseText = await sseRes.text()
  assert.match(sseText, /retry: 5000/)
  assert.match(sseText, /event: sync/)
  assert.match(sseText, /"syncVersion":/)

  db.prepare("UPDATE devices SET status='REVOKED' WHERE id=1").run()
  assert.equal((await call('/api/v1/device/events?once=1', { session: null, device: 'dev1' })).status, 401)
  db.close()
})

test('보호자 SSE 스트림(/events) 및 최신 위치(/locations/latest) 미수신 시 무오류 null 응답·권한 격리', async () => {
  const { db, call } = setup()

  // 미인증 차단 및 타 보호자 격리
  assert.equal((await call('/api/v1/me/aac-users/1/events?once=1', { session: null })).status, 401)
  assert.equal((await call('/api/v1/me/aac-users/1/events?once=1', { session: 'other' })).status, 404)

  // 본인 세션 SSE once 스트림 정상 수신
  const sse = await call('/api/v1/me/aac-users/1/events?once=1')
  assert.equal(sse.status, 200)
  assert.match(sse.headers.get('Content-Type'), /text\/event-stream/)
  const text = await sse.text()
  assert.match(text, /event: CONNECTED/)
  assert.match(text, /"aacUserId":1/)

  // GPS 수신 전 /locations/latest 호출 시 404 대신 200 data: null 반환
  const emptyLoc = await call('/api/v1/me/aac-users/1/locations/latest')
  assert.equal(emptyLoc.status, 200)
  assert.equal((await emptyLoc.json()).data, null)
  assert.equal((await call('/api/v1/me/aac-users/1/locations/latest', { session: 'other' })).status, 404)

  // 기기 위치 전송 후 최신 좌표 정상 반환
  const sent = await call('/api/v1/device/locations', {
    method: 'POST',
    session: null,
    device: 'dev1',
    body: { latitude: 37.6026, longitude: 126.9552, accuracyMeters: 15 },
  })
  assert.equal(sent.status, 200)
  const latest = await (await call('/api/v1/me/aac-users/1/locations/latest')).json()
  assert.equal(latest.data.latitude, 37.6026)
  assert.equal(latest.data.longitude, 126.9552)
  assert.equal(latest.data.accuracyMeters, 15)
  db.close()
})
