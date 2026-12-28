# 맞춤형 루틴 스케줄러 2차 고도화 (팀 검토용)

## 보호자 화면
- 환경 설정 → 맞춤형 루틴 및 활동 기록, 또는 보호자 소통 센터 → 개인 맞춤형 루틴 일정 및 카드 연결.
- 한국 시간(Asia/Seoul) 기준 날짜별 반복 일정 및 다음 예정 시간, 전체 루틴 추가/수정/일시 중지/재활성화.
- AAC 판에서 최대 12개의 기존 카드를 연결. 문장·카테고리 일치, 최근 30일 SELECT/SPEAK 기록 및 즐겨찾기로 추천하며 AI/의학적 추론은 하지 않음.
- 루틴 문장의 동일 표현 중복 저장을 예방. 80자 초과 문장은 짧은 카드로 분리 권장.
- 사용자가 함께 시도함, 다른 활동을 선택함, 쉬어감을 보호자가 선택 기록. 선택 메모 500자, 날짜별 조회/삭제. 기록은 점수/성취율이 아니며 활동을 강제하지 않음.
- 현재 등록된 반복 규칙으로 조회한 과거 일정은 당시 계획의 스냅샷이 아님. 실제 저장한 관찰에는 등록 당시 제목/시간이 남음. 루틴 삭제 시 기록은 남고 카드 연결만 제거됨.
- 보호자 소통 활동 캘린더에서도 활동 기록 수를 확인 가능.

## 독립 Cloudflare D1 연동
배포 전 기존 DB에 `migrations/0010_guardian_routine_planner.sql`을 적용해야 함. 기존 앱/카드/루틴은 변경하지 않고 연결·활동 기록 테이블과 조회 인덱스를 추가한다. 기존 운영 DB나 main에는 본 검토 변경만으로 자동 적용하지 말 것.
소유자 세션·쓰기 CSRF·사용자 스코프를 확인하고, 카드 연결에는 동일 사용자 복합 FK 및 D1 batch를 사용한다. 활동 기록은 기기 API에 노출하지 않는다.
카드 삭제/백업 복구 중 카드 ID가 삭제 또는 교체되면 해당 연결이 자동 제거되므로 새 카드에 다시 연결해야 한다.

보호자 API (기존 GET/POST/PUT/DELETE `/routines` 계약 유지):
- GET `/api/v1/me/aac-users/:userId/care-planning/routines?date=YYYY-MM-DD`: 링크, 지정일 활동 기록, 최근 30일 카드 동작 집계.
- PUT `.../care-planning/routines/:routineId/cards`: `{"cardIds":[1,2]}` (순서대로 기존 링크 전체 교체).
- PUT `.../care-planning/routines/:routineId/record`: `{"date":"2026-12-22","status":"TRIED","note":"..."}` (같은 날짜/루틴이면 수정).
- DELETE `.../care-planning/routines/records/:recordId`: 해당 관찰만 삭제.
- 등록 루틴 최대 100개, 유효한 시간/요일/시간대 및 입력 길이 검증.
- 외부 팀 백엔드는 기본 루틴 API로 정상 동작하도록 확장 기능의 요청을 동일 출처 Worker 빌드에서만 활성화한다. 팀의 외부 백엔드에는 따로 계약 구현이 필요하다.

## AAC 기기팀 전달
- GET `/api/v1/device/routines/today`
- 기존 연결 기기 Bearer 토큰으로 인증, 한국 시간의 당일 활성 루틴만 응답.
- 응답 예: `{"success":true,"data":{"date":"2026-12-22","timezone":"Asia/Seoul","routines":[{"id":1,"title":"아침 식사","message":"물 주세요","timeOfDay":"09:00:00","cardIds":[2,3]}]},"message":null}`
- 카드 상세는 기존 `/api/v1/device/board`를 조회해 ID로 결합. 카드 삭제·연결 변경 시 다시 조회.
- 이 저장소는 보호자 웹이므로 기기 앱의 화면 표시/자동 알림/실제 동기화까지 확인된 것은 아님. 기기 API 소비는 앱팀 작업. 백그라운드 알림이나 실제 시간 트리거를 제공하지 않는다.

## 점검
`npm run test:routines` (Node 22 최신 이상): 날짜 경계, 윤년, 요일·비활성, 추천 정렬·중복, 입력 검증, 전체 D1 마이그레이션을 SQLite에서 실행, 타 사용자 연결/활동 기록 차단 및 삭제 시 이력 보존 검증.
팀 검토 후 독립 D1 검증 환경에서 로그인, 요청 권한, 루틴 CRUD, 실제 기기 조회, 모바일 화면, 여러 사용자 전환을 확인한다. Workers 실제 런타임 및 기기 앱 E2E 검증은 별도 필요.

추가 검증: Hono의 실제 요청을 인메모리 SQLite 어댑터에 연결해 세션/CSRF, 타 사용자 데이터 접근 차단, 기록 수정·캘린더 집계, 기기 토큰 만료/해제 및 보호자 메모 비공개 처리를 확인한다. 로컬 Chromium의 390px 화면에서 카드 연결, 기록 저장, 루틴 추가/일시 중지, 새로고침 후 유지까지 확인했다. 주의: 테스트 계정과 로컬 DB를 사용했으며 실제 Cloudflare 배포, Google/Kakao 로그인 및 별도 AAC 사용자 앱의 E2E 검증이 아니다.

## 연결 문서 (서비스 연결성 및 UX 고도화)
- 기기 통합 동기화·ACK·오프라인 배치·SSE 계약: [`SYNC_CONTRACT.md`](./SYNC_CONTRACT.md)
- 팀 공유 및 Notion 인수인계 정리: [`docs/HANDOFF_CONNECTIVITY_UX.md`](./docs/HANDOFF_CONNECTIVITY_UX.md)
