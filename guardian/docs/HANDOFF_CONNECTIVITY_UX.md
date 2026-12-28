# 말모아(MALMOA) 서비스 연결성 · 루틴 UX · 디자인 고도화 인수인계 문서

> Notion 및 팀 공유용 정리 문서  
> 작업 저장소: `SMU-SENSE/frontend`  
> 작업 브랜치: `feature/dongseok` (기준 커밋 `1c2440f`에서 진행)  
> 비고: `main`, `feature/jian`, `feature/dongseok-cloudflare-d1` 브랜치는 수정하거나 병합하지 않았습니다. 원격 푸시·원격 D1 마이그레이션 적용·운영 배포는 팀 검토 및 별도 승인 후 진행합니다.

---

## 1. 추가된 핵심 기능

### A. 실시간 기기 동기화 · 적용 확인(ACK) · 오프라인 배치 API
1. **도메인별 버전 추적 및 통합 리비전 (`syncVersion`)**
   - `boardVersion`(AAC 판), `settingsVersion`(음성·격자·소통 프로필·상태), `routinesVersion`(루틴·연결 카드)을 DB 트리거로 자동 추적.
   - 보호자 관찰 메모(`guardian_routine_records`)는 동기화 버전 및 기기 API 응답에서 철저히 제외.
2. **통합 동기화 조회 (`GET /api/v1/device/sync`)**
   - AAC 판, 음성·격자·소통 프로필, 한국 시간 기준 당일 루틴을 단일 요청으로 조회.
   - `ETag` / `If-None-Match` (`304 Not Modified`) 조건부 조회 및 `include=summary`, 도메인별 `since*Version` 지원.
3. **기기 적용 확인(ACK) (`POST /api/v1/device/sync/ack`)**
   - 서버 전달(`SERVED_UNCONFIRMED`)과 실제 기기 반영 완료(`UP_TO_DATE`)를 정직하게 분리.
   - 미래 버전 ACK 스푸핑 차단, 단조 증가 보장(이전 ACK 역행 방지), `FAILED` 오류 코드/메시지 보고 지원, 기기 재페어링 시 이전 ACK 자동 초기화.
4. **오프라인 사용 기록 일괄 전송 (`POST /api/v1/device/usage-batch`)**
   - 1~200건 배치 전송, `(device_row_id, client_event_id)` 복합 PK 기반 재전송 멱등성(`duplicates`).
   - 원래 사용 시각(`occurredAt`)을 UTC `YYYY-MM-DD HH:MM:SS` 형식으로 보존해 기존 30일 집계와 호환.
   - 타 사용자 카드/삭제된 카드/허용 범위 밖 타임스탬프는 전체 실패 대신 `rejected` 배열로 분리해 오프라인 큐 정체 방지.
5. **실시간 변경 스트림 (`GET /api/v1/device/events`)**
   - 기존 heartbeat 스텁을 실제 SSE 스트림으로 교체(`retry: 5000`, `event: sync`, 20초 제한 내 2초 주기 변경 감지, `?once=1` 단발 조회).

### B. 보호자 웹 네트워크 복원력 & 오프라인 안내
- 안전 메서드(`GET`/`HEAD`/`OPTIONS`) 지수 백오프 자동 재시도(`300ms → 900ms`, 최대 2회). `POST`/`PUT`/`DELETE`는 중복 방지를 위해 자동 재시도하지 않음.
- 네트워크 단절·5xx 오류 시 무조건 `/error/network`로 페이지를 이동해 작성 중인 폼을 날리던 문제를 제거하고, 상단 `NetworkStatusBanner`(오프라인/지연/복구 안내 + `다시 시도` 버튼 + 자동 재조회)로 대체.
- `public/sw.js` 캐시 이름을 `malmoa-guardian-mplus-v2` → `malmoa-guardian-v3`로 정리(`M+` 제거, 계정 비의존 정적 자산 보안 원칙 유지).

---

## 2. 디자인 및 UX 개선 사항

