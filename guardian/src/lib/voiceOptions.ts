import type { BackendVoiceType } from '../types/models'
import type { VoiceType } from './onboardingDraft'

export const voiceOptions = [
  { id: 'male-child', value: 'CHILD_MALE', label: '남아' },
  { id: 'female-child', value: 'CHILD_FEMALE', label: '여아' },
  { id: 'female-adult', value: 'ADULT_FEMALE', label: '성인 여성' },
  { id: 'male-adult', value: 'ADULT_MALE', label: '성인 남성' },
] as const satisfies ReadonlyArray<{ id: VoiceType; value: BackendVoiceType; label: string }>

export function voiceForDraft(id?: VoiceType) {
  return voiceOptions.find(option => option.id === id) ?? voiceOptions[0]
}

export function voiceFromBackend(value?: BackendVoiceType | null) {
  return voiceOptions.find(option => option.value === value) ?? voiceOptions[0]
}
