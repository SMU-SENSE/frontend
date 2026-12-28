import type { ApiErrorBody } from '../types/models'
import { fetchWithRetry, isRetryableStatus } from '../lib/httpRetry'
import { networkStatus } from '../lib/networkStatus'
import { mockRequest } from './mock'

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:8080').replace(
  /\/$/,
  '',
)
const USE_MOCK_API = process.env.NEXT_PUBLIC_USE_MOCK_API === 'true'

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code = 'API_ERROR',
    public readonly fieldErrors?: Record<string, string>,
    public readonly retryable = false,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown
  /** GET 외에도 CSRF를 생략해야 하는 특별한 공개 엔드포인트에서만 사용 */
  skipCsrf?: boolean
}

interface ApiEnvelope<T> {
  success: boolean
  data: T
  message?: string | null
}

interface CsrfTokenResponse {
  headerName: string
  parameterName: string
  token: string
}

let csrfToken: CsrfTokenResponse | null = null

const isMutation = (method: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())

function friendlyNetworkMessage() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return '인터넷 연결이 끊어졌어요. 연결이 돌아오면 다시 시도해 주세요.'
  }
  return '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'
}

function friendlyServerMessage(status: number, fallback?: string) {
  if (fallback && fallback.trim()) return fallback
  if (status === 429) return '요청이 잠시 몰렸어요. 몇 초 후 다시 시도해 주세요.'
  if (status === 502 || status === 503 || status === 504) {
    return '서버 응답이 지연되고 있어요. 잠시 후 다시 시도해 주세요.'
  }
  return '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.'
}

async function parseError(response: Response) {
  let errorBody: ApiErrorBody = {}
  try {
    errorBody = (await response.json()) as ApiErrorBody
  } catch {
    // JSON 본문이 아니면 기본 오류 메시지를 사용한다.
  }
  const retryable = isRetryableStatus(response.status)
  const message =
    response.status >= 500 || response.status === 429
      ? friendlyServerMessage(response.status, errorBody.message)
      : (errorBody.message ?? '요청을 처리하지 못했어요.')
  return new ApiError(message, response.status, errorBody.code, errorBody.fieldErrors, retryable)
}

async function ensureCsrfToken(force = false) {
  if (csrfToken && !force) return csrfToken

  let response: Response
  try {
    response = await fetchWithRetry(
      () =>
        fetch(`${API_BASE_URL}/api/v1/auth/csrf`, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        }),
      { method: 'GET', maxRetries: 1 },
    )
  } catch {
    const message = friendlyNetworkMessage()
    networkStatus.reportFailure(message)
    throw new ApiError(message, 0, 'NETWORK_ERROR', undefined, true)
  }

  if (!response.ok) {
    const err = await parseError(response)
    if (response.status >= 500) networkStatus.reportFailure(err.message)
    throw err
  }
  networkStatus.reportSuccess()
  const payload = (await response.json()) as ApiEnvelope<CsrfTokenResponse>
  csrfToken = payload.data
  return csrfToken
}

async function requestReal<T>(path: string, options: RequestOptions, retryCsrf = true): Promise<T> {
  const method = String(options.method ?? (options.body === undefined ? 'GET' : 'POST')).toUpperCase()
  const { body, skipCsrf, ...fetchOptions } = options
  const headers = new Headers(options.headers)
  headers.set('Accept', 'application/json')
  if (body !== undefined) headers.set('Content-Type', 'application/json')

  if (isMutation(method) && !skipCsrf) {
    const token = await ensureCsrfToken()
    headers.set(token.headerName, token.token)
  }

  let response: Response
  try {
    response = await fetchWithRetry(
      () =>
        fetch(`${API_BASE_URL}${path}`, {
          ...fetchOptions,
          method,
          headers,
          credentials: 'include',
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      { method, maxRetries: 2, signal: fetchOptions.signal },
    )
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') throw error
    const message = friendlyNetworkMessage()
    networkStatus.reportFailure(message)
    throw new ApiError(message, 0, 'NETWORK_ERROR', undefined, true)
  }

  if (!response.ok) {
    if (response.status === 401) {
      csrfToken = null
    }

    if (response.status === 403 && isMutation(method) && !skipCsrf && retryCsrf) {
      csrfToken = null
      await ensureCsrfToken(true)
      return requestReal<T>(path, options, false)
    }

    const err = await parseError(response)
    if (response.status >= 500) networkStatus.reportFailure(err.message)
    throw err
  }

  networkStatus.reportSuccess()

  if (response.status === 204) return undefined as T
  if ((response.headers.get('content-type') ?? '').includes('application/pdf')) {
    return (await response.blob()) as T
  }

  const payload = (await response.json()) as T | ApiEnvelope<T>
  if (
    payload &&
    typeof payload === 'object' &&
    'success' in payload &&
    'data' in payload
  ) {
    return (payload as ApiEnvelope<T>).data
  }
  return payload as T
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST')

  if (USE_MOCK_API) {
    try {
      return await mockRequest<T>(path, { method, body: options.body })
    } catch (error) {
      const mockError = error as Error & { status?: number; code?: string }
      throw new ApiError(
        mockError.message || '요청을 처리하지 못했어요.',
        mockError.status ?? 500,
        mockError.code,
      )
    }
  }

  return requestReal<T>(path, options)
}

export async function apiRawRequest<T>(
  path: string,
  options: Omit<RequestInit, 'body'> & { body?: BodyInit; skipCsrf?: boolean } = {},
): Promise<T> {
  if (USE_MOCK_API) {
    throw new ApiError('Raw API는 실제 백엔드 연결에서만 사용합니다.', 400, 'MOCK_RAW_UNSUPPORTED')
  }

  const method = String(options.method ?? 'GET').toUpperCase()
  const { body, skipCsrf, ...fetchOptions } = options
  const headers = new Headers(options.headers)
  if (!headers.has('Accept')) headers.set('Accept', 'application/json')

  if (isMutation(method) && !skipCsrf) {
    const token = await ensureCsrfToken()
    headers.set(token.headerName, token.token)
  }

  let response: Response
  try {
    response = await fetchWithRetry(
      () =>
        fetch(`${API_BASE_URL}${path}`, {
          ...fetchOptions,
          method,
          headers,
          credentials: 'include',
          body,
        }),
      { method, maxRetries: 2, signal: fetchOptions.signal },
    )
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') throw error
    const message = friendlyNetworkMessage()
    networkStatus.reportFailure(message)
    throw new ApiError(message, 0, 'NETWORK_ERROR', undefined, true)
  }

  if (!response.ok) {
    if (response.status === 403 && isMutation(method) && !skipCsrf) csrfToken = null
    const err = await parseError(response)
    if (response.status >= 500) networkStatus.reportFailure(err.message)
    throw err
  }
  networkStatus.reportSuccess()

  if (response.status === 204) return undefined as T

  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/pdf') || (options.headers && new Headers(options.headers).get('Accept') === 'application/pdf')) {
    return (await response.blob()) as T
  }

  const payload = (await response.json()) as T | ApiEnvelope<T>
  if (payload && typeof payload === 'object' && 'success' in payload && 'data' in payload) {
    return (payload as ApiEnvelope<T>).data
  }
  return payload as T
}

export function resetCsrfToken() {
  csrfToken = null
}

export const apiConfig = {
  baseUrl: API_BASE_URL,
  useMockApi: USE_MOCK_API,
}
