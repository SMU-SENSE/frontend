/** Shared, deterministic scheduling and suggestion rules. No AI or health inference. */
export const ROUTINE_DAYS = ['SUNDAY','MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY'] as const
export const DAY_LABELS = ['일','월','화','수','목','금','토'] as const
export const ROUTINE_TIMEZONE = 'Asia/Seoul'
export const MAX_ROUTINE_CARDS = 12
export const ROUTINE_STATUSES = ['TRIED','CHANGED','RESTED'] as const
export type RoutineStatus = typeof ROUTINE_STATUSES[number]
export const STATUS_LABELS: Record<RoutineStatus,string> = {
  TRIED: '함께 시도함', CHANGED: '다른 활동으로 바꿈', RESTED: '쉬어감',
}
type RoutineLike = { id: number|string; title: string; message: string; timeOfDay: string; daysOfWeek: string[]; timezone: string; enabled: boolean }
type CardLike = { id: number|string; text: string; categoryId: number|string; favorite: boolean; displayOrder: number }
type CategoryLike = {id:number|string;name:string}
export function koreaDate(now = new Date()) {
  return new Date(now.getTime() + 9*3600000).toISOString().slice(0,10)
}
export function validDate(value: unknown): value is string {
  if(typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value<'2000-01-01' || value>'2100-12-31')return false
  const date=new Date(value+'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value
}
export function shiftDate(value: string, delta: number) {
  if(!validDate(value))return value
  const date=new Date(value+'T00:00:00Z')
  date.setUTCDate(date.getUTCDate()+delta)
  const result=date.toISOString().slice(0,10)
  return validDate(result)?result:value
}
export function validTime(value: unknown): value is string {
  return typeof value==='string' && /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)
}
export function routinesOnDate<T extends RoutineLike>(routines: T[], date: string): T[] {
  if(!validDate(date))return []
  const weekday=ROUTINE_DAYS[new Date(date+'T00:00:00Z').getUTCDay()]
  return routines.filter(r=>r.enabled && r.timezone===ROUTINE_TIMEZONE && validTime(r.timeOfDay) && Array.isArray(r.daysOfWeek) && r.daysOfWeek.includes(weekday))
    .sort((a,b)=>a.timeOfDay.localeCompare(b.timeOfDay)||String(a.id).localeCompare(String(b.id),'en',{numeric:true}))
}
export function normalizeExpression(text: string) {
  return text.normalize('NFC').toLocaleLowerCase('ko-KR').replace(new RegExp('[\\s\\p{P}\\p{S}]','gu'),'')
}
export type Suggestion<T> = {card:T;reason:string;usageCount:number}
export function suggestRoutineCards<T extends CardLike>(routine: Pick<RoutineLike,'title'|'message'>,cards:T[],categories:CategoryLike[],usage:Record<string,number>,linked:ReadonlyArray<number|string>,limit=6):Suggestion<T>[] {
  const title=normalizeExpression(routine.title),message=normalizeExpression(routine.message)
  const selected=new Set(linked.map(String))
  const categoryNames=new Map(categories.map(c=>[String(c.id),normalizeExpression(c.name)]))
  return cards.flatMap(card=>{
    const key=String(card.id),text=normalizeExpression(card.text),category=categoryNames.get(String(card.categoryId))??''
    if(selected.has(key)||!text)return []
    const count=Math.max(0,usage[key]??0)
    let score=0,reason=''
    if(text===message||text===title){score=100;reason='루틴 문장 일치'}
    else if(text.length>=2&&(message.includes(text)||title.includes(text)||(message.length>=2&&text.includes(message))||(title.length>=2&&text.includes(title)))){score=70;reason='표현 일부 일치'}
    else if(category.length>=2&&(title.includes(category)||message.includes(category))){score=40;reason='관련 카테고리'}
    else if(count>0){score=10;reason='최근 30일 사용 기록'}
    else if(card.favorite){score=5;reason='즐겨찾기'}
    if(!score)return []
    return [{card,reason,usageCount:count,score}]
  }).sort((a,b)=>b.score-a.score||b.usageCount-a.usageCount||Number(b.card.favorite)-Number(a.card.favorite)||a.card.displayOrder-b.card.displayOrder||String(a.card.id).localeCompare(String(b.card.id)))
    .slice(0,limit).map(({card,reason,usageCount})=>({card,reason,usageCount}))
}

export type ValidatedRoutineInput={title:string;message:string;timeOfDay:string;daysOfWeek:string[];timezone:string;enabled:boolean}
/** Keep the existing routine request shape while rejecting malformed values. */
export function parseRoutineInput(input:unknown):ValidatedRoutineInput|null {
  if(!input||typeof input!=='object'||Array.isArray(input))return null
  const data=input as Record<string,unknown>
  const title=typeof data.title==='string'?data.title.trim():''
  const message=typeof data.message==='string'?data.message.trim():''
  const time=data.timeOfDay??'09:00'
  const days=data.daysOfWeek??[]
  const timezone=data.timezone??ROUTINE_TIMEZONE
  const enabled=data.enabled??true
  if(!title||title.length>100||message.length>300||!validTime(time)||!Array.isArray(days)||days.length>7||
    days.some(day=>typeof day!=='string'||!ROUTINE_DAYS.includes(day as typeof ROUTINE_DAYS[number]))||
    new Set(days).size!==days.length||typeof timezone!=='string'||timezone.length>80||typeof enabled!=='boolean'||
    (data.message!==undefined&&typeof data.message!=='string'))return null
  try { new Intl.DateTimeFormat('en',{timeZone:timezone}).format(0) }catch{return null}
  return {title,message,timeOfDay:time.length===5?time+':00':time,daysOfWeek:days,timezone,enabled}
}
