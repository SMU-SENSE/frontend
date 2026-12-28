import type { Hono } from 'hono'
import {parseRoutineInput} from '../src/lib/routinePlanner'
import {assertCsrf, HttpError, jsonBody, ok, requireSession, userOwned, type AppContext, type Env} from './common'

async function access(c:AppContext,mutate=false) {
  const session=await requireSession(c)
  if(mutate)await assertCsrf(c,session)
  const userId=Number(c.req.param('userId'))
  const user=await userOwned(c,userId,session.account_id)
  return {userId,user}
}
const root='/api/v1/me/aac-users/:userId'
const asRoutine=(r:any)=>({
  id:r.id,title:r.title,message:r.message,timeOfDay:r.time_of_day,
  daysOfWeek:JSON.parse(r.days_of_week??'[]'),timezone:r.timezone,enabled:!!r.enabled,
})
const asPlace=(r:any)=>({
  id:r.id,name:r.name,placeType:r.place_type,address:r.address,
  latitude:r.latitude,longitude:r.longitude,radiusMeters:r.radius_meters,
  activeFrom:r.active_from,activeTo:r.active_to,
})

type ReportItem = { id: number; name: string; count: number }
type ReportData = {
  aacUserId: number; from: string; to: string; totalCardActions: number
  emergencyCount: number; topCards: ReportItem[]
  categoryShares: Array<ReportItem & { percent: number }>
  sensors: Array<{ type: string; value: number | null; label: string | null; recordedAt: string }>
  insights: string[]
}

function reportPeriod(c: AppContext) {
  const from = c.req.query('from')
  const to = c.req.query('to')
  if (!from || !to || !Number.isFinite(Date.parse(from)) ||
    !Number.isFinite(Date.parse(to)) || Date.parse(from) > Date.parse(to)) {
    throw new HttpError(400, '보고서 조회 기간을 확인해 주세요.', 'VALIDATION_FAILED')
  }
  return { from, to }
}

// Same time-window, top-five, category-share, emergency and sensor rules as
// the Spring ReportService; SQLite datetime() normalizes ISO-8601 timestamps.
async function reportData(c: AppContext, userId: number): Promise<ReportData> {
  const { from, to } = reportPeriod(c)
  const args: [number, string, string] = [userId, from, to]
  const [total, cardTotal, top, categories, emergencies, sensors] = await Promise.all([
    c.env.DB.prepare(
      'SELECT COUNT(*) AS count FROM usage_logs WHERE user_id=? AND datetime(occurred_at) BETWEEN datetime(?) AND datetime(?)',
    ).bind(...args).first<{ count: number }>(),
    c.env.DB.prepare(
      'SELECT COUNT(*) AS count FROM usage_logs u JOIN board_cards b ON b.id=u.card_id WHERE u.user_id=? AND datetime(u.occurred_at) BETWEEN datetime(?) AND datetime(?)',
    ).bind(...args).first<{ count: number }>(),
    c.env.DB.prepare(
      'SELECT b.id,b.text AS name,COUNT(*) AS count FROM usage_logs u JOIN board_cards b ON b.id=u.card_id WHERE u.user_id=? AND datetime(u.occurred_at) BETWEEN datetime(?) AND datetime(?) GROUP BY b.id,b.text ORDER BY count DESC,b.id LIMIT 5',
    ).bind(...args).all<ReportItem>(),
    c.env.DB.prepare(
      'SELECT cat.id,cat.name,COUNT(*) AS count FROM usage_logs u JOIN board_cards b ON b.id=u.card_id JOIN board_categories cat ON cat.id=b.category_id WHERE u.user_id=? AND datetime(u.occurred_at) BETWEEN datetime(?) AND datetime(?) GROUP BY cat.id,cat.name ORDER BY count DESC,cat.id',
    ).bind(...args).all<ReportItem>(),
    c.env.DB.prepare(
      "SELECT COUNT(*) AS count FROM alerts WHERE user_id=? AND type='EMERGENCY' AND datetime(occurred_at) BETWEEN datetime(?) AND datetime(?)",
    ).bind(...args).first<{ count: number }>(),
    c.env.DB.prepare(
      'SELECT event_type AS type,value,label,recorded_at AS recordedAt FROM sensor_events WHERE user_id=? AND datetime(recorded_at) BETWEEN datetime(?) AND datetime(?) ORDER BY recorded_at,id',
    ).bind(...args).all<ReportData['sensors'][number]>(),
  ])

  const topCards = top.results.map(row => ({
    id: Number(row.id), name: String(row.name), count: Number(row.count),
  }))
  const denominator = Number(cardTotal?.count ?? 0)
  const categoryShares = categories.results.map(row => ({
    id: Number(row.id), name: String(row.name), count: Number(row.count),
    percent: denominator ? Math.round(Number(row.count) * 1000 / denominator) / 10 : 0,
  }))
  const sensorItems = sensors.results.map(row => ({
    type: row.type, value: row.value, label: row.label, recordedAt: row.recordedAt,
  }))
  const emergencyCount = Number(emergencies?.count ?? 0)
  const insights: string[] = []
  if (topCards[0]) {
    insights.push("가장 자주 사용한 카드는 '" + topCards[0].name + "'이며 " + topCards[0].count + '회 사용했습니다.')
  }
  const highPulse = sensorItems.filter(row => row.type === 'HEART_RATE' && row.value !== null && row.value >= 110).length
  if (highPulse) insights.push('110 BPM 이상 고심박 이벤트가 ' + highPulse + '회 관측되었습니다.')
  if (emergencyCount) insights.push('긴급 모드가 ' + emergencyCount + '회 발생했습니다.')
  return {
    aacUserId: userId, from, to,
    totalCardActions: Number(total?.count ?? 0), emergencyCount,
    topCards, categoryShares, sensors: sensorItems, insights,
  }
}

