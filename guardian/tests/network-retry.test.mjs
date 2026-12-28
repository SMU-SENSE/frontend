import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchWithRetry, isRetryableStatus, isSafeRetryMethod, retryDelayMs } from '../src/lib/httpRetry.ts'

test('안전 메서드와 재시도 가능 상태 코드 판별', () => {
  assert.equal(isSafeRetryMethod('GET'), true)
  assert.equal(isSafeRetryMethod('head'), true)
  assert.equal(isSafeRetryMethod('OPTIONS'), true)
  assert.equal(isSafeRetryMethod('POST'), false)
  assert.equal(isSafeRetryMethod('PUT'), false)
  assert.equal(isSafeRetryMethod('DELETE'), false)

  assert.equal(isRetryableStatus(503), true)
  assert.equal(isRetryableStatus(502), true)
  assert.equal(isRetryableStatus(429), true)
  assert.equal(isRetryableStatus(400), false)
  assert.equal(isRetryableStatus(401), false)
  assert.equal(isRetryableStatus(404), false)
  assert.deepEqual([retryDelayMs(0), retryDelayMs(1)], [300, 900])
})

test('GET 요청은 일시적 503·네트워크 오류 시 지수 백오프로 재시도 후 성공', async () => {
  let calls = 0
  const delays = []
  const res = await fetchWithRetry(
    async () => {
      calls++
      if (calls === 1) throw new TypeError('network down')
      if (calls === 2) return new Response('busy', { status: 503 })
      return new Response('ok', { status: 200 })
    },
    { method: 'GET', maxRetries: 2, sleep: async ms => { delays.push(ms) } },
  )
  assert.equal(res.status, 200)
  assert.equal(calls, 3)
  assert.deepEqual(delays, [300, 900])
})

test('GET 4xx 오류 및 POST 변경 요청은 중복 방지를 위해 재시도하지 않음', async () => {
  let getCalls = 0
  const r404 = await fetchWithRetry(
    async () => { getCalls++; return new Response('missing', { status: 404 }) },
    { method: 'GET', maxRetries: 2, sleep: async () => {} },
  )
  assert.equal(r404.status, 404)
  assert.equal(getCalls, 1)

  let postCalls = 0
  await assert.rejects(
    () =>
      fetchWithRetry(
        async () => { postCalls++; throw new TypeError('timeout') },
        { method: 'POST', maxRetries: 2, sleep: async () => {} },
      ),
    TypeError,
  )
  assert.equal(postCalls, 1)
})
