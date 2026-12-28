'use client'

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, Upload, RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { apiConfig, apiRequest } from '../../api/client'
import { guardianLiveApi, type LiveBoard } from '../../api/guardianLive'
import { useToast } from '../../components/ui/ToastProvider'
import styles from './GuardianCarePage.module.css'

function weekRanges(now: Date) {
  // Use fourteen completed local calendar days, so the two periods are equal.
  const today=new Date(now.getFullYear(),now.getMonth(),now.getDate())
  const recentStart=new Date(today.getFullYear(),today.getMonth(),today.getDate()-7)
  const previousStart=new Date(today.getFullYear(),today.getMonth(),today.getDate()-14)
  return {
    recent:{from:recentStart.toISOString(),to:new Date(today.getTime()-1000).toISOString()},
    previous:{from:previousStart.toISOString(),to:new Date(recentStart.getTime()-1000).toISOString()},
  }
}
const dateLabel=(value:string)=>new Date(value).toLocaleDateString('ko-KR',{month:'short',day:'numeric'})

export function WeeklyCommunicationPanel({userId}:{userId:number}){
  const [ranges,setRanges]=useState(()=>weekRanges(new Date()))
  useEffect(()=>{
    const timer=window.setInterval(()=>{
      const next=weekRanges(new Date())
      setRanges(current=>current.recent.from===next.recent.from?current:next)
    },60000)
    return ()=>window.clearInterval(timer)
  },[])
  const recent=useQuery({queryKey:['guardian-weekly-compare',userId,ranges.recent.from],queryFn:()=>guardianLiveApi.report(userId,ranges.recent.from,ranges.recent.to)})
  const previous=useQuery({queryKey:['guardian-weekly-compare',userId,ranges.previous.from],queryFn:()=>guardianLiveApi.report(userId,ranges.previous.from,ranges.previous.to)})
  const failed=recent.isError||previous.isError
  const ready=Boolean(recent.data&&previous.data&&!failed)
  const r=recent.data?.totalCardActions??0
  const p=previous.data?.totalCardActions??0
  const delta = r - p
  const deltaClass = delta > 0 ? styles.weekDeltaUp : delta < 0 ? styles.weekDeltaDown : styles.weekDeltaFlat
  const deltaLabel = delta > 0 ? `지난주보다 +${delta}회` : delta < 0 ? `지난주보다 ${delta}회` : '이전 7일과 동일'
  return <section className={styles.panel}>
    <div className={styles.panelHead}><div><span className={styles.eyebrow}>WEEKLY REVIEW</span><h2>주간 소통 비교</h2><p>오늘을 제외한 최근 7일과 그 이전 7일을 비교해요.</p></div>{ready ? <span className={`${styles.weekDelta} ${deltaClass}`}>{deltaLabel}</span> : <Link href="/settings/report">상세 리포트</Link>}</div>
    {failed?<div className={styles.empty}>통계 조회에 실패했어요. <button type="button" onClick={()=>{void recent.refetch();void previous.refetch()}}>다시 조회</button></div>:!ready?<p className={styles.empty}>기록을 불러오는 중이에요…</p>:<>
      <div className={styles.weekGrid}>
        <article><small>이전 7일 · {dateLabel(ranges.previous.from)} ~ {dateLabel(ranges.previous.to)}</small><strong>{p.toLocaleString()}회</strong><div className={styles.weekTrack}><i style={{width:`${p/Math.max(1,r,p)*100}%`}} /></div><span>긴급 기록 {previous.data?.emergencyCount??0}건</span></article>
        <article><small>최근 7일 · {dateLabel(ranges.recent.from)} ~ {dateLabel(ranges.recent.to)}</small><strong>{r.toLocaleString()}회</strong><div className={styles.weekTrack}><i style={{width:`${r/Math.max(1,r,p)*100}%`}} /></div><span>긴급 기록 {recent.data?.emergencyCount??0}건</span></article>
      </div>
      <p className={styles.weekFoot}>{r===0&&p===0?'두 기간 모두 카드 사용 기록이 없어요.':`카드 사용 횟수 차이: ${r-p>0?'+':''}${r-p}회`} · 사용 횟수는 의사소통 능력이나 발달을 평가하는 지표가 아니에요.</p>
      {recent.data?.topCards.length?<div className={styles.phrases}>{recent.data.topCards.map(item=><span key={String(item.id)}>{item.name} · {item.count}회</span>)}</div>:null}
    </>}
  </section>
}