1. **공용 디자인 토큰 (`src/styles/malmoa-tokens.css`)**
   - `DESIGN_SOURCE.md`의 공식 Navy(`#06054F`) · Green(`#149E69`) 팔레트, 뉴트럴 서피스, 간격·모서리·그림자·44px 터치 기준·`prefers-reduced-motion` 정의.
   - 기존 `figma-*.css`, `yeoseo-source.css`, `public/design/yeoseo/*` 원본 자산 보존.
2. **기기 동기화 센터 & 카드 변경 이력 (`GuardianManagement.tsx`, `GuardianCarePage.tsx`)**
   - 서버 기준 통합 버전(`동기화 vN`) + 3개 도메인 버전 칩(`AAC 판`, `음성·격자`, `루틴`).
   - 기기별 상태 필(`최신 반영 완료`, `기기 확인 대기`, `업데이트 필요`, `동기화 오류`, `연결 해제`), 미반영 도메인 칩, 상대 시간 + KST 툴팁, 오프라인 대기 건수 배지.
   - 보호자 소통 센터 상단 히어로 배지에 기존 쿼리키(`['care-device-versions', userId]`)를 재사용(중복 요청 0건).
   - 카드 변경 이력을 `<select>`에서 44px 필 필터 탭(`전체 / 추가 / 수정 / 삭제`)으로 개선.
   - 모바일 가로 6px 넘침(`396 → 390`) 해결, 히어로 배지 줄바꿈 정돈, 소통 일지 수정/삭제 아이콘 32px → 44px 확대, 모바일 동기화 메타 세로 key-value 정렬, 한글 `word-break: keep-all`.
3. **개인 맞춤형 루틴 스케줄러 (`RoutineRecommendationsPage.tsx`, `RoutinePlanner.module.css`)**
   - 어두운 올리브 계열 스타일을 MalMoa 공식 Navy/Green 시스템으로 통일.
   - 날짜별 일정의 **오전 / 오후 / 저녁** 시간대별 그룹핑, 단일 카드 시간대의 풀-width 1열 레이아웃.
   - 시작 시간 프리셋(`아침 08:30`, `점심 12:00`, `오후 15:00`, `저녁 18:30`, `취침 21:00`), 반복 요일 프리셋(`매일`, `평일`, `주말`), 실시간 글자 수 카운터 및 80자 초과 분리 권장 안내, 저장 버튼 비활성 안내 문구.
   - 카드 헤더에 상태 배지(`예정됨`, `예정 시간 지남`, `일시 중지`, `함께 시도함`) 통합, 추천 표현 PC 2열 그리드 배치, 보호자 메모 비노출 안내 문구 명시.
   - 루틴·카드 연결 변경 시 `['care-device-versions', userId]` 캐시 무효화 연동.

---

## 3. 변경·신규 파일 목록

### 백엔드 · D1 마이그레이션 · 테스트
- `guardian/migrations/0011_device_sync_connectivity.sql` (신규)
- `guardian/worker/device-sync.ts` (신규)
- `guardian/worker/device.ts` (수정 — 공용 헬퍼 재사용 및 하위 호환 유지)
- `guardian/worker/guardian-management.ts` (수정 — 동기화 상태 확장 응답)
- `guardian/tests/sync-connectivity.test.mjs` (신규)
- `guardian/tests/network-retry.test.mjs` (신규)
- `guardian/package.json` (수정 — `test:sync`, `test:network`, `test` 스크립트 추가)
- `.github/workflows/guardian-ci.yml` (수정 — CI에서 `npm test` 전체 실행)

### 프론트엔드 · 디자인 · 네트워크 복원력
- `guardian/src/lib/httpRetry.ts` (신규)
- `guardian/src/lib/networkStatus.ts` (신규)
- `guardian/src/api/client.ts` (수정 — 안전 재시도, 비파괴 오류 처리)
- `guardian/src/components/ui/NetworkStatusBanner.tsx` (신규)
- `guardian/src/components/ui/NetworkStatusBanner.module.css` (신규)
- `guardian/src/app/providers.tsx` (수정 — `NetworkStatusBanner` 마운트)
- `guardian/src/styles/malmoa-tokens.css` (신규)
- `guardian/src/app/layout.tsx` (수정 — 공용 토큰 import)
- `guardian/public/sw.js` (수정 — 캐시명 `malmoa-guardian-v3`)
- `guardian/src/views/guardian/GuardianManagement.tsx` (수정)
- `guardian/src/views/guardian/GuardianCarePage.tsx` (수정)
- `guardian/src/views/guardian/GuardianCarePage.module.css` (수정)
- `guardian/src/views/recommendations/RoutineRecommendationsPage.tsx` (수정)
- `guardian/src/views/recommendations/RoutinePlanner.module.css` (수정)

