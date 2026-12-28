# 말모아 보호자 · 독립 D1 구현 참고

이 브랜치는 팀 검토용입니다. 기존 팀 API와 배포 대상은 그대로 유지합니다. 보호자용과 사용자용 진입 화면은 통합하지 않았습니다.

- 팀 프론트: guardian/에서 Node.js 22 최신 버전으로 npm ci, npm test, npm run build.
- guardian/worker와 migrations는 Cloudflare D1 실험용 구현입니다. 팀 Spring 서버에 자동 반영되지 않습니다. 마이그레이션 SQL을 PostgreSQL에 실행하지 마세요.
- 개인 실험용 Worker, D1 바인딩, 배포 대상과 OAuth 값은 이 저장소에 포함하지 않습니다. 별도 실험을 할 때만 독립 환경에서 CLOUDFLARE_ACCOUNT_ID, MALMOA_PREVIEW_D1_ID, CLOUDFLARE_PREVIEW_URL을 지정하세요. 기존 배포 대상과 로그인 설정은 바꾸지 마세요.
- 기기 동기화 계약은 SYNC_CONTRACT.md, 루틴은 ROUTINE_PLANNER.md 참조. 실제 적용 전 백엔드 구현 범위를 확인하세요.