// The original Spring implementation produces a simple Helvetica ASCII PDF,
// so reproduce its document layout without adding a PDF library or fonts.
function reportPdf(data: ReportData) {
  const ascii = (value: string) => value.replace(/[^\x20-\x7e]/g, '?')
  const escapePdf = (value: string) => value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  const lines = [
    'Malmoa Guardian Report',
    'AAC user: ' + data.aacUserId,
    'Period: ' + data.from + ' - ' + data.to,
    'Card actions: ' + data.totalCardActions,
    'Emergency events: ' + data.emergencyCount,
    ...data.topCards.map(row => 'Top card #' + row.id + ': ' + ascii(row.name) + ' (' + row.count + ')'),
  ]
  const pageContent = 'BT /F1 12 Tf 50 790 Td ' +
    lines.map(line => '(' + escapePdf(line) + ') Tj 0 -20 Td ').join('') + 'ET'
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >> endobj\n',
    '4 0 obj << /Length ' + pageContent.length + ' >> stream\n' + pageContent + '\nendstream endobj\n',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  for (const object of objects) {
    offsets.push(pdf.length)
    pdf += object
  }
  const crossReferenceOffset = pdf.length
  pdf += 'xref\n0 6\n0000000000 65535 f \n'
  for (const offset of offsets) pdf += String(offset).padStart(10, '0') + ' 00000 n \n'
  pdf += 'trailer << /Size 6 /Root 1 0 R >>\nstartxref\n' + crossReferenceOffset + '\n%%EOF'
  return pdf
}

