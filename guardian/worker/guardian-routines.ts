import type { Hono } from 'hono'
import { assertCsrf, HttpError, jsonBody, ok, requireSession, userOwned, type AppContext, type Env } from './common'
import { koreaDate, shiftDate, validDate, routinesOnDate, MAX_ROUTINE_CARDS, ROUTINE_STATUSES, type RoutineStatus } from '../src/lib/routinePlanner'

const root='/api/v1/me/aac-users/:userId/care-planning/routines'
type RoutineRow={id:number;title:string;message:string;time_of_day:string;days_of_week:string;timezone:string;enabled:number}
type LinkRow={routineId:number;cardId:number}
type RecordRow={id:number;routineId:number|null;date:string;title:string;timeOfDay:string;status:RoutineStatus;note:string;updatedAt:string}
function routineRow(row:RoutineRow) {
  let days:unknown
  try{days=JSON.parse(row.days_of_week)}catch{days=[]}
  return {id:row.id,title:row.title,message:row.message,timeOfDay:row.time_of_day,timezone:row.timezone,enabled:!!row.enabled,daysOfWeek:Array.isArray(days)?days.filter((day):day is string=>typeof day==='string'):[]}
}
async function owned(c:AppContext,write=false){
  const session=await requireSession(c)
  if(write)await assertCsrf(c,session)
  const userId=Number(c.req.param('userId'))
  await userOwned(c,userId,session.account_id)
  c.header('Cache-Control','private, no-store')
  return userId
}
function positiveId(value:unknown){
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<=0)throw new HttpError(400,'번호를 확인해 주세요.')
  return value
}
async function getRoutine(c:AppContext,userId:number,id:number){
  const row=await c.env.DB.prepare('SELECT id,title,message,time_of_day,days_of_week,timezone,enabled FROM routines WHERE id=? AND user_id=?').bind(id,userId).first<RoutineRow>()
  if(!row)throw new HttpError(404,'루틴을 찾을 수 없어요.','NOT_FOUND')
  return routineRow(row)
}
const linksSql='SELECT routine_id AS routineId,card_id AS cardId FROM guardian_routine_cards WHERE user_id=? ORDER BY routine_id,position'
const recordsSql='SELECT id,routine_id AS routineId,activity_date AS date,title,time_of_day AS timeOfDay,status,note,updated_at AS updatedAt FROM guardian_routine_records WHERE user_id=? AND activity_date=? ORDER BY time_of_day,id'
export async function deviceRoutineDay(c:AppContext,userId:number,date=koreaDate()){
  const [routines,links]=await Promise.all([
    c.env.DB.prepare('SELECT id,title,message,time_of_day,days_of_week,timezone,enabled FROM routines WHERE user_id=? AND enabled=1').bind(userId).all<RoutineRow>(),
    c.env.DB.prepare(linksSql).bind(userId).all<LinkRow>(),
  ])
  const cardIds=new Map<number,number[]>()
  for(const link of links.results){const ids=cardIds.get(link.routineId)??[];ids.push(link.cardId);cardIds.set(link.routineId,ids)}
  return {date,timezone:'Asia/Seoul',routines:routinesOnDate(routines.results.map(routineRow),date).map(r=>({id:r.id,title:r.title,message:r.message,timeOfDay:r.timeOfDay,cardIds:cardIds.get(r.id)??[]}))}
}
export function registerGuardianRoutines(app:Hono<{Bindings:Env}>){
  app.get(root,async c=>{
    const userId=await owned(c)
    const date=c.req.query('date')??koreaDate()
    if(!validDate(date))throw new HttpError(400,'날짜를 확인해 주세요.')
    const [links,records,usage]=await Promise.all([
      c.env.DB.prepare(linksSql).bind(userId).all<LinkRow>(),
      c.env.DB.prepare(recordsSql).bind(userId,date).all<RecordRow>(),
      c.env.DB.prepare(`SELECT u.card_id AS cardId, COUNT(*) AS count FROM usage_logs u
        JOIN board_cards b ON b.id=u.card_id AND b.user_id=u.user_id
        WHERE u.user_id=? AND u.action IN ('SELECT','SPEAK') AND u.occurred_at>=datetime('now','-30 days')
        AND datetime(u.occurred_at)<=datetime('now') GROUP BY u.card_id ORDER BY count DESC,u.card_id LIMIT 500`).bind(userId).all<{cardId:number;count:number}>(),
    ])
    return ok(c,{date,links:links.results,records:records.results,usage:usage.results})
  })
  app.get(root+'/summary',async c=>{
    const userId=await owned(c)
    const rawDays=c.req.query('days')
    const days=rawDays===undefined||rawDays===''?14:Number(rawDays)
    if(!Number.isInteger(days)||days<7||days>30)throw new HttpError(400,'조회 기간은 7~30일 사이의 정수여야 해요.','VALIDATION_FAILED')
    const today=koreaDate()
    const startDate=shiftDate(today,-(days-1))
    const endExclusive=shiftDate(today,1)
    const [usageRows,recordRows,activeRow,linkedRow]=await Promise.all([
      c.env.DB.prepare(
        `SELECT date(occurred_at,'+9 hours') AS day, COUNT(*) AS count
         FROM usage_logs
         WHERE user_id=? AND datetime(occurred_at)>=datetime(?,'-9 hours')
           AND datetime(occurred_at)<datetime(?,'-9 hours')
         GROUP BY day`,
      ).bind(userId,startDate,endExclusive).all<{day:string;count:number}>(),
      c.env.DB.prepare(
        `SELECT activity_date AS day, status, COUNT(*) AS count
         FROM guardian_routine_records
         WHERE user_id=? AND activity_date>=? AND activity_date<=?
         GROUP BY activity_date, status`,
      ).bind(userId,startDate,today).all<{day:string;status:RoutineStatus;count:number}>(),
      c.env.DB.prepare('SELECT COUNT(*) AS count FROM routines WHERE user_id=? AND enabled=1').bind(userId).first<{count:number}>(),
      c.env.DB.prepare('SELECT COUNT(*) AS count FROM guardian_routine_cards WHERE user_id=?').bind(userId).first<{count:number}>(),
    ])
    const usageMap=new Map(usageRows.results.map(r=>[r.day,Number(r.count)]))
    const recMap=new Map<string,{tried:number;changed:number;rested:number}>()
    for(const row of recordRows.results){
      const entry=recMap.get(row.day)??{tried:0,changed:0,rested:0}
      const count=Number(row.count)
      if(row.status==='TRIED')entry.tried+=count
      else if(row.status==='CHANGED')entry.changed+=count
      else if(row.status==='RESTED')entry.rested+=count
      recMap.set(row.day,entry)
    }
    const series:Array<{date:string;usageCount:number;tried:number;changed:number;rested:number}>=[]
    let usageTotal=0,tried=0,changed=0,rested=0
    for(let i=0;i<days;i++){
      const d=shiftDate(startDate,i)
      const u=usageMap.get(d)??0
      const rec=recMap.get(d)??{tried:0,changed:0,rested:0}
      usageTotal+=u;tried+=rec.tried;changed+=rec.changed;rested+=rec.rested
      series.push({date:d,usageCount:u,tried:rec.tried,changed:rec.changed,rested:rec.rested})
    }
    return ok(c,{
      days:series,
      totals:{
        usageTotal,
        tried,
        changed,
        rested,
        totalRecords:tried+changed+rested,
        activeRoutines:Number(activeRow?.count??0),
        linkedCardsCount:Number(linkedRow?.count??0),
      },
      timezone:'Asia/Seoul',
    })
  })
  app.put(root+'/:routineId/cards',async c=>{
    const userId=await owned(c,true),id=positiveId(Number(c.req.param('routineId')))
    await getRoutine(c,userId,id)
    const input=await jsonBody<{cardIds?:unknown}>(c)
    if(!input||!Array.isArray(input.cardIds)||input.cardIds.length>MAX_ROUTINE_CARDS)throw new HttpError(400,'관련 카드는 최대 12개를 선택할 수 있어요.')
    const cardIds=input.cardIds.map(positiveId)
    if(new Set(cardIds).size!==cardIds.length)throw new HttpError(400,'카드를 중복 선택할 수 없어요.')
    if(cardIds.length){
      const rows=await c.env.DB.prepare('SELECT id FROM board_cards WHERE user_id=? AND id IN ('+cardIds.map(()=>'?').join(',')+')').bind(userId,...cardIds).all<{id:number}>()
      if(rows.results.length!==cardIds.length)throw new HttpError(404,'선택한 카드 중 찾을 수 없는 카드가 있어요.')
    }
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM guardian_routine_cards WHERE routine_id=? AND user_id=?').bind(id,userId),
      ...cardIds.map((cardId,position)=>c.env.DB.prepare('INSERT INTO guardian_routine_cards(routine_id,user_id,card_id,position) VALUES(?,?,?,?)').bind(id,userId,cardId,position)),
    ])
    return ok(c,{routineId:id,cardIds})
  })
  app.put(root+'/:routineId/record',async c=>{
    const userId=await owned(c,true),id=positiveId(Number(c.req.param('routineId')))
    const routine=await getRoutine(c,userId,id)
    const data=await jsonBody<{date?:unknown;status?:unknown;note?:unknown}>(c)
    if(!data||!validDate(data.date)||data.date>koreaDate()||!ROUTINE_STATUSES.includes(data.status as RoutineStatus)||typeof data.note!=='string'||data.note.trim().length>500)
      throw new HttpError(400,'날짜, 활동 상태 및 500자 이내 기록을 확인해 주세요.')
    const date=data.date,status=data.status as RoutineStatus,note=data.note.trim()
    const existing=await c.env.DB.prepare('SELECT id FROM guardian_routine_records WHERE user_id=? AND routine_id=? AND activity_date=?').bind(userId,id,date).first()
    if(!existing&&!routinesOnDate([routine],date).length)throw new HttpError(400,'해당 날짜에 등록된 루틴이 아니에요.')
    await c.env.DB.prepare(`INSERT INTO guardian_routine_records(user_id,routine_id,activity_date,title,time_of_day,status,note)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(routine_id,activity_date) DO UPDATE SET status=excluded.status,note=excluded.note,updated_at=datetime('now')
      WHERE guardian_routine_records.user_id=excluded.user_id`).bind(userId,id,date,routine.title,routine.timeOfDay,status,note).run()
    return ok(c,{date,routineId:id,status,note})
  })
  app.delete(root+'/records/:recordId',async c=>{
    const userId=await owned(c,true),id=positiveId(Number(c.req.param('recordId')))
    const result=await c.env.DB.prepare('DELETE FROM guardian_routine_records WHERE id=? AND user_id=?').bind(id,userId).run()
    if(!result.meta.changes)throw new HttpError(404,'활동 기록을 찾을 수 없어요.')
    return c.body(null,204)
  })
}
