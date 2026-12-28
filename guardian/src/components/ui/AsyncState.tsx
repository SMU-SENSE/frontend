'use client'

import type { ReactNode } from 'react'
import { AlertCircle, Inbox, LoaderCircle, RefreshCw } from 'lucide-react'
import { Button } from './Button'

export function PageLoader({ label = '내용을 불러오는 중이에요.' }: { label?: string }) {
  return (
    <div className="async-state async-state--loading" role="status" aria-live="polite">
      <div className="async-state__card">
        <span className="async-state__badge async-state__badge--loading" aria-hidden>
          <LoaderCircle className="async-state__spinner" size={26} />
        </span>
        <p className="async-state__label">{label}</p>
        <div className="async-state__skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </div>
    </div>
  )
}

export function ErrorState({
  title = '내용을 불러오지 못했어요',
  message = '잠시 후 다시 시도해 주세요.',
  onRetry,
}: {
  title?: string
  message?: string
  onRetry?: () => void
}) {
  return (
    <div className="async-state async-state--error" role="alert">
      <div className="async-state__card">
        <span className="async-state__badge async-state__badge--error" aria-hidden>
          <AlertCircle size={28} />
        </span>
        <h3>{title}</h3>
        <p>{message}</p>
        {onRetry ? (
          <Button variant="outline" leftIcon={<RefreshCw size={17} />} onClick={onRetry}>
            다시 시도
          </Button>
        ) : null}
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="async-state async-state--empty">
      <div className="async-state__card">
        <span className="async-state__badge async-state__badge--empty" aria-hidden>
          <Inbox size={28} />
        </span>
        <h3>{title}</h3>
        <p>{description}</p>
        {action}
      </div>
    </div>
  )
}