export function registerExtras(app:Hono<{Bindings:Env}>) {
  app.get(root+'/routines',async c=>{
    const {userId}=await access(c)
    const r=await c.env.DB.prepare('SELECT * FROM routines WHERE user_id=? ORDER BY id')
      .bind(userId).all()
    return ok(c,r.results.map(asRoutine))
  })
  app.post(root+'/routines',async c=>{
    const {userId}=await access(c,true)
    const d=parseRoutineInput(await jsonBody<unknown>(c))
    if(!d)throw new HttpError(400,'루틴 이름, 문장, 반복 요일 및 시간을 확인해 주세요.')
    const r=await c.env.DB.prepare(
      'INSERT INTO routines(user_id,title,message,time_of_day,days_of_week,timezone,enabled) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM routines WHERE user_id=?)<100',
    ).bind(userId,d.title,d.message,d.timeOfDay,JSON.stringify(d.daysOfWeek),d.timezone,d.enabled?1:0,userId).run()
    if(!r.meta.changes)throw new HttpError(400,'루틴은 최대 100개까지 등록할 수 있어요.')
    const saved=await c.env.DB.prepare('SELECT * FROM routines WHERE id=? AND user_id=?').bind(r.meta.last_row_id,userId).first()
    return ok(c,asRoutine(saved),201)
  })
  app.put(root+'/routines/:routineId',async c=>{
    const {userId}=await access(c,true)
    const id=Number(c.req.param('routineId'))
    if(!Number.isSafeInteger(id)||id<1)throw new HttpError(400,'루틴 번호를 확인해 주세요.')
    const d=parseRoutineInput(await jsonBody<unknown>(c))
    if(!d)throw new HttpError(400,'루틴 이름, 문장, 반복 요일 및 시간을 확인해 주세요.')
    const r=await c.env.DB.prepare(
      'UPDATE routines SET title=?,message=?,time_of_day=?,days_of_week=?,timezone=?,enabled=? WHERE id=? AND user_id=?',
    ).bind(d.title,d.message,d.timeOfDay,JSON.stringify(d.daysOfWeek),d.timezone,d.enabled?1:0,id,userId).run()
    if(!r.meta.changes)throw new HttpError(404,'루틴을 찾을 수 없어요.')
    return ok(c,asRoutine(await c.env.DB.prepare('SELECT * FROM routines WHERE id=? AND user_id=?').bind(id,userId).first()))
  })
  app.delete(root+'/routines/:routineId',async c=>{
    const {userId}=await access(c,true)
    const id=Number(c.req.param('routineId'))
    if(!Number.isSafeInteger(id)||id<1)throw new HttpError(400,'루틴 번호를 확인해 주세요.')
    const result=await c.env.DB.prepare('DELETE FROM routines WHERE id=? AND user_id=?').bind(id,userId).run()
    if(!result.meta.changes)throw new HttpError(404,'루틴을 찾을 수 없어요.')
    return c.body(null,204)
  })
  app.get(root+'/places',async c=>{
    const {userId}=await access(c)
    const r=await c.env.DB.prepare('SELECT * FROM places WHERE user_id=? ORDER BY id')
      .bind(userId).all()
    return ok(c,r.results.map(asPlace))
  })
  app.post(root+'/places',async c=>{
    const {userId}=await access(c,true)
    const d=await jsonBody<any>(c)
    if(!d.name?.trim())throw new HttpError(400,'장소 이름이 필요해요.')
    const r=await c.env.DB.prepare(
      `INSERT INTO places(user_id,name,place_type,address,latitude,longitude,radius_meters,active_from,active_to)
       VALUES(?,?,?,?,?,?,?,?,?)`,
    ).bind(userId,d.name,d.placeType??'OTHER',d.address??'',d.latitude??0,d.longitude??0,
      d.radiusMeters??100,d.activeFrom??'00:00',d.activeTo??'23:59').run()
    return ok(c,asPlace(await c.env.DB.prepare('SELECT * FROM places WHERE id=?').bind(r.meta.last_row_id).first()),201)
  })
  app.put(root+'/places/:placeId',async c=>{
    const {userId}=await access(c,true)
    const id=Number(c.req.param('placeId'))
    const d=await jsonBody<any>(c)
    const previous=await c.env.DB.prepare('SELECT * FROM places WHERE id=? AND user_id=?')
      .bind(id,userId).first<Record<string,unknown>>()
    if(!previous)throw new HttpError(404,'장소를 찾을 수 없어요.','NOT_FOUND')
    await c.env.DB.prepare(
      `UPDATE places SET name=?,place_type=?,address=?,latitude=?,longitude=?,radius_meters=?,
       active_from=?,active_to=? WHERE id=? AND user_id=?`,
    ).bind(d.name??previous.name,d.placeType??previous.place_type,d.address??previous.address,
      d.latitude??previous.latitude,d.longitude??previous.longitude,d.radiusMeters??previous.radius_meters,
      d.activeFrom??previous.active_from,d.activeTo??previous.active_to,id,userId).run()
    return ok(c,asPlace(await c.env.DB.prepare('SELECT * FROM places WHERE id=?').bind(id).first()))
  })
  app.delete(root+'/places/:placeId',async c=>{
    const {userId}=await access(c,true)
    await c.env.DB.prepare('DELETE FROM places WHERE id=? AND user_id=?')
      .bind(Number(c.req.param('placeId')),userId).run()
    return c.body(null,204)
  })
  app.get(root+'/locations/latest',async c=>{
    const {userId}=await access(c)
    c.header('Cache-Control','private, no-store')
    const row=await c.env.DB.prepare('SELECT * FROM locations WHERE user_id=? ORDER BY id DESC LIMIT 1')
      .bind(userId).first<any>()
    if(!row)return ok(c,null)
    return ok(c,{
      id:row.id,latitude:row.latitude,longitude:row.longitude,
      accuracyMeters:row.accuracy_meters,recordedAt:row.recorded_at,outsidePlaceIds:[],
    })
  })
  app.get(root+'/locations',async c=>{
    const {userId}=await access(c)
    const rows=await c.env.DB.prepare('SELECT * FROM locations WHERE user_id=? ORDER BY id DESC LIMIT 100')
      .bind(userId).all<any>()
    return ok(c,rows.results.map(row=>({
      id:row.id,latitude:row.latitude,longitude:row.longitude,
      accuracyMeters:row.accuracy_meters,recordedAt:row.recorded_at,outsidePlaceIds:[],
    })))
  })
  app.get(root+'/alerts',async c=>{
    const {userId}=await access(c)
    const rows=await c.env.DB.prepare('SELECT * FROM alerts WHERE user_id=? ORDER BY occurred_at DESC LIMIT 100')
      .bind(userId).all<any>()
    return ok(c,rows.results.map(a=>({
      id:a.id,type:a.type,title:a.type==='EMERGENCY'?'긴급 알림':'안내',
      message:a.message,occurredAt:a.occurred_at,acknowledgedAt:a.acknowledged? a.occurred_at:null,
    })))
  })
  app.post(root+'/alerts/:alertId/acknowledge',async c=>{
    const {userId}=await access(c,true)
    await c.env.DB.prepare('UPDATE alerts SET acknowledged=1 WHERE id=? AND user_id=?')
      .bind(Number(c.req.param('alertId')),userId).run()
    return ok(c,{acknowledged:true})
  })
  app.get(root+'/report',async c=>{
    const {userId}=await access(c)
    return ok(c,await reportData(c,userId))
  })
  app.get(root+'/report/pdf',async c=>{
    const {userId}=await access(c)
    const pdf=reportPdf(await reportData(c,userId))
    return new Response(pdf,{
      headers:{
        'Content-Type':'application/pdf',
        'Content-Disposition':'attachment; filename=malmoa-report.pdf',
        'Cache-Control':'private, no-store',
      },
    })
  })
  app.get(root+'/ai/context',async c=>{
    const {userId,user}=await access(c)
    const [cards, usage] = await Promise.all([
      c.env.DB.prepare(
        'SELECT id,text,tts_text,favorite,emergency FROM board_cards WHERE user_id=? ORDER BY display_order,id',
      ).bind(userId).all<{id:number;text:string;tts_text:string|null;favorite:number;emergency:number}>(),
      c.env.DB.prepare(
        'SELECT u.card_id,u.occurred_at FROM usage_logs u JOIN board_cards b ON b.id=u.card_id WHERE u.user_id=? ORDER BY u.occurred_at DESC,u.id DESC LIMIT 500',
      ).bind(userId).all<{card_id:number;occurred_at:string}>(),
    ])

    const counts=new Map<number,number>()
    const lastUsed=new Map<number,string>()
    const recentCardIds=new Set<number>()
    const recentExpressions:string[]=[]
    const expressions=new Set<string>()
    const byId=new Map(cards.results.map(card=>[card.id,card]))
    for(const log of usage.results){
      counts.set(log.card_id,(counts.get(log.card_id)??0)+1)
      if(!lastUsed.has(log.card_id)){
        const timestamp=log.occurred_at.replace(' ','T')
        lastUsed.set(log.card_id,timestamp.endsWith('Z')?timestamp:timestamp+'Z')
      }
      if(recentCardIds.size<10)recentCardIds.add(log.card_id)
      const card=byId.get(log.card_id)
      const expression=(card?.tts_text||card?.text||'').trim()
      if(expression&&!expressions.has(expression)&&recentExpressions.length<10){
        expressions.add(expression)
        recentExpressions.push(expression)
      }
    }
    const frequentCardIds=new Set([...counts.entries()]
      .sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,10).map(([id])=>id))
    const priorities:Record<string,number>={
      GUARDIAN_IMPORTANT:0,FAVORITE:1,FREQUENT:2,RECENT:3,CORE:4,CUSTOM:5,
    }
    const prioritizedVocabulary=cards.results.map(card=>{
      // The D1 schema currently has no separate important/system-card flags.
      const priority=card.favorite?'FAVORITE'
        :frequentCardIds.has(card.id)?'FREQUENT'
        :recentCardIds.has(card.id)?'RECENT':'CUSTOM'
      return {
        cardId:card.id,displayText:card.text,ttsText:card.tts_text||card.text,
        priority,important:false,favorite:!!card.favorite,
        usageCount:counts.get(card.id)??0,lastUsedAt:lastUsed.get(card.id)??null,
      }
    }).sort((a,b)=>
      priorities[a.priority]-priorities[b.priority]||
      b.usageCount-a.usageCount||
      (Date.parse(b.lastUsedAt||'')||0)-(Date.parse(a.lastUsedAt||'')||0)||
      a.cardId-b.cardId,
    ).slice(0,50)
    let age:number|null=null
    if(typeof user.birth_date==='string'){
      const birth=new Date(user.birth_date+'T00:00:00Z')
      if(Number.isFinite(birth.getTime())){
        const today=new Date()
        age=today.getUTCFullYear()-birth.getUTCFullYear()
        if(today.getUTCMonth()<birth.getUTCMonth()||
          (today.getUTCMonth()===birth.getUTCMonth()&&today.getUTCDate()<birth.getUTCDate())) age--
      }
    }
    const currentSituation=c.req.query('currentSituation')?.trim()||null
    return ok(c,{
      aacUserId:userId,age,profileNotes:user.notes??null,
      communicationPreferences:{
        sentenceLevel:user.sentence_level,maxRecommendedSentenceWords:user.max_recommended_sentence_words,
        easyWordsPreferred:!!user.easy_words_preferred,
        abstractExpressionsRestricted:!!user.abstract_expressions_restricted,
        complexGrammarRestricted:!!user.complex_grammar_restricted,
        conciseDirectPreferred:!!user.concise_direct_preferred,
      },
      prioritizedVocabulary,recentExpressions,currentSituation,
    })
  })
  app.post(root+'/ai/recommendations',async c=>{
    await access(c,true)
    await jsonBody<{currentSituation?:string}>(c)
    // Spring returns 503 with no configured provider; echoing user input as
    // an "AI recommendation" would incorrectly report a successful inference.
    throw new HttpError(503,'AI 문장 추천 제공자가 설정되지 않았습니다.','SERVICE_UNAVAILABLE')
  })
  app.get(root+'/events',async c=>{
    const {userId}=await access(c)
    const snapshot=async()=>{
      const [u,rev,usageMax,alertMax]=await Promise.all([
        c.env.DB.prepare('SELECT board_version,status,updated_at FROM aac_users WHERE id=?')
          .bind(userId).first<{board_version:number;status:string;updated_at:string}>(),
        c.env.DB.prepare('SELECT settings_version FROM device_sync_revisions WHERE user_id=?')
          .bind(userId).first<{settings_version:number}>().catch(()=>null),
        c.env.DB.prepare('SELECT COALESCE(MAX(id),0) AS id FROM usage_logs WHERE user_id=?')
          .bind(userId).first<{id:number}>(),
        c.env.DB.prepare('SELECT COALESCE(MAX(id),0) AS id FROM alerts WHERE user_id=?')
          .bind(userId).first<{id:number}>(),
      ])
      return {
        boardVersion:Number(u?.board_version??1),
        settingsVersion:Number(rev?.settings_version??1),
        updatedAt:String(u?.updated_at??''),
        status:String(u?.status??'STABLE'),
        lastUsageId:Number(usageMax?.id??0),
        lastAlertId:Number(alertMax?.id??0),
      }
    }
    const initial=await snapshot()
    const once=c.req.query('once')==='1'
    const sseHeaders={
      'Content-Type':'text/event-stream; charset=utf-8',
      'Cache-Control':'private, no-store',
      'X-Accel-Buffering':'no',
    }
    const formatEvent=(name:string,payload:Record<string,unknown>)=>
      `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`
    const connectedFrame=`retry: 5000\n\n${formatEvent('CONNECTED',{
      aacUserId:userId,
      boardVersion:initial.boardVersion,
      settingsVersion:initial.settingsVersion,
      status:initial.status,
      serverTime:new Date().toISOString(),
    })}`
    if(once){
      return new Response(connectedFrame,{headers:sseHeaders})
    }
    const encoder=new TextEncoder()
    const signal=c.req.raw.signal
    const stream=new ReadableStream({
      async start(controller){
        let prev=initial
        const started=Date.now()
        try{
          controller.enqueue(encoder.encode(connectedFrame))
          while(!signal.aborted&&Date.now()-started<20_000){
            await new Promise<void>(resolve=>{
              const timer=setTimeout(resolve,2_000)
              signal.addEventListener('abort',()=>{clearTimeout(timer);resolve()},{once:true})
            })
            if(signal.aborted)break
            const cur=await snapshot()
            let emitted=false
            if(cur.boardVersion!==prev.boardVersion){
              controller.enqueue(encoder.encode(formatEvent('BOARD_UPDATED',{aacUserId:userId,boardVersion:cur.boardVersion})))
              emitted=true
            }
            if(cur.settingsVersion!==prev.settingsVersion||cur.updatedAt!==prev.updatedAt){
              controller.enqueue(encoder.encode(formatEvent('SETTINGS_UPDATED',{aacUserId:userId,settingsVersion:cur.settingsVersion})))
              emitted=true
            }
            if(cur.status!==prev.status){
              controller.enqueue(encoder.encode(formatEvent('STATUS_UPDATED',{aacUserId:userId,status:cur.status})))
              emitted=true
            }
            if(cur.lastUsageId>prev.lastUsageId){
              const logs=await c.env.DB.prepare(
                'SELECT id,card_id,action,occurred_at FROM usage_logs WHERE user_id=? AND id>? ORDER BY id ASC LIMIT 20',
              ).bind(userId,prev.lastUsageId).all<{id:number;card_id:number;action:string;occurred_at:string}>()
              for(const row of logs.results){
                controller.enqueue(encoder.encode(formatEvent('CARD_USED',{
                  id:row.id,cardId:row.card_id,action:row.action,occurredAt:row.occurred_at,
                })))
              }
              emitted=true
            }
            if(cur.lastAlertId>prev.lastAlertId){
              const alerts=await c.env.DB.prepare(
                'SELECT id,type,occurred_at FROM alerts WHERE user_id=? AND id>? ORDER BY id ASC LIMIT 20',
              ).bind(userId,prev.lastAlertId).all<{id:number;type:string;occurred_at:string}>()
              for(const row of alerts.results){
                controller.enqueue(encoder.encode(formatEvent('ALERT',{
                  id:row.id,type:row.type,occurredAt:row.occurred_at,
                })))
              }
              emitted=true
            }
            prev=cur
            if(!emitted){
              controller.enqueue(encoder.encode(': keepalive\n\n'))
            }
          }
        }catch{
          // Client disconnect or transient Worker cancel; EventSource reconnects automatically.
        }finally{
          try{controller.close()}catch{/* already closed */}
        }
      },
    })
    return new Response(stream,{headers:sseHeaders})
  })
  app.get('/api/v1/health',c=>ok(c,{
    service:'malmoa-cloudflare-d1',status:'UP',oauthConfigured:{
      google:!!(c.env.GOOGLE_CLIENT_ID&&c.env.GOOGLE_CLIENT_SECRET),
      kakao:!!c.env.KAKAO_REST_API_KEY,
    },
  }))
}