### 문서
- `guardian/SYNC_CONTRACT.md` (신규 — API 상세 계약서)
- `guardian/docs/HANDOFF_CONNECTIVITY_UX.md` (신규 — 본 인수인계 문서)
- `guardian/ROUTINE_PLANNER.md` (수정 — 하단 연결 문서 링크 추가)

---

## 4. API 명세 요약

상세 요청/응답 스키마 및 권장 연동 흐름은 [`guardian/SYNC_CONTRACT.md`](../SYNC_CONTRACT.md) 참고.

| Method | Path | 인증 | 목적 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/device/sync` | Device Bearer | 통합 동기화 조회 (`ETag`/`304`, `include=summary`, 도메인별 변경 감지) |
| `POST` | `/api/v1/device/sync/ack` | Device Bearer | 기기 적용 완료/실패 확인 보고 (단조 증가, 미래 버전 차단) |
| `POST` | `/api/v1/device/usage-batch` | Device Bearer | 오프라인 사용 기록 일괄 적재 (최대 200건, 멱등성) |
| `GET` | `/api/v1/device/events` | Device Bearer | SSE 실시간 버전 변경 알림 (`?once=1` 지원) |
| `GET` | `/api/v1/me/aac-users/:userId/care-management/devices` | Guardian Session | 보호자 기기 동기화 상태 확장 조회 (기존 필드 100% 보존) |

---

## 5. DB 변경 사항 및 운영 적용 주의사항

- 신규 마이그레이션: `guardian/migrations/0011_device_sync_connectivity.sql`
  - 테이블: `device_sync_revisions`, `device_sync_states`, `device_usage_idempotency`
  - 트리거: 도메인별 리비전 자동 증가(CASCADE 삭제 안전 `EXISTS` 가드 포함), 기기 재페어링 시 ACK 초기화
  - 기존 사용자 `device_sync_revisions` 백필 포함
- **주의**: 로컬 SQLite 인메모리 테스트에서만 검증되었으며, **원격 운영 Cloudflare D1에는 아직 적용하지 않았습니다.** 운영 적용 전 팀 검토 및 별도 승인이 필요합니다.

---

## 6. 검증 결과

| 검증 항목 | 결과 | 비고 |
| :--- | :--- | :--- |
| `npx tsc --noEmit` | **통과** | 오류 0건 |
| `npm test` (단위 + Hono/SQLite API) | **14 / 14 통과** | 루틴 8개 + 동기화/ACK/배치/SSE 3개 + 네트워크 재시도 3개 |
| `npm run build` (Next.js static export) | **44 / 44 페이지 통과** | `output: 'export'` |
| `npm run build:edge` (Cloudflare Worker + Vite) | **통과** | Worker 번들 222.72 kB (gzip 56.05 kB) |
| Playwright PC (`1280×800`) | **통과** | 콘솔·페이지 오류 0건, 가로 넘침 0px, 소형 버튼(<36px) 0개 |
| Playwright 모바일 (`390×844`) | **통과** | 콘솔·페이지 오류 0건, 가로 넘침 0px(`390/390`), 소형 버튼 0개 |
| E2E 시나리오 (9개) | **9 / 9 통과** | 초기 `업데이트 필요`+오프라인 대기 3건 → 기기 `sync`+`ack` 후 `최신 반영 완료` 전환, 삭제 이력 필터, 오전/오후/저녁 그룹핑, 평일 프리셋 토글, 오프라인 배너 노출·페이지 유지 |

---

## 7. 2단계 고도화 (보호자 대시보드 IA · 데이터 시각화 · 카드-루틴 연결 · 기기 연결 UX)

### 추가 구현 및 디자인 개선
1. **보호자 전용 루틴·소통 활동 요약 API (`GET /api/v1/me/aac-users/:userId/care-planning/routines/summary?days=14`)**
   - `days` 7~30일 정수 검증, 한국 시간(`Asia/Seoul`) 기준 실제 `usage_logs`·`guardian_routine_records`(`TRIED`/`CHANGED`/`RESTED`)·활성 루틴 수·연결 카드 수 집계.
   - 기기 API 및 타 보호자 접근 차단(`Cache-Control: private, no-store`).
2. **보호자 소통 센터 4탭 IA 재설계 (`GuardianCarePage.tsx`)**
   - 긴 세로 스크롤을 **히어로 + 핵심 4 KPI + 4개 집중 탭(`오늘 현황` / `기기·이력` / `소통·루틴 기록` / `표현·협업`)**으로 정리.
   - 미반영·오류 기기가 있으면 `기기·이력` 탭에 알림 점 표시, 히어로 동기화 배지 또는 `#device-sync-center` 해시 진입 시 해당 탭 자동 활성화.
