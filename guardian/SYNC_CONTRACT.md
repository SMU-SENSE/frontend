# 말모아(MALMOA) 기기 동기화 & 오프라인 연동 API 계약 (SYNC_CONTRACT.md)

> 적용 대상: `SMU-SENSE/frontend` (`feature/dongseok`) 독립 Cloudflare Worker/D1 검토 환경.  
> 팀 외부 Spring 백엔드(`SMU-SENSE/backend`) 및 별도 AAC 사용자 앱(`user/`)에 동일 계약을 반영하기 전 검토 문서입니다.  
> 기존 `/api/v1/device/board`, `/api/v1/device/routines/today`, `/api/v1/device/card-usage`, `/api/v1/device/heartbeat`는 100% 하위 호환으로 유지됩니다.

---

## 1. 버전 모델 (도메인별 + 통합 리비전)

보호자가 변경하는 데이터를 아래 3개 도메인으로 분리해 추적하며, 통합 단조 증가 버전 `syncVersion`으로 전체 동기화 여부를 판별합니다.

| 도메인 | 버전 필드 | 증가 트리거 |
| :--- | :--- | :--- |
| **AAC 판** | `boardVersion` | 카테고리·카드 추가/수정/삭제/즐겨찾기/백업 복구/삭제 카드 복원/격자 변경 |
| **음성·격자·프로필** | `settingsVersion` | `gridSize`, `voiceType`, `speechRate`, `sentenceLevel`, 소통 프로필, `status` 변경 |
| **루틴** | `routinesVersion` | 루틴 추가/수정/삭제/활성 전환, 루틴-카드 연결 변경 |

> **중요**: 보호자의 관찰 기록·메모(`guardian_routine_records`)는 기기 동기화 버전이나 기기 API 응답에 **절대 포함되지 않습니다.**

---

## 2. 인증 및 공통 헤더

- **AAC 사용자 기기 API (`/api/v1/device/*`)**:
  - `Authorization: Bearer <deviceAccessToken>` 필수
  - 만료·해제(`REVOKED`) 토큰은 `401 UNAUTHORIZED`
  - 응답 헤더: `Cache-Control: private, no-store`
- **보호자 조회 API (`/api/v1/me/aac-users/:userId/...`)**:
  - `__Host-malmoa_session` 세션 쿠키 + 쓰기 시 `X-CSRF-TOKEN` 필수
  - 타 사용자 접근은 존재 여부를 숨기기 위해 `404 NOT_FOUND`

---

## 3. 기기 API 상세

### 3.1 통합 동기화 조회 — `GET /api/v1/device/sync`

기기에서 AAC 판, 음성·격자·소통 프로필, 당일 루틴(한국 시간)을 한 번에 최신화합니다.

- **Query Parameters**
  - `include` (선택, 기본 `full`): `full` | `summary`
  - `sinceVersion` (선택): 직전 적용 완료 `syncVersion`
  - `sinceBoardVersion`, `sinceSettingsVersion`, `sinceRoutinesVersion` (선택): 도메인별 변경 감지
- **Conditional Request (절약형 폴링)**
  - 응답 헤더에 `ETag: "sync-v<syncVersion>"` 반환
  - 요청 헤더 `If-None-Match: "sync-v<syncVersion>"` 일치 시 `last_seen_at`만 갱신하고 **`304 Not Modified`** 반환
- **Response (`200 OK`, `include=full`)**
```json
{
  "success": true,
  "data": {
    "aacUserId": 1,
    "syncVersion": 7,
    "revisions": {
      "syncVersion": 7,
      "boardVersion": 4,
      "settingsVersion": 2,
      "routinesVersion": 3,
      "updatedAt": "2026-12-22T05:00:00.000Z"
    },
    "changedDomains": ["board", "settings", "routines"],
    "serverTime": "2026-12-22T05:00:05.000Z",
    "recommendedPollIntervalMs": 15000,
    "settings": {
      "gridSize": "GRID_3X3",
      "voiceType": "CHILD_FEMALE",
      "speechRate": 1.0,
      "status": "STABLE",
      "communicationProfile": {
        "sentenceLevel": 2,
        "maxRecommendedSentenceWords": 5,
        "easyWordsPreferred": true,
        "abstractExpressionsRestricted": true,
        "complexGrammarRestricted": true,
        "conciseDirectPreferred": true
      }
    },
    "board": { "aacUserId": 1, "version": 4, "gridSize": "GRID_3X3", "status": "STABLE", "categories": [], "cards": [] },
    "routinesToday": { "date": "2026-12-22", "timezone": "Asia/Seoul", "routines": [] }
  },
  "message": null
}
```
> `include=summary`일 때는 `settings`, `board`, `routinesToday`를 생략하고 버전 메타데이터만 반환합니다.

---

### 3.2 기기 적용 확인(ACK) — `POST /api/v1/device/sync/ack`

