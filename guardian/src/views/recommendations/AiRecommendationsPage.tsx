'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, BookmarkPlus, RefreshCw, Sparkles, WandSparkles } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { aacUserApi } from '../../api/aacUsers'
import { guardianLiveApi } from '../../api/guardianLive'
import { recommendationsApi } from '../../api/recommendations'
import { apiConfig, apiRequest } from '../../api/client'
import { EmptyState, ErrorState, PageLoader } from '../../components/ui/AsyncState'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { PageHeader } from '../../components/ui/PageHeader'
import { useToast } from '../../components/ui/ToastProvider'
import type { Tone } from '../../types/models'

const useEdgeAi = !apiConfig.useMockApi && apiConfig.baseUrl === ''

async function edgeAi(userId: number, context: string, tone: Tone, mode: 'recommend' | 'transform', consent: boolean) {
  const result = await apiRequest<{ suggestions: string[]; error: string | null }>(`/api/v1/me/aac-users/${userId}/collaboration/recommend`, {
    method: 'POST', body: { context, tone, mode, consent },
  })
  if (result.error) throw new Error(result.error)
  return result.suggestions
}

const tones: Tone[] = ['기본', '친근하게', '정중하게', '간단하게']

export default function AiRecommendationsPage() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const [mode, setMode] = useState<'recommend' | 'transform'>('recommend')
  const [context, setContext] = useState('')
  const [tone, setTone] = useState<Tone>('기본')
  const [sentence, setSentence] = useState('')
  const [recommendations, setRecommendations] = useState<string[]>([])
  const [transformed, setTransformed] = useState('')
  const [consent, setConsent] = useState(false)

  const usersQuery = useQuery({ queryKey: ['aac-users'], queryFn: aacUserApi.list })
  const activeUser = usersQuery.data?.find((item) => item.active) ?? usersQuery.data?.[0] ?? null
  const boardQuery = useQuery({
    queryKey: ['guardian-board', activeUser?.id],
    queryFn: () => guardianLiveApi.board(activeUser!.id),
    enabled: Boolean(activeUser),
  })

  const recommendMutation = useMutation({
    mutationFn: async ({ text, selectedTone, approved }: { text: string; selectedTone: Tone; approved: boolean }) => {
      if (useEdgeAi) return edgeAi(activeUser!.id, text, selectedTone, 'recommend', approved)
      const result = await recommendationsApi.recommend(activeUser!.id, { context: text, tone: selectedTone })
      return result.sentence ? [result.sentence] : []
    },
    onSuccess: (result) => setRecommendations(result),
    onError: (error) => showToast(error.message, 'error'),
  })

  const transformMutation = useMutation({
    mutationFn: async ({ text, selectedTone, approved }: { text: string; selectedTone: Exclude<Tone, '기본'>; approved: boolean }) => {
      if (useEdgeAi) return (await edgeAi(activeUser!.id, text, selectedTone, 'transform', approved))[0] ?? ''
      return (await recommendationsApi.transform(activeUser!.id, { sentence: text, tone: selectedTone })).sentence
    },
    onSuccess: (result) => setTransformed(result),
    onError: (error) => showToast(error.message, 'error'),
  })

  const saveMutation = useMutation({
    mutationFn: async (content: string) => {
      if (!activeUser) throw new Error('연결된 AAC 사용자가 없습니다.')
      const board = await guardianLiveApi.board(activeUser.id)
      if (board.cards.some((item) => item.text.trim() === content.trim())) throw new Error('이미 등록된 표현이에요.')
      let category = board.categories.find((item) => item.name === 'AI 추천') ?? board.categories[0]

      if (!category) {
        category = await guardianLiveApi.createCategory(activeUser.id, {
          name: 'AI 추천',
          color: '#B9D2F3',
          displayOrder: 0,
        })
      }

      const displayOrder = Math.max(-1, ...board.cards.map((item) => item.displayOrder)) + 1
      return guardianLiveApi.createCard(activeUser.id, {
        categoryId: category.id,
        text: content,
        ttsText: content,
        displayOrder,
      })
    },
    onSuccess: (_result, content) => {
      setRecommendations((items) => items.filter((item) => item !== content))
      setTransformed((item) => item === content ? '' : item)
      void queryClient.invalidateQueries({ queryKey: ['care-history', activeUser?.id] })
      void queryClient.invalidateQueries({ queryKey: ['care-device-versions', activeUser?.id] })
      void queryClient.invalidateQueries({ queryKey: ['guardian-board', activeUser?.id] })
      showToast('AAC 카드에 저장했어요.')
    },
    onError: (error) => showToast(error.message, 'error'),
  })

  const handleRecommend = (event: FormEvent) => {
    event.preventDefault()
    const text = context.trim()
    if (!text || !activeUser || recommendMutation.isPending || transformMutation.isPending || (useEdgeAi && !consent)) return
    setRecommendations([])
    recommendMutation.mutate({ text, selectedTone: tone, approved: consent })
    setConsent(false)
  }

  const handleTransform = (event: FormEvent) => {
    event.preventDefault()
    const text = sentence.trim()
    if (!text || tone === '기본' || !activeUser || recommendMutation.isPending || transformMutation.isPending || (useEdgeAi && !consent)) return
    setTransformed('')
    transformMutation.mutate({
      text,
      selectedTone: tone as Exclude<Tone, '기본'>,
      approved: consent,
    })
    setConsent(false)
  }

  if (usersQuery.isLoading || (activeUser && boardQuery.isLoading)) {
    return <PageLoader label="AI 문장 도우미를 준비하는 중입니다." />
  }

  const queryError = usersQuery.error ?? boardQuery.error
  if (queryError) {
    return <ErrorState message={queryError.message} onRetry={() => {
      usersQuery.refetch()
      boardQuery.refetch()
    }} />
  }

  if (!activeUser) {
    return (
      <div className="page page--narrow">
        <PageHeader title="AI 문장 도우미" description="사용자별 개인화 정보를 바탕으로 문장을 추천합니다." />
        <EmptyState title="등록된 AAC 사용자가 없어요" description="AAC 사용자를 먼저 등록한 뒤 이용해 주세요." />
      </div>
    )
  }

  return (
    <div className="page page--narrow">
      <PageHeader
        title="AI 문장 도우미"
        description={useEdgeAi ? '상황에 맞는 AAC 표현을 추천받고 필요한 문장만 카드로 저장해요.' : '등록된 AAC 사용자의 언어 수준과 카드 사용 정보를 바탕으로 한 문장을 추천받아요.'}
      />

      <div className="mode-switch" role="tablist" aria-label="AI 기능 선택">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'recommend'}
          className={mode === 'recommend' ? 'is-active' : ''}
          onClick={() => { setMode('recommend'); setConsent(false) }}
        >
          <Sparkles size={17} /> 문장 추천
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'transform'}
          className={mode === 'transform' ? 'is-active' : ''}
          onClick={() => { setMode('transform'); setConsent(false); if (tone === '기본') setTone('간단하게') }}
        >
          <WandSparkles size={17} /> 말투 변환
        </button>
      </div>

      <Card className="ai-panel">
        <div className="ai-panel__heading">
          <span><Bot size={24} /></span>
          <div>
            <h2>{mode === 'recommend' ? '어떤 상황인가요?' : '어떤 문장을 바꿀까요?'}</h2>
            <p>
              {useEdgeAi ? '이 화면에 직접 입력한 문구만 AI에 전달합니다. 개인정보나 건강정보는 입력하지 마세요.' : mode === 'recommend'
                ? '상황을 설명하면 서버의 사용자별 개인화 컨텍스트를 함께 사용합니다.'
                : '현재 백엔드의 단일 AAC 문장 추천 API에 원문과 말투 조건을 함께 전달합니다.'}
            </p>
          </div>
        </div>

        <form onSubmit={mode === 'recommend' ? handleRecommend : handleTransform}>
          <label>
            {mode === 'recommend' ? '상황 설명' : '원본 문장'}
            <textarea
              value={mode === 'recommend' ? context : sentence}
              onChange={(event) => {
                setConsent(false)
                if (mode === 'recommend') setContext(event.target.value)
                else setSentence(event.target.value)
              }}
              placeholder={
                mode === 'recommend'
                  ? '예: 식당에서 메뉴를 주문하려고 해요'
                  : '예: 창문 좀 열어줄래'
              }
              maxLength={300}
            />
          </label>
          <fieldset>
            <legend>원하는 말투</legend>
            <div className="tone-options">
              {tones
                .filter((item) => mode === 'recommend' || item !== '기본')
                .map((item) => (
                  <button
                    type="button"
                    key={item}
                    className={tone === item ? 'is-active' : ''}
                    onClick={() => { setTone(item); setConsent(false) }}
                  >
                    {item}
                  </button>
                ))}
            </div>
          </fieldset>
          {useEdgeAi && <label className="privacy-note"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> 입력한 문구와 말투 조건을 Cloudflare Workers AI에 전송하는 데 동의합니다.</label>}
          <Button
            type="submit"
            fullWidth
            size="lg"
            loading={recommendMutation.isPending || transformMutation.isPending}
            disabled={
              (useEdgeAi && !consent) || (mode === 'recommend'
                ? !context.trim()
                : !sentence.trim() || tone === '기본')
            }
          >
            {mode === 'recommend' ? '문장 추천받기' : '말투 변환하기'}
          </Button>
        </form>
      </Card>

      {mode === 'recommend' && recommendations.length > 0 ? (
        <Card className="ai-results">
          <div className="section-heading">
            <div>
              <span className="eyebrow">추천 결과</span>
              <h2>이렇게 말해보세요</h2>
            </div>
            <button
              type="button"
              disabled={!context.trim() || recommendMutation.isPending || transformMutation.isPending || (useEdgeAi && !consent)}
              onClick={() => {
                setRecommendations([])
                recommendMutation.mutate({ text: context.trim(), selectedTone: tone, approved: consent })
                setConsent(false)
              }}
            >
              <RefreshCw size={16} /> 다시 추천
            </button>
          </div>
          <ul>
            {recommendations.map((item) => (
              <li key={item}>
                <span>{item}</span>
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<BookmarkPlus size={15} />}
                  onClick={() => saveMutation.mutate(item)}
                  disabled={saveMutation.isPending}
                  loading={saveMutation.isPending && saveMutation.variables === item}
                >
                  AAC 카드로 저장
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {mode === 'transform' && transformed ? (
        <Card className="transform-result">
          <span className="eyebrow">변환 결과</span>
          <blockquote>{transformed}</blockquote>
          <Button
            variant="outline"
            leftIcon={<BookmarkPlus size={16} />}
            onClick={() => saveMutation.mutate(transformed)}
            loading={saveMutation.isPending && saveMutation.variables === transformed}
          >
            AAC 카드로 저장
          </Button>
        </Card>
      ) : null}

      <p className="privacy-note">
        {useEdgeAi ? 'AI 추천과 말투 변환은 합산하여 계정당 하루 5회, 전체 하루 30회까지 이용할 수 있어요.' : '실제 AI Provider가 백엔드에 설정되지 않은 환경에서는 서버가 503을 반환할 수 있습니다.'}
        추천 결과는 확인 후에만 AAC 카드로 저장됩니다.
      </p>
    </div>
  )
}
