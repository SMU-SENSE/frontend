'use client'

import Link from 'next/link'
import { EmptyState } from '../ui/AsyncState'

/** A missing profile is onboarding, not an API failure. */
export function GuardianUserRequired() {
  return (
    <main className="gp-subpage">
      <EmptyState
        title="먼저 AAC 사용자를 등록해 주세요"
        description="사용자 프로필을 등록하면 보호자 설정, 카드 편집, 사용 기록을 여기서 관리할 수 있어요."
        action={<Link href="/onboarding/profile" className="gp-save-wide gp-onboarding-link">사용자 등록 시작하기</Link>}
      />
    </main>
  )
}