3. **실제 데이터 기반 시각화 (`RoutineActivityChart.tsx`, `GuardianPlanning.tsx`, `GuardianCareTools.tsx`)**
   - `오늘 현황`: 최근 14일 카드 사용량 막대 + 루틴 관찰 인디케이터 점 + 날짜 클릭 상세 바 + 3분할 루틴 관찰 분포 바(점수/평가 아님 안내 유지) + 주간 변화량 배지(`지난주보다 +N회`).
   - `맞춤형 루틴`: 상단에 최근 7일 컴팩트 리듬 카드 연동(`M/D` 라벨).
   - `소통 활동 캘린더`: 날짜 셀 활동 도트(소통/루틴/일지/긴급) + 선택 날짜 요약 카드, `사용자 화면 미리보기` 카테고리 필 탭.
4. **AAC 카드 ↔ 맞춤형 루틴 양방향 연결 (`DashboardPage.tsx`, `SettingsPage.tsx`)**
   - 메인 AAC 판 `CardEditor`: 연결된 루틴 칩 표시 및 즉시 연결/해제 토글(최대 12개 제한), `루틴 관리 →` 바로가기.
   - 메인 AAC 판 `NewCardModal`: 새 카드 생성 시 연결할 루틴 선택 칩 제공(생성 직후 자동 연결).
   - 카드·격자·음성·루틴 변경 시 `care-device-versions` / `routine-planner` / `routine-summary` 캐시 일관 무효화.
   - `SettingsPage.tsx`: 인라인 스타일 링크 제거, `기기 동기화 상태 확인` 배너 추가, 루틴 시간-요일 배지 간격 정돈.
5. **전역 상태 UX · 온보딩 · 기기 연결 흐름 개선**
   - `AsyncState.tsx`: 스켈레톤 카드형 `PageLoader`, 원형 아이콘 배지형 `ErrorState` / `EmptyState`.
   - `ToastProvider.tsx`: 에러 토스트 `4000ms`, `role="alert"`, 44×44px 닫기 버튼.
   - `DashboardPage` 온보딩: 진행 도트 2개, 2단계 `"시작하기"` 문구 명확화.
   - `/connect/code`, `/connect/qr`: `status === 'USED'` 감지 시 **"사용자 기기 연결이 완료됐어요!"** 성공 카드 자동 전환 + `연결 기기 확인하기` / `동기화 상태 보기` CTA, 초대 코드 복사 버튼, 3단계 연결 안내.
   - `/connect`: 기기별 동기화 상태 배지 표시, 한국어 기기 유형/상대 시각, 연결 해제 확인 다이얼로그, 휴지통 아이콘 중립/hover 강조.
6. **추가 디자인 검수 폴리싱**
   - AI 맞춤 카드 추천의 최근 표현 칩을 solid 초록색 → 절제된 아웃라인 소프트 칩으로 정돈.
   - `heroSyncBadge` 최소 높이 `36px` 상향.