기기가 받은 설정·카드·루틴을 **로컬 저장소에 실제 적용 완료했을 때** 호출합니다.  
단순히 서버가 데이터를 응답한 것과 실제 기기 화면 반영을 엄격히 구분합니다.

- **Request Body**
```json
{
  "syncVersion": 7,
  "boardVersion": 4,
  "settingsVersion": 2,
  "routinesVersion": 3,
  "status": "APPLIED",
  "offlineQueueCount": 0,
  "appVersion": "1.2.0"
}
```
- **실패 보고 시 (`status: "FAILED"`)**
```json
{
  "syncVersion": 7,
  "status": "FAILED",
  "errorCode": "STORAGE_FULL",
  "errorMessage": "기기 저장 공간이 부족해요.",
  "offlineQueueCount": 3,
  "appVersion": "1.2.0"
}
```
- **보안·정합성 규칙**
  - 현재 서버 `syncVersion`보다 큰 미래 버전 ACK는 `400 VALIDATION_FAILED`로 차단.
  - `APPLIED` 버전은 단조 증가(오래된 ACK가 최신 ACK를 덮어쓰지 않음).
  - `FAILED` 보고 시 마지막 정상 `appliedSyncVersion`은 보존하고 오류 상태만 기록.
  - 기기가 재페어링되거나 소유 사용자가 변경되면 이전 토큰의 ACK 상태는 DB 트리거(`trg_device_sync_state_reset`)로 자동 초기화.

---

### 3.3 오프라인 사용 기록 일괄 전송 — `POST /api/v1/device/usage-batch`

오프라인 중 기기 로컬 DB에 쌓아 둔 카드 선택/발화 이력을 재연결 시 중복 없이 일괄 적재합니다.

- **Request Body** (`events`: 1~200건)
```json
{
  "events": [
    {
      "clientEventId": "tablet-1-20261222-0001",
      "cardId": 101,
      "action": "SPEAK",
      "spokenText": "물 주세요",
      "occurredAt": "2026-12-22T03:12:40.000Z"
    }
  ]
}
```
- **허용 `action`**: `SELECT` | `SPEAK` | `FAVORITE` | `EMERGENCY`
- **Response (`200 OK`)**
```json
{
  "success": true,
  "data": {
    "accepted": 1,
    "duplicates": 0,
    "rejected": [],
    "serverTime": "2026-12-22T05:00:10.000Z"
  },
  "message": null
}
```
- **오프라인 큐 처리 규약**
  - `(device_row_id, client_event_id)` 복합 PK로 재전송 멱등성을 보장(`duplicates` 카운트).
  - 삭제된 카드나 타 사용자 카드 ID는 전체 배치를 실패시키지 않고 `rejected: [{ clientEventId, reason: "CARD_NOT_FOUND" }]`로 분리 반환 → 앱은 `accepted`/`duplicates`/`rejected`에 포함된 항목을 큐에서 제거해 영구 정체를 방지.
  - 허용 시간 범위(과거 90일 ~ 미래 +5분) 밖의 타임스탬프는 `INVALID_TIMESTAMP`로 거절.
  - `occurredAt`은 UTC `YYYY-MM-DD HH:MM:SS` 형식으로 `usage_logs`에 보존되어 기존 30일 사용 집계와 일관성 유지.

---

### 3.4 실시간 변경 스트림(SSE) — `GET /api/v1/device/events`

- `Content-Type: text/event-stream; charset=utf-8`, `retry: 5000`
- 연결 직후 현재 버전을 `event: sync`로 전송하고, 최대 20초 동안 2초 간격으로 `syncVersion` 변화를 감시해 변경 즉시 `event: sync`를 전송합니다.
- Cloudflare Workers 실행 제한에 맞춰 20초 경과 시 `: keepalive`를 보낸 뒤 정상 종료하며, `EventSource` 자동 재연결을 사용합니다.
- `?once=1` 옵션은 연결 직후 1회 전송 후 종료(헬스/계약 테스트용).
- **권장 fallback**: SSE 연결 실패 또는 백그라운드 복귀 시 `GET /api/v1/device/sync` + `If-None-Match` (`15초` 주기) 폴링을 병행하세요.

---

## 3.5 기기 페어링 완료 감지 — `GET /api/v1/me/aac-users/:userId/device-pairings/current`

- 보호자 웹(`/connect/qr`, `/connect/code`)은 3.5초 주기로 `current` 상태를 조회합니다.
- 기기 앱이 `POST /api/v1/device-pairings/claim/code` 또는 `/claim/qr`을 성공적으로 호출하면 DB 상태가 `USED`로 바뀌며, 보호자 화면은 만료 화면이 아닌 **"사용자 기기 연결이 완료됐어요!"** 성공 화면으로 자동 전환됩니다.
- 참고: 만료 또는 취소 시에는 `404`/`410` 또는 `EXPIRED`/`REVOKED` 상태를 반환합니다.

---

## 4. 보호자 조회 API 확장

### `GET /api/v1/me/aac-users/:userId/care-planning/routines/summary?days=14` (보호자 전용)

