import type { Hono } from 'hono'
import { assertCsrf, HttpError, jsonBody, ok, requireSession, userOwned, type AppContext, type Env } from './common'

const root='/api/v1/me/aac-users/:userId/care-planning'
async function access(c:AppContext,write=false){
  const session=await requireSession(c)
  if(write)await assertCsrf(c,session)
  const userId=Number(c.req.param('userId'))
  await userOwned(c,userId,session.account_id)
  c.header('Cache-Control','private, no-store')
  return userId
}
function field(value:unknown,max:number,required=false){
  if(typeof value!=='string'||value.trim().length>max||(required&&!value.trim()))throw new HttpError(400,'입력 내용과 글자 수를 확인해 주세요.')
  return value.trim()
}
export function registerGuardianPlanning(app:Hono<{Bindings:Env}>){
  app.get(root+'/calendar',async c=>{
    const userId=await access(c)
    const month=c.req.query('month')??''
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||Number(month.slice(0,4))<2000||Number(month.slice(0,4))>2100)throw new HttpError(400,'조회할 월을 확인해 주세요.')
    const start=month+'-01'
    const queries=[
      ["usage","SELECT date(occurred_at,'+9 hours') AS day,COUNT(*) AS count FROM usage_logs WHERE user_id=? AND datetime(occurred_at)>=datetime(?,'-9 hours') AND datetime(occurred_at)<datetime(?,'+1 month','-9 hours') GROUP BY day"],
      ["notes","SELECT date(created_at,'+9 hours') AS day,COUNT(*) AS count FROM guardian_notes WHERE user_id=? AND datetime(created_at)>=datetime(?,'-9 hours') AND datetime(created_at)<datetime(?,'+1 month','-9 hours') GROUP BY day"],
      ["routines","SELECT activity_date AS day,COUNT(*) AS count FROM guardian_routine_records WHERE user_id=? AND activity_date>=? AND activity_date<date(?,'+1 month') GROUP BY activity_date"],
      ["alerts","SELECT date(occurred_at,'+9 hours') AS day,COUNT(*) AS count FROM alerts WHERE user_id=? AND type='EMERGENCY' AND datetime(occurred_at)>=datetime(?,'-9 hours') AND datetime(occurred_at)<datetime(?,'+1 month','-9 hours') GROUP BY day"],
    ] as const
    const days:Record<string,{usage:number;notes:number;alerts:number;routines:number}>={}
    await Promise.all(queries.map(async ([kind,sql])=>{
      const result=await c.env.DB.prepare(sql).bind(userId,start,start).all<{day:string;count:number}>()
      for(const row of result.results){if(!days[row.day])days[row.day]={usage:0,notes:0,alerts:0,routines:0};days[row.day][kind]=Number(row.count)}
    }))
    return ok(c,days)
  })
  app.get(root+'/profile',async c=>{
    const userId=await access(c)
    const row=await c.env.DB.prepare('SELECT likes,dislikes,communication,support FROM guardian_communication_profiles WHERE user_id=?').bind(userId).first()
    return ok(c,row??{likes:'',dislikes:'',communication:'',support:''})
  })
  app.put(root+'/profile',async c=>{
    const userId=await access(c,true)
    const data=await jsonBody<Record<string,unknown>>(c)
    const profile={likes:field(data.likes,300),dislikes:field(data.dislikes,300),communication:field(data.communication,500),support:field(data.support,500)}
    await c.env.DB.prepare("INSERT INTO guardian_communication_profiles(user_id,likes,dislikes,communication,support) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET likes=excluded.likes,dislikes=excluded.dislikes,communication=excluded.communication,support=excluded.support,updated_at=datetime('now')").bind(userId,profile.likes,profile.dislikes,profile.communication,profile.support).run()
    return ok(c,profile)
  })
  app.get(root+'/goals',async c=>{
    const userId=await access(c)
    const rows=await c.env.DB.prepare('SELECT id,title,observation,status FROM guardian_communication_goals WHERE user_id=? ORDER BY id DESC LIMIT 100').bind(userId).all()
    return ok(c,rows.results)
  })
  app.post(root+'/goals',async c=>{
    const userId=await access(c,true)
    const data=await jsonBody<Record<string,unknown>>(c)
    const title=field(data.title,100,true)
    const r=await c.env.DB.prepare("INSERT INTO guardian_communication_goals(user_id,title) SELECT ?,? WHERE (SELECT count(*) FROM guardian_communication_goals WHERE user_id=?)<100").bind(userId,title,userId).run()
    if(!r.meta.changes)throw new HttpError(400,'소통 목표는 최대 100개까지 등록할 수 있어요.')
    return ok(c,{id:r.meta.last_row_id,title,observation:'',status:'ACTIVE'},201)
  })
  app.patch(root+'/goals/:id',async c=>{
    const userId=await access(c,true)
    const id=Number(c.req.param('id'))
    const data=await jsonBody<Record<string,unknown>>(c)
    const observation=field(data.observation,500)
    if(data.status!=='ACTIVE'&&data.status!=='REVIEWED')throw new HttpError(400,'목표 상태를 확인해 주세요.')
    const r=await c.env.DB.prepare("UPDATE guardian_communication_goals SET observation=?,status=?,updated_at=datetime('now') WHERE id=? AND user_id=?").bind(observation,data.status,id,userId).run()
    if(!r.meta.changes)throw new HttpError(404,'목표를 찾지 못했어요.')
    return ok(c,{id,observation,status:data.status})
  })
  app.delete(root+'/goals/:id',async c=>{
    const userId=await access(c,true)
    const r=await c.env.DB.prepare('DELETE FROM guardian_communication_goals WHERE id=? AND user_id=?').bind(Number(c.req.param('id')),userId).run()
    if(!r.meta.changes)throw new HttpError(404,'목표를 찾지 못했어요.')
    return c.body(null,204)
  })
}
