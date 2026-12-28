export function isSafeRetryMethod(method: string): boolean {
  const normalized = method.toUpperCase()
  return normalized === 'GET' || normalized === 'HEAD' || normalized === 'OPTIONS'
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504
}

export function retryDelayMs(attempt: number): number {
  return 300 * Math.pow(3, Math.max(0, attempt))
}

function defaultSleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(resolve, ms)
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
        },
        { once: true },
      )
    }
  })
}

export interface RetryFetchOptions {
  method: string
  maxRetries?: number
  signal?: AbortSignal | null
  sleep?: (ms: number, signal?: AbortSignal | null) => Promise<void>
}

export async function fetchWithRetry(
  fetcher: () => Promise<Response>,
  options: RetryFetchOptions,
): Promise<Response> {
  const canRetry = isSafeRetryMethod(options.method)
  const maxRetries = canRetry ? (options.maxRetries ?? 2) : 0
  const sleep = options.sleep ?? defaultSleep

  let lastError: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetcher()
      if (canRetry && attempt < maxRetries && isRetryableStatus(response.status)) {
        await sleep(retryDelayMs(attempt), options.signal)
        continue
      }
      return response
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError' || options.signal?.aborted) {
        throw error
      }
      lastError = error
      if (!canRetry || attempt >= maxRetries) {
        throw error
      }
      await sleep(retryDelayMs(attempt), options.signal)
    }
  }
  throw lastError
}
