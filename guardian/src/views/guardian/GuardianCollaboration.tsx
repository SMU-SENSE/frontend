'use client'
import { useState } from 'react'
import { useQuery,useMutation,useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { apiRequest,apiConfig } from '../../api/client'
import { guardianLiveApi,type LiveBoard } from '../../api/guardianLive'
import { useToast } from '../../components/ui/ToastProvider'
import styles from './GuardianCarePage.module.css'
type Role='VIEWER'|'EDITOR'
type Invite={id:number;role:Role;state:'INVITED'|'PENDING'|'ACTIVE';expiresAt:number;claimantName:string|null;claimantEmail:string|null}
const owner=(id:number)=>`/api/v1/me/aac-users/${id}/collaboration`
const shared='/api/v1/me/shared-boards'
const roleName=(r:Role)=>r==='EDITOR'?'카드 추가 가능':'열람만 가능'
function Recommend({userId,board,recent}:{userId:number;board?:LiveBoard;recent:string[]}){
 const qc=useQueryClient();const {showToast}=useToast()
 const [context,setContext]=useState('');const [consent,setConsent]=useState(false);const [phrases,setPhrases]=useState<string[]>([]);const [error,setError]=useState('');const [cat,setCat]=useState('')
 const generate=useMutation({mutationFn:()=>apiRequest<{suggestions:string[];error:string|null}>(owner(userId)+'/recommend',{method:'POST',body:{context,consent}}),onSuccess:r=>{setPhrases(r.suggestions);setError(r.error??'');setConsent(false)},onError:e=>{setError(e.message);setConsent(false)}})
 const add=useMutation({mutationFn:async(phrase:string)=>{
   const current=await guardianLiveApi.board(userId)
   const category=current.categories.find(c=>String(c.id)===cat)
   if(!category)throw new Error('카테고리를 선택해 주세요.')
   if(current.cards.some(c=>c.text.trim()===phrase.trim()))throw new Error('이미 등록된 표현이에요.')
   return guardianLiveApi.createCard(userId,{categoryId:category.id,text:phrase,ttsText:phrase,displayOrder:Math.max(-1,...current.cards.map(c=>c.displayOrder))+1})
 },onSuccess:(_r,phrase)=>{setPhrases(p=>p.filter(x=>x!==phrase));void qc.invalidateQueries({queryKey:['guardian-board',userId]});void qc.invalidateQueries({queryKey:['care-history',userId]});showToast('표현을 AAC 판에 추가했어요.')},onError:e=>showToast(e.message,'error')})
 return <section className={styles.panel}><div className={styles.panelHead}><div><span className={styles.eyebrow}>AI EXPRESSIONS</span><h2>AI 맞춤 카드 추천</h2><p>상황에 맞는 표현을 추천받고 보호자가 확인한 카드만 추가해요.</p></div></div>
 <form className={styles.noteForm} onSubmit={e=>{e.preventDefault();setError('');setPhrases([]);generate.mutate()}}>
 <label htmlFor="ai-care-context">AI에 전달할 상황 (개인 식별정보나 건강정보 제외)</label><textarea id="ai-care-context" rows={3} maxLength={800} placeholder="예: 식사 시간에 더 먹고 싶은지, 그만 먹고 싶은지 표현할 카드가 필요해요." value={context} disabled={generate.isPending} onChange={e=>{setContext(e.target.value);setConsent(false)}}/>
 {recent.length?<><small>필요한 최근 사용 표현만 직접 선택해 입력란에 추가할 수 있어요.</small><div className={styles.aiChipRow}>{Array.from(new Set(recent)).slice(0,8).map(p=><button key={p} type="button" className={styles.aiChip} disabled={generate.isPending} onClick={()=>{setContext(v=>(v+'\n최근 표현: '+p).slice(0,800));setConsent(false)}}>{p}</button>)}</div></>:null}
 <label className={styles.consentLabel}><input type="checkbox" checked={consent} disabled={generate.isPending} onChange={e=>setConsent(e.target.checked)}/> 위 입력 문구를 Cloudflare Workers AI에 전달하는 데 동의해요. 일지·프로필은 자동 전송하지 않아요.</label>
 <button type="submit" disabled={!context.trim()||!consent||generate.isPending}>{generate.isPending?'추천 생성 중…':'AI 추천받기'}</button><small>계정당 하루 5회, 서비스 전체 하루 30회까지 요청할 수 있어요.</small></form>
 {error?<p role="status" className={styles.weekFoot}>{error}</p>:null}
 {phrases.length?<><div className={styles.calendarNav}><label>추가할 카테고리 <select value={cat} onChange={e=>setCat(e.target.value)}><option value="">선택</option>{board?.categories.map(c=><option key={c.id} value={String(c.id)}>{c.name}</option>)}</select></label></div><div className={styles.managementList}>{phrases.map(p=><article key={p}><strong>{p}</strong><button className={styles.refresh} type="button" disabled={!cat||add.isPending} onClick={()=>add.mutate(p)}>추가</button></article>)}</div><p className={styles.weekFoot}>AI 후보는 참고용이에요. 사용자 의사와 상황에 맞는 표현인지 확인해 주세요.</p></>:null}
 </section>
}
function OwnerShares({userId}:{userId:number}){
 const qc=useQueryClient();const {showToast}=useToast();const [role,setRole]=useState<Role>('VIEWER');const [code,setCode]=useState('')
 const key=['owner-shares',userId]
 const query=useQuery({queryKey:key,queryFn:()=>apiRequest<Invite[]>(owner(userId)+'/shares'),refetchInterval:15000})
 const create=useMutation({mutationFn:()=>apiRequest<{code:string;expiresAt:number}>(owner(userId)+'/shares',{method:'POST',body:{role}}),onSuccess:r=>{setCode(r.code);void qc.invalidateQueries({queryKey:key});showToast('초대 코드를 만들었어요.')},onError:e=>showToast(e.message,'error')})
 const change=useMutation({mutationFn:(v:{id:number;action:'APPROVE'|'REVOKE'})=>apiRequest(owner(userId)+'/shares/'+v.id,{method:'PATCH',body:{action:v.action}}),onSuccess:()=>{setCode('');void qc.invalidateQueries({queryKey:key});showToast('공유 권한이 변경됐어요.')},onError:e=>showToast(e.message,'error')})
 return <section className={styles.panel}><div className={styles.panelHead}><div><span className={styles.eyebrow}>CO-GUARDIANS</span><h2>공동 보호자 관리</h2><p>가족·교사 등에게 AAC 카드 텍스트의 열람 또는 추가 권한을 줄 수 있어요.</p></div><Link href="/settings/shared-care">공유받은 판</Link></div>
 <div className={styles.calendarNav}><label>초대 권한 <select value={role} onChange={e=>setRole(e.target.value as Role)}><option value="VIEWER">열람만</option><option value="EDITOR">열람 및 카드 추가</option></select></label><button type="button" disabled={create.isPending} onClick={()=>create.mutate()}>초대 코드 생성</button></div>
 {code?<div className={styles.backupPreview}><strong>초대 코드 (7일간 유효)</strong><p className={styles.inviteCode}>{code}</p><p>상대에게 코드를 직접 전달하고, 요청 계정이 맞는지 확인한 뒤 승인해 주세요.</p><button type="button" className={styles.refresh} onClick={()=>{void navigator.clipboard.writeText(code).then(()=>showToast('복사했어요.')).catch(()=>showToast('코드를 직접 복사해 주세요.','error'))}}>코드 복사</button></div>:null}
 <p className={styles.weekFoot}>공유되는 것은 사용자 이름과 카드 문구·TTS·카테고리뿐이에요. 위치, 일지, 건강정보, 연락처, 사진은 공유되지 않아요.</p>
 {query.isError?<p className={styles.empty}>공유 목록을 불러오지 못했어요.</p>:query.isLoading?<p className={styles.empty}>불러오는 중…</p>:query.data?.length?<div className={styles.managementList}>{query.data.map(i=><article key={i.id}><div><strong>{i.claimantName||'아직 수락하지 않은 초대'}</strong>{i.claimantEmail?<small>{i.claimantEmail}</small>:null}<small>{roleName(i.role)} · {i.state==='ACTIVE'?'승인됨':i.state==='PENDING'?'승인 대기':'코드 발급'}</small></div><div>{i.state==='PENDING'?<button type="button" className={styles.refresh} disabled={change.isPending} onClick={()=>{if(window.confirm('이 계정에 선택된 권한을 부여할까요?'))change.mutate({id:i.id,action:'APPROVE'})}}>승인</button>:null}<button type="button" className={styles.refresh} disabled={change.isPending} onClick={()=>{if(window.confirm('공유를 취소할까요?'))change.mutate({id:i.id,action:'REVOKE'})}}>취소</button></div></article>)}</div>:<p className={styles.empty}>등록된 공동 보호자가 없어요.</p>}
 </section>
}
export function GuardianCollaborationPanel({userId,board,recent}:{userId:number;board?:LiveBoard;recent:string[]}){
 if(apiConfig.useMockApi)return null
 return <div className={styles.twoColumns}><Recommend userId={userId} board={board} recent={recent}/><OwnerShares userId={userId}/></div>
}
type SharedItem={id:number;name:string|null;role:Role;state:'PENDING'|'ACTIVE'}
type SharedBoard={grant:{id:number;role:Role;name:string};categories:Array<{id:number;name:string}>;cards:Array<{id:number;categoryId:number|null;text:string;ttsText:string|null}>}
function SharedBoardView({id}:{id:number}){
 const qc=useQueryClient();const {showToast}=useToast();const [phrase,setPhrase]=useState('');const [category,setCategory]=useState('')
 const query=useQuery({queryKey:['shared-board',id],queryFn:()=>apiRequest<SharedBoard>(shared+'/'+id),refetchInterval:10000,retry:false})
 const add=useMutation({mutationFn:()=>apiRequest(shared+'/'+id+'/cards',{method:'POST',body:{categoryId:Number(category),text:phrase}}),onSuccess:()=>{setPhrase('');void qc.invalidateQueries({queryKey:['shared-board',id]});showToast('카드를 추가했어요.')},onError:e=>{void query.refetch();showToast(e.message,'error')}})
 if(query.isError)return <section className={styles.panel}><p className={styles.empty}>공유 권한이 없거나 AAC 판을 불러오지 못했어요.</p></section>
 if(!query.data)return <section className={styles.panel}><p className={styles.empty}>불러오는 중…</p></section>
 const b=query.data
 return <section className={styles.panel}><div className={styles.panelHead}><div><h2>{b.grant.name}님의 AAC 판</h2><p>{roleName(b.grant.role)} · 카드 문구만 공유돼요.</p></div></div>
 {b.grant.role==='EDITOR'?<form className={styles.noteForm} onSubmit={e=>{e.preventDefault();if(phrase.trim()&&category)add.mutate()}}><label>카테고리 <select value={category} onChange={e=>setCategory(e.target.value)}><option value="">선택</option>{b.categories.map(c=><option key={c.id} value={String(c.id)}>{c.name}</option>)}</select></label><textarea aria-label="새 카드 문구" rows={2} maxLength={80} value={phrase} onChange={e=>setPhrase(e.target.value)}/><button type="submit" disabled={!phrase.trim()||!category||add.isPending}>카드 추가</button></form>:null}
 <div className={styles.managementList}>{b.cards.map(c=><article key={c.id}><div><strong>{c.text}</strong><small>{b.categories.find(x=>x.id===c.categoryId)?.name??'미분류'}</small>{c.ttsText&&c.ttsText!==c.text?<small>{c.ttsText}</small>:null}</div></article>)}</div>{!b.cards.length?<p className={styles.empty}>등록된 카드가 없어요.</p>:null}</section>
}
export function SharedCarePage(){
 const qc=useQueryClient();const {showToast}=useToast();const [code,setCode]=useState('');const [selected,setSelected]=useState<number|null>(null)
 const query=useQuery({queryKey:['shared-boards'],queryFn:()=>apiRequest<SharedItem[]>(shared),refetchInterval:10000,enabled:!apiConfig.useMockApi})
 const claim=useMutation({mutationFn:()=>apiRequest(shared+'/claim',{method:'POST',body:{code:code.trim()}}),onSuccess:()=>{setCode('');void qc.invalidateQueries({queryKey:['shared-boards']});showToast('승인 요청을 보냈어요. 주 보호자의 승인을 기다려 주세요.')},onError:e=>showToast(e.message,'error')})
 return <div className={`gp-subpage ${styles.page}`}><header className={styles.title}><Link href="/settings/care" aria-label="소통 센터로 돌아가기">‹</Link><div><span>CO-GUARDIANS</span><h1>공유받은 AAC 판</h1><p>주 보호자가 승인한 AAC 카드만 열람할 수 있어요.</p></div></header>
 {apiConfig.useMockApi?<p>시연 모드에서는 공동 보호자 연결을 지원하지 않아요.</p>:<><section className={styles.panel}><h2>초대 수락</h2><form className={styles.goalForm} onSubmit={e=>{e.preventDefault();claim.mutate()}}><input aria-label="초대 코드" placeholder="32자리 초대 코드" maxLength={32} value={code} onChange={e=>setCode(e.target.value)}/><button className={styles.addButton} type="submit" disabled={claim.isPending||!/^[a-fA-F0-9]{32}$/.test(code.trim())}>요청</button></form>
 {query.isError?<p className={styles.empty}>공유 목록 조회 실패</p>:query.isLoading?<p className={styles.empty}>불러오는 중…</p>:query.data?.length?<div className={styles.managementList}>{query.data.map(i=><article key={i.id}><strong>{i.name||'승인 대기 중'}</strong>{i.state==='ACTIVE'?<button type="button" className={styles.refresh} onClick={()=>setSelected(i.id)}>{roleName(i.role)} · 열기</button>:<small>주 보호자 승인 필요</small>}</article>)}</div>:<p className={styles.empty}>공유받은 판이 없어요.</p>}</section>
 {selected!==null&&!query.isError&&query.data?.some(i=>i.id===selected&&i.state==='ACTIVE')?<SharedBoardView key={selected} id={selected}/>:null}</>}
 </div>
}