### 2단계 검증 결과
| 항목 | 결과 | 비고 |
| :--- | :--- | :--- |
| `npx tsc --noEmit` | **통과** | 오류 0건 |
| `npm test` | **15 / 15 통과** | 루틴 9개(요약 API 포함) + 동기화/ACK/배치/SSE 3개 + 네트워크 재시도 3개 |
| `npm run build` | **44 / 44 페이지 통과** | Next.js static export |
| `npm run build:edge` | **통과** | Worker 번들 `225.65 kB` (gzip `56.81 kB`) |
| Playwright PC (`1280×800`) + 모바일 (`390×844`) | **통과** | 12개 뷰 전체 가로 넘침 0px, 페이지 오류 0건, 11/12 뷰 소형 버튼 0개(`/` 기존 카드 `★` 30px 아이콘만 유지) |
| 분리 환경 E2E (10개 시나리오) | **10 / 10 통과** | 14일 차트/관찰 분포 렌더링, `#device-sync-center` 해시 탭 자동 전환, `CardEditor` 루틴 표시 & 연결 시 `syncVersion` 상승, 기기 `GET /device/sync` 신규 링크 수신, `POST /device/usage-batch` 2건 적재, `POST /device/sync/ack` `upToDate: true`, `/connect` 동기화 배지, `POST /device-pairings/claim/code` → 완료 카드 자동 전환 |

> **참고**: `verify_ui_v2.py` 실행 중 콘솔에 찍힌 404 2건은 페어링 완료 검증 과정의 폴링 타이밍 또는 테스트 서버 환경의 미제공 정적 리소스(예: 파비콘 등)로, 페이지 오류(`pageErrors`)는 0건입니다.

---

## 7-B. 3단계 고도화 (전 페이지 UI·접근성 전수 검수 · 404 콘솔 로그 제거 · 터치 영역 및 캐시 정합성 완성)

### 추가 구현 및 개선 사항
1. **보호자 실시간 SSE 스트림 구현 & 중복 연결 통합 (`worker/extras.ts`, `src/lib/guardianEventStream.ts`)**
   - 메인 보드(`DashboardPage`)와 상단 알림 벨(`NotificationBell`)이 각각 호출하던 `GET /api/v1/me/aac-users/:userId/events`가 독립 Worker에 미구현되어 발생하던 `404` 콘솔 로그 2건을 근본 해결.
   - 세션 인증·소유권 검증(`requireSession` + `userOwned`) 기반 보호자 SSE 스트림(`BOARD_UPDATED`, `SETTINGS_UPDATED`, `STATUS_UPDATED`, `CARD_USED`, `ALERT`, `?once=1` 지원)을 구현하고, 프론트엔드는 사용자별 참조 카운트 공유 `EventSource`(`subscribeGuardianEvents`)로 단일 연결만 유지하도록 최적화.
   - `GET /api/v1/me/aac-users/:userId/locations/latest` 호출 시 아직 기기 GPS가 수신되지 않은 초기 상태에서 `404` 대신 `200 { data: null }`을 반환해 5초 주기 폴링 404 노이즈와 오경고 배너를 제거(외부 Spring 백엔드의 `404` 응답도 기존 클라이언트 폴백으로 호환 유지).
2. **전 페이지(20개 라우트 · PC/모바일 46개 뷰) 모바일 넘침 및 레이아웃 결함 해결**
   - `/connect/qr` 모바일 가로 넘침(`496px → 390px`) 및 데스크톱 QR 카드 하단 3단계 안내 잘림 해결.
   - `/settings/location` 모바일 가로 넘침(`505px → 390px`, 위도·경도·시간 입력 그리드 `min-width: 0` 및 모바일 1열 배치) 해결.
   - `/` 메인 보드 데스크톱 알림 벨 드롭다운이 화면 우측 밖으로 벗어나던 위치 버그 수정 및 모바일 헤더(`소통 센터`, `설정`) 세로 글자 줄바꿈 현상 해결.
   - `/settings/categories` 모바일 대표 색상 팔레트가 타원(`75×52px`)으로 찌그러지던 `flex-basis` 버그를 정원(`52×52px`)으로 교정하고, `/settings/categories`·`/settings/voice` 상단에 `환경 설정` 복귀 내비게이션을 추가.
