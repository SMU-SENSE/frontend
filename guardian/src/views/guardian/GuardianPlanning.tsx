'use client'
import { AacSymbol } from '../../components/AacSymbol'
import { symbolColor } from '../../lib/witalk'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiRequest, apiConfig } from '../../api/client'
import type { LiveBoard } from '../../api/guardianLive'
import { useToast } from '../../components/ui/ToastProvider'
import styles from './GuardianCarePage.module.css'

type Day={usage:number;notes:number;alerts:number;routines?:number}
type Profile={likes:string;dislikes:string;communication:string;support:string}
type Goal={id:number;title:string;observation:string;status:'ACTIVE'|'REVIEWED'}
const base=(id:number)=>`/api/v1/me/aac-users/${id}/care-planning`
const kstDate=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10)
const fields:[keyof Profile,string,number][]=[['likes','좋아하는 것',300],['dislikes','불편해하는 것',300],['communication','선호하는 의사 표현 방법',500],['support','도움이 필요한 상황과 지원 방법',500]]
function Calendar({userId}:{userId:number}){
 const [month,setMonth]=useState(()=>kstDate().slice(0,7))
 const [selected,setSelected]=useState('')
 const query=useQuery({queryKey:['care-calendar',userId,month],queryFn:()=>apiRequest<Record<string,Day>>(base(userId)+'/calendar?month='+month),staleTime:30000})
 const [y,m]=month.split('-').map(Number)
 const offset=new Date(Date.UTC(y,m-1,1)).getUTCDay()
 const count=new Date(Date.UTC(y,m,0)).getUTCDate()
 const detail=selected?query.data?.[selected]:undefined
 function move(delta:number){setMonth(new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7));setSelected('')}
 return <section className={styles.panel}>
 <div className={styles.panelHead}><div><span className={styles.eyebrow}>ACTIVITY CALENDAR</span><h2>소통 활동 캘린더</h2><p>한국 시간 기준 카드 사용·일지·루틴·긴급 기록을 확인해요.</p></div></div>
 <div className={styles.calendarNav}><button type="button" onClick={()=>move(-1)} aria-label="이전 달">‹</button><strong>{y}년 {m}월</strong><button type="button" onClick={()=>move(1)} aria-label="다음 달">›</button></div>
 {query.isError?<p className={styles.empty}>기록을 불러오지 못했어요. <button type="button" onClick={()=>void query.refetch()}>다시 시도</button></p>:query.isLoading?<p className={styles.empty}>불러오는 중…</p>:<><div className={styles.calendarGrid}>
 {['일','월','화','수','목','금','토'].map(day=><span key={day}>{day}</span>)}
 {Array.from({length:offset},(_,i)=><div key={'blank'+i}/>)}
 {Array.from({length:count},(_,i)=>{const day=month+'-'+String(i+1).padStart(2,'0');const data=query.data?.[day];return <button type="button" key={day} aria-pressed={selected===day} aria-label={`${m}월 ${i+1}일${data?` 소통 ${data.usage} 루틴 ${data.routines??0} 일지 ${data.notes}`:''}`} onClick={()=>setSelected(day)} className={day===selected?styles.calendarSelected:''}><strong>{i+1}</strong><div className={styles.calDots} aria-hidden="true">{data?.usage?<i className={styles.calDotUsage}/>:null}{data?.routines?<i className={styles.calDotRoutine}/>:null}{data?.notes?<i className={styles.calDotNote}/>:null}{data?.alerts?<i className={styles.calDotAlert}/>:null}</div></button>})}
 </div>
 <div className={styles.calLegend} aria-hidden="true"><span><i className={styles.calDotUsage}/> 카드 사용</span><span><i className={styles.calDotRoutine}/> 루틴 기록</span><span><i className={styles.calDotNote}/> 소통 일지</span><span><i className={styles.calDotAlert}/> 긴급 기록</span></div>
 {selected?<div className={styles.calDetailCard} role="status"><strong>{selected}</strong><div className={styles.calDetailMetrics}><span>카드 사용 {detail?.usage??0}회</span><span>루틴 {detail?.routines??0}건</span><span>일지 {detail?.notes??0}건</span><span>긴급 {detail?.alerts??0}건</span></div></div>:<p className={styles.weekFoot}>날짜를 선택하면 해당 날짜의 기록 수를 자세히 볼 수 있어요.</p>}</>}
 </section>
}
function CareProfile({userId}:{userId:number}){
 const qc=useQueryClient();const {showToast}=useToast()
 const key=['care-profile',userId]
 const query=useQuery({queryKey:key,queryFn:()=>apiRequest<Profile>(base(userId)+'/profile')})
 const [draft,setDraft]=useState<Profile|null>(null)
 const save=useMutation({mutationFn:(p:Profile)=>apiRequest<Profile>(base(userId)+'/profile',{method:'PUT',body:p}),onSuccess:p=>{qc.setQueryData(key,p);setDraft(null);showToast('맞춤 소통 프로필을 저장했어요.')},onError:e=>showToast(e.message,'error')})
 const values=draft??query.data
 return <section className={styles.panel}><div className={styles.panelHead}><div><span className={styles.eyebrow}>COMMUNICATION PROFILE</span><h2>개인 맞춤 소통 프로필</h2><p>사용자의 선호와 의사 표현을 존중하기 위한 보호자 기록이에요.</p></div></div>
 {query.isError?<p className={styles.empty}>프로필 조회 실패 <button type="button" onClick={()=>void query.refetch()}>다시 시도</button></p>:!values?<p className={styles.empty}>불러오는 중…</p>:<form className={styles.noteForm} onSubmit={e=>{e.preventDefault();save.mutate(values)}}>
 {fields.map(([key,label,max])=><label className={styles.planningLabel} key={key}>{label}<textarea rows={2} maxLength={max} value={values[key]} disabled={save.isPending} onChange={e=>setDraft({...values,[key]:e.target.value})}/></label>)}
 <button type="submit" disabled={!draft||save.isPending}>{save.isPending?'저장 중…':'프로필 저장'}</button></form>}</section>
}
function GoalRow({userId,goal}:{userId:number;goal:Goal}){
 const qc=useQueryClient();const {showToast}=useToast();const [draft,setDraft]=useState<string|null>(null)
 const update=useMutation({mutationFn:(status:Goal['status'])=>apiRequest(base(userId)+'/goals/'+goal.id,{method:'PATCH',body:{status,observation:draft??goal.observation}}),onSuccess:()=>{setDraft(null);void qc.invalidateQueries({queryKey:['care-goals',userId]});showToast('목표 기록을 저장했어요.')},onError:e=>showToast(e.message,'error')})
 const del=useMutation({mutationFn:()=>apiRequest(base(userId)+'/goals/'+goal.id,{method:'DELETE'}),onSuccess:()=>{void qc.invalidateQueries({queryKey:['care-goals',userId]});showToast('목표를 삭제했어요.')},onError:e=>showToast(e.message,'error')})
 return <article className={styles.goalRow}><strong>{goal.title}</strong><small>{goal.status==='ACTIVE'?'함께 시도 중':'함께 돌아봄'}</small><textarea aria-label={goal.title+' 관찰 기록'} rows={2} maxLength={500} placeholder="어떤 상황에서 표현을 시도했는지 기록해요." value={draft??goal.observation} disabled={update.isPending||del.isPending} onChange={e=>setDraft(e.target.value)}/><div className={styles.backupActions}><button type="button" className={styles.refresh} disabled={update.isPending||del.isPending||draft===null} onClick={()=>update.mutate(goal.status)}>기록 저장</button><button type="button" className={styles.refresh} disabled={update.isPending||del.isPending} onClick={()=>update.mutate(goal.status==='ACTIVE'?'REVIEWED':'ACTIVE')}>{goal.status==='ACTIVE'?'함께 돌아봄 표시':'다시 시도 중'}</button><button type="button" className={styles.refresh} disabled={update.isPending||del.isPending} onClick={()=>{if(window.confirm('이 목표와 관찰 기록을 삭제할까요?'))del.mutate()}}>삭제</button></div></article>
}
function Goals({userId}:{userId:number}){
 const qc=useQueryClient();const {showToast}=useToast();const [title,setTitle]=useState('')
 const query=useQuery({queryKey:['care-goals',userId],queryFn:()=>apiRequest<Goal[]>(base(userId)+'/goals')})
 const add=useMutation({mutationFn:()=>apiRequest(base(userId)+'/goals',{method:'POST',body:{title}}),onSuccess:()=>{setTitle('');void qc.invalidateQueries({queryKey:['care-goals',userId]});showToast('소통 목표를 등록했어요.')},onError:e=>showToast(e.message,'error')})
 return <section className={styles.panel}><div className={styles.panelHead}><div><span className={styles.eyebrow}>SHARED GOALS</span><h2>개인별 소통 목표</h2><p>사용자와 함께 시도할 표현을 정하고 관찰을 기록해요. 횟수나 점수로 능력을 평가하지 않아요.</p></div></div>
 <form className={styles.goalForm} onSubmit={e=>{e.preventDefault();if(title.trim())add.mutate()}}><input aria-label="새 소통 목표" placeholder="예: 쉬고 싶다는 표현을 함께 사용하기" maxLength={100} value={title} onChange={e=>setTitle(e.target.value)} disabled={add.isPending}/><button type="submit" className={styles.addButton} disabled={!title.trim()||add.isPending||query.isError}>추가</button></form>
 {query.isError?<p className={styles.empty}>목표 조회 실패 <button type="button" onClick={()=>void query.refetch()}>다시 시도</button></p>:query.isLoading?<p className={styles.empty}>불러오는 중…</p>:query.data?.length?query.data.map(g=><GoalRow key={g.id} userId={userId} goal={g}/>):<p className={styles.empty}>아직 등록한 목표가 없어요.</p>}
 </section>
}
export function GuardianPlanningPanel({userId}:{userId:number}){
 if(apiConfig.useMockApi)return null
 return <><Calendar userId={userId}/><div className={styles.twoColumns}><CareProfile userId={userId}/><Goals userId={userId}/></div></>
}
export function GuardianBoardPreview({board}:{board?:LiveBoard}){
 const [category,setCategory]=useState('all');const [page,setPage]=useState(0)
 const cols=board?.gridSize==='GRID_2X2'?2:board?.gridSize==='GRID_4X4'?4:3
 const cards=(board?.cards??[]).filter(c=>category==='all'||String(c.categoryId)===category).sort((a,b)=>a.displayOrder-b.displayOrder)
 const pages=Math.max(1,Math.ceil(cards.length/(cols*cols)));const current=Math.min(page,pages-1)
 const colors=['#F4C8A8','#A9DDBB','#B9D2F3','#E3C4EF','#F6D991','#BFD5C8','#F2B8BE']
 return <section className={styles.panel}><div className={styles.panelHead}><div><span className={styles.eyebrow}>BOARD PREVIEW</span><h2>사용자 화면 미리보기</h2><p>현재 서버에 저장된 카드와 격자 설정을 읽기 전용으로 미리 확인해요. 실제 앱 디자인 및 동기화 완료 여부와는 다를 수 있어요.</p></div></div>
 {!board?<p className={styles.empty}>AAC 판을 불러오는 중이거나 조회할 수 없어요.</p>:<><div className={styles.previewPills} role="tablist" aria-label="미리보기 카테고리 선택"><button type="button" role="tab" aria-selected={category==='all'} className={category==='all'?styles.previewPillActive:''} onClick={()=>{setCategory('all');setPage(0)}}>전체</button>{board.categories.map(c=><button key={c.id} type="button" role="tab" aria-selected={category===String(c.id)} className={category===String(c.id)?styles.previewPillActive:''} onClick={()=>{setCategory(String(c.id));setPage(0)}}>{c.icon?`${c.icon} `:''}{c.name}</button>)}</div><div className={styles.calendarNav}><small>{cols}×{cols} 격자</small><small>서버 버전 v{board.version}</small></div>
 <div className={styles.previewGrid} style={{gridTemplateColumns:`repeat(${cols},minmax(0,1fr))`}}>{cards.slice(current*cols*cols,(current+1)*cols*cols).map((card,i)=>{const cat=board.categories.find(c=>String(c.id)===String(card.categoryId));return <div key={card.id} style={{borderColor:cat?.color||symbolColor(cat?.name)||colors[i%colors.length]}}>{card.imageUrl?<img src={card.imageUrl} alt="" loading="lazy"/>:<AacSymbol label={card.text} size={46}/>}<strong>{card.text}</strong></div>})}</div>
 {!cards.length?<p className={styles.empty}>이 카테고리에 카드가 없어요.</p>:null}<div className={styles.calendarNav}><button type="button" disabled={current===0} onClick={()=>setPage(current-1)}>이전</button><small>{current+1} / {pages}</small><button type="button" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>다음</button></div></>}
 </section>
}