- 세션·소유자 검증 필수, `Cache-Control: private, no-store`. **기기 API에는 절대 노출되지 않습니다.**
- `days`: `7`~`30` 정수 (기본 `14`, 범위 외 `400`).
- 한국 시간(`Asia/Seoul`) 기준 일별 실제 카드 사용 횟수(`usage_logs`)와 루틴 관찰 기록(`TRIED`/`CHANGED`/`RESTED`), 활성 루틴 수, 연결 카드 수를 집계해 반환합니다.
- 보호자 대시보드의 **최근 14일 소통·루틴 흐름 차트** 및 맞춤형 루틴의 **최근 7일 요약 카드**가 이 엔드포인트를 사용합니다.

### `GET /api/v1/me/aac-users/:userId/care-management/devices`

기존 필드(`version`, `devices[].{id,name,status,lastSeenAt,servedVersion,servedAt}`)를 보존하면서 아래 필드를 추가했습니다.

- 최상위: `syncVersion`, `revisions`, `serverTime`
- `devices[]`:
  - `deviceId`, `deviceType`, `pairedAt`, `online` (`lastSeenAt` 최근 5분 이내)
  - `servedSyncVersion`, `servedSyncAt`
  - `appliedSyncVersion`, `appliedBoardVersion`, `appliedSettingsVersion`, `appliedRoutinesVersion`, `appliedAt`
  - `syncStatus`:
    - `UP_TO_DATE`: 기기 적용 ACK가 현재 서버 `syncVersion` 이상
    - `SERVED_UNCONFIRMED`: 서버가 최신 버전을 응답했으나 기기 적용 ACK 미수신
    - `PENDING`: 아직 최신 버전을 받지 않음
    - `FAILED`: 기기가 적용 실패를 보고함
    - `REVOKED`: 기기 연결 해제됨
  - `pendingDomains`: `("board" | "settings" | "routines")[]`
  - `offlineQueueCount`, `lastErrorCode`, `lastErrorMessage`, `appVersion`

---

## 5. AAC 사용자 앱 권장 동기화 흐름

1. **초기 진입**: 로컬 캐시된 AAC 판·설정·당일 루틴을 즉시 렌더링(오프라인에서도 100% 사용 가능).
2. **연결 감지/재연결 시**:
   1. 로컬 대기 사용 기록이 있으면 `POST /api/v1/device/usage-batch`로 우선 전송(200건 단위 청크).
   2. `GET /api/v1/device/sync` (`If-None-Match` 포함) 호출.
   3. `200 OK` 수신 시 로컬 DB 트랜잭션으로 판·설정·당일 루틴 반영.
   4. 로컬 반영 성공 시 `POST /api/v1/device/sync/ack` (`status: "APPLIED"`), 실패 시 `status: "FAILED"` 보고.
3. **실시간 감지**: 포그라운드에서 `GET /api/v1/device/events` 구독 → `syncVersion` 증가 이벤트 수신 시 2-2 수행.
4. **인증 만료 대응**: 어떤 API에서든 `401` 수신 시 토큰 폐기 후 보호자 재연결 화면으로 안내(로컬에 이미 저장된 AAC 카드 사용 자체는 계속 보호).

---

## 6. 구현 환경별 지원 범위 구분

| 기능 | 독립 Cloudflare Worker (`malmoa-guardian`) | 외부 팀 백엔드 (`SMU-SENSE/backend`) | AAC 사용자 앱 (`user/`) |
| :--- | :--- | :--- | :--- |
| 통합 `GET /device/sync` · `POST /device/sync/ack` | **구현·로컬 검증 완료** | 계약 구현 필요 | 소비 구현 필요 |
| 오프라인 `POST /device/usage-batch` | **구현·로컬 검증 완료** | 계약 구현 필요 | 로컬 큐 전송 구현 필요 |
| 실시간 `GET /device/events` (SSE) | **구현·로컬 검증 완료** | 별도 확인 필요 | 구독·폴링 폴백 구현 필요 |
| 보호자 실시간 `GET /me/aac-users/:id/events` (SSE) | **구현·로컬 검증 완료** (`BOARD_UPDATED`, `SETTINGS_UPDATED`, `STATUS_UPDATED`, `CARD_USED`, `ALERT` + 프론트 단일 공유 스트림) | 기존 Spring SSE 지원 | 해당 없음 (보호자 전용) |
| 보호자 `GET /me/aac-users/:id/locations/latest` | **미수신 시 `200 data: null` 반환** (404 노이즈 제거, Spring `404`도 클라이언트에서 호환 처리) | 미수신 시 `404` | `POST /device/locations` 전송 |
| 보호자 `routines/summary` 집계 | **구현·로컬 검증 완료** | 미구현 (독립 Worker 전용) | 미노출 (보호자 전용) |
| 운영 D1 `0011` 마이그레이션 | 승인 대기 (미적용) | 해당 없음 (PostgreSQL/Neon) | 해당 없음 |