type Backup = {format:'malmoa-text-board-v1'; exportedAt?:string; categories:Array<{name:string;color:string;icon:string|null}>;cards:Array<{category:string|null;text:string;ttsText:string|null;emergency:boolean;favorite:boolean}>}
function makeBackup(board:LiveBoard):Backup{
  const categories=[...board.categories].sort((a,b)=>a.displayOrder-b.displayOrder)
  const names=new Map(categories.map(c=>[String(c.id),c.name]))
  return {format:'malmoa-text-board-v1',exportedAt:new Date().toISOString(),
    categories:categories.map(c=>({name:c.name,color:c.color,icon:c.icon??null})),
    cards:[...board.cards].sort((a,b)=>a.displayOrder-b.displayOrder).map(c=>({category:names.get(String(c.categoryId))??null,text:c.text,ttsText:c.ttsText??null,emergency:c.emergency,favorite:c.favorite}))}
}
export function BoardBackupPanel({userId,board}:{userId:number;board?:LiveBoard}){
  const queryClient=useQueryClient()
  const {showToast}=useToast()
  const [draft,setDraft]=useState<Backup|null>(null)
  const [reading,setReading]=useState(false)
  const [result,setResult]=useState('')
  const restore=useMutation({
    mutationFn:(payload:Backup)=>apiRequest<{categoriesAdded:number;cardsAdded:number}>(`/api/v1/me/aac-users/${userId}/board/restore`,{method:'POST',body:payload}),
    onSuccess:data=>{
      setDraft(null)
      setResult(`카테고리 ${data.categoriesAdded}개, 카드 ${data.cardsAdded}개를 추가했어요. 기존 카드는 유지했어요.`)
      void queryClient.invalidateQueries({queryKey:['guardian-board',userId]})
      void queryClient.invalidateQueries({queryKey:['aac-ai-context',userId]})
      showToast('AAC 카드 복원이 완료됐어요.')
    },
    onError:error=>showToast(error.message,'error'),
  })
  async function download(){
    try{
      const fresh=await guardianLiveApi.board(userId)
      const payload=makeBackup(fresh)
      if(payload.categories.length>100||payload.cards.length>500)throw new Error('현재 백업은 카테고리 100개, 카드 500개까지 지원해요.')
      const json=JSON.stringify(payload,null,2)
      if(new Blob([json]).size>200000)throw new Error('백업 데이터가 지원 용량을 초과해요.')
      const url=URL.createObjectURL(new Blob([json],{type:'application/json'}))
      const a=document.createElement('a')
      a.href=url;a.download='malmoa-aac-'+new Date().toISOString().slice(0,10)+'.json'
      document.body.appendChild(a);a.click();a.remove()
      window.setTimeout(()=>URL.revokeObjectURL(url),1000)
      showToast('AAC 카드 백업을 다운로드했어요.')
    }catch(error){showToast(error instanceof Error?error.message:'백업에 실패했어요.','error')}
  }
  async function read(file:File){
    setReading(true);setDraft(null);setResult('')
    try{
      if(file.size>200000)throw new Error('200KB 이하의 말모아 백업 파일을 선택해 주세요.')
      const data=JSON.parse(await file.text()) as Backup
      if(!data||data.format!=='malmoa-text-board-v1'||!Array.isArray(data.categories)||!Array.isArray(data.cards)||data.categories.length>100||data.cards.length>500)throw new Error('말모아 카드 백업 파일을 선택해 주세요.')
      setDraft(data)
    }catch(error){showToast(error instanceof Error?error.message:'백업 파일을 읽지 못했어요.','error')}
    finally{setReading(false)}
  }
  return <section className={styles.panel}>
    <div className={styles.panelHead}><div><span className={styles.eyebrow}>BOARD BACKUP</span><h2>AAC 카드 백업·복원</h2><p>카드 문장, 카테고리, 색상, 아이콘, TTS 문구, 즐겨찾기를 JSON으로 보관해요.</p></div></div>
    <p className={styles.weekFoot}>사진 파일·사용 기록·개인정보는 백업 대상이 아니에요. 백업에는 개인적인 표현이 포함될 수 있으니 안전하게 보관해 주세요. 복원은 현재 사용자에게 없는 카드만 추가하며 기존 카드는 변경하지 않아요.</p>
    {apiConfig.useMockApi?<p className={styles.empty}>시연 모드에서는 백업·복원을 지원하지 않아요.</p>:<div className={styles.backupActions}>
      <button type="button" className={styles.addButton} disabled={!board||restore.isPending||reading} onClick={()=>void download()}><Download size={18}/> 카드 백업 다운로드</button>
      <label className={styles.backupUpload}><Upload size={18}/> 백업 파일 선택<input type="file" accept=".json,application/json" aria-label="AAC 카드 백업 파일 선택" disabled={reading||restore.isPending||!board} onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void read(file)}}/></label>
    </div>}
    {draft?<div className={styles.backupPreview}><strong>복원할 파일: 카테고리 {draft.categories.length}개 · 카드 {draft.cards.length}개</strong><p>현재 선택된 AAC 사용자에게만 추가돼요. 동일한 카테고리와 문장은 건너뛰어요.</p><div className={styles.backupActions}><button type="button" className={styles.addButton} disabled={restore.isPending||!board} onClick={()=>restore.mutate(draft)}>{restore.isPending?'복원 중…':'누락된 카드만 복원'}</button><button type="button" className={styles.refresh} disabled={restore.isPending} onClick={()=>setDraft(null)}>취소</button></div></div>:null}
    {result?<p role="status" className={styles.weekFoot}>{result}</p>:null}
  </section>
}
