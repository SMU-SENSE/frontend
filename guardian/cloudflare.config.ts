import { bindings, defineConfig } from '@cloudflare/config'

// 독립 실험 서버: 기존 Railway, Vercel 또는 다른 D1을 변경하지 않습니다.
export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? '',
  worker: {
    name: 'malmoa-guardian-preview',
    compatibilityDate: '2026-11-18',
    entrypoint: './worker/index.ts',
    assets: {
      htmlHandling: 'drop-trailing-slash',
      notFoundHandling: '404-page',
      runWorkerFirst: ['/', '/api/*', '/oauth2/*', '/login/oauth2/*'],
    },
    env: {
      PUBLIC_BASE_URL: bindings.text(process.env.CLOUDFLARE_PREVIEW_URL ?? 'https://example.invalid'),
      DB: bindings.d1({
        id: process.env.MALMOA_PREVIEW_D1_ID ?? '',
      }),
      ASSETS: bindings.assets(),
      AI: bindings.ai(),
      // Existing Google/Kakao OAuth secrets remain stored in Cloudflare.
      // Declare requirements without hardcoding or replacing secret values.
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      KAKAO_REST_API_KEY: bindings.secret(),
      KAKAO_CLIENT_SECRET: bindings.secret(),
    },
  },
})