3. **터치 영역(44×44px 기준) 및 웹 접근성(랜드마크·ARIA) 정리**
   - 메인 AAC 보드 카드 즐겨찾기(`★`) 히트박스를 시각 위치 변화 없이 `30×30px` → **`44×44px`**(모바일 4×4 초밀집 격자는 `36×36px`)로 확대.
   - 알림 벨(`44×44px`), 뒤로가기(`.gp-back`, `.connection-back`, `.back-button`), 카테고리 순서 이동·편집·삭제 버튼, 음성 속도 `−`/`＋` 버튼(`44×44px` + 한국어 `aria-label`), 캘린더 이전/다음 달 버튼(`44×44px`), 문장 모음 즐겨찾기/삭제 아이콘(`44×44px`), 비밀번호 표시 토글(`44×44px`), 체크박스 행(`44px` 높이 + `20×20px` 체크박스) 일괄 개선.
   - `AppShell`의 `<main id="main-content">` 내부에서 페이지 컴포넌트가 `<main>`을 중복 렌더링하던 중첩 `<main>` 랜드마크 위반을 전 라우트에서 제거(`nestedMainCount: 0`).
4. **서브 페이지 동기화 버전 캐시 무효화 누락 보완 & 정직한 상태 문구**
   - `/sentences`, `/recommendations/ai`, `/settings/categories`, `/settings/language`, `/settings/voice`, `/settings`(루틴 일시 중지), `/` 카드 순서 변경 시 `['care-device-versions', userId]` 캐시가 즉시 무효화되도록 통일.
   - `/profile`의 `"Spring 백엔드"`·`"Google 계정"` 고정 문구를 실제 런타임·소셜 로그인 중립 문구로 정리.

### 3단계 검증 결과
| 항목 | 결과 | 비고 |
| :--- | :--- | :--- |
| `npx tsc --noEmit` | **통과** | 오류 0건 |
| `npm test` | **16 / 16 통과** | 기존 15개 + 보호자 SSE `/events`·`/locations/latest` 권한 격리 및 `null` 응답 테스트 추가 |
| `npm run build` / `npm run build:edge` | **44 / 44 페이지 · Worker 통과** | Worker 번들 `229.76 kB` (gzip `57.83 kB`) |
| 전 페이지 Playwright 검수 (20개 라우트 · PC/모바일 46개 뷰) | **통과** | HTTP 4xx/5xx **0건**, 404 콘솔 로그 **0건**, 페이지 오류 **0건**, 가로 넘침 **0건**, 중첩 `<main>` **0건**, 미라벨 버튼 **0건**, 보드 `★` `44×44px` 확인 |
| 분리 환경 E2E 회귀 (10개 시나리오) | **10 / 10 통과** | `consoleErrors: []`, `smallTargetCount: 0` (12/12 뷰 전체) |

---

## 8. 미완료 및 후속 과제

1. **원격 운영 D1 `0011` 마이그레이션 적용 및 운영 Worker 배포**: 팀 검토 및 사용자 승인 후 진행 필요.
2. **별도 AAC 사용자 앱(`user/`) 연동 E2E**: `SYNC_CONTRACT.md`에 맞춘 실제 기기 앱의 로컬 저장소(IndexedDB/SQLite) 적용, 오프라인 큐 전송, ACK 호출, SSE 구독은 앱팀과 함께 실제 기기에서 검증 필요.
3. **외부 팀 Spring 백엔드(`SMU-SENSE/backend`) 계약 일치화**: 현재 확장 동기화 API 및 `routines/summary`는 독립 Worker 환경에만 구현되어 있으며, Spring 백엔드에 동일 계약을 구현해야 Vercel/Railway 환경에서도 동일하게 동작.
4. **실제 Google/Kakao OAuth 및 Cloudflare Workers 런타임 실환경 점검**: 이번 브라우저 검증은 로컬 인메모리 SQLite + 테스트 세션 쿠키로 수행되었음.
