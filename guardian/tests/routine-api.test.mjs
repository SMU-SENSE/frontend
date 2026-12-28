import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import ts from 'typescript'
import { Hono } from 'hono'
import { koreaDate, shiftDate } from '../src/lib/routinePlanner.ts'

const require=createRequire(import.meta.url)
// The project uses extensionless TS imports for Vite; transpile those imports
// for the dependency-free Node/SQLite request adapter in this test only.
require.extensions['.ts']=(module,filename)=>{
  module._compile(ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename)
}
const {registerGuardianRoutines}=require('../worker/guardian-routines.ts')
const {registerDevice}=require('../worker/device.ts')
const {registerExtras}=require('../worker/extras.ts')
const {registerGuardianPlanning}=require('../worker/guardian-planning.ts')
const {HttpError,error}=require('../worker/common.ts')
const hash=token=>createHash('sha256').update(token).digest('hex')

// D1's binding surface backed by in-memory SQLite; real Worker runtime is
// validated separately by edge build and deployment smoke testing.
class D1 {
  constructor(db){this.db=db}
  prepare(sql){
    const db=this.db
    function bound(args=[]){
      return {
        bind(...values){return bound(values)},
        async first(){return db.prepare(sql).get(...args)??null},
        async all(){return {results:db.prepare(sql).all(...args),success:true}},
        async run(){const r=db.prepare(sql).run(...args);return {success:true,meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}},
      }
    }
    return bound()
  }
  async batch(stmts){
    this.db.exec('BEGIN')
    try{const results=[];for(const s of stmts)results.push(await s.run());this.db.exec('COMMIT');return results}
    catch(err){this.db.exec('ROLLBACK');throw err}
  }
}
function setup(){
  const db=new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys=ON;')
  const dir=new URL('../migrations/',import.meta.url)
  for(const name of readdirSync(dir).filter(s=>s.endsWith('.sql')).sort())db.exec(readFileSync(new URL(name,dir),'utf8'))
  db.exec(`INSERT INTO accounts(id,email,name) VALUES(1,'a@example.test','A'),(2,'b@example.test','B');
    INSERT INTO aac_users(id,owner_account_id,name) VALUES(1,1,'AAC1'),(2,2,'AAC2');
    INSERT INTO routines(id,user_id,title,message,days_of_week) VALUES(1,1,'식사','물 주세요','["MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY","SATURDAY","SUNDAY"]'),(2,2,'다른 사용자','독립','["MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY","SATURDAY","SUNDAY"]');
    INSERT INTO board_cards(id,user_id,text) VALUES(10001,1,'물 주세요'),(10002,2,'가요');
    INSERT INTO usage_logs(user_id,card_id,action) VALUES(1,10001,'SPEAK'),(1,10001,'FAVORITE'),(2,10002,'SELECT');`)
  db.prepare('INSERT INTO sessions(token_hash,account_id,csrf_token,expires_at) VALUES(?,?,?,?)').run(hash('owner'),1,'csrf-owner',Date.now()+3600000)
  db.prepare('INSERT INTO sessions(token_hash,account_id,csrf_token,expires_at) VALUES(?,?,?,?)').run(hash('other'),2,'csrf-other',Date.now()+3600000)
  db.prepare('INSERT INTO devices(user_id,device_id,access_token_hash,access_token_expires_at) VALUES(?,?,?,?)').run(1,'test-device',hash('device'),Date.now()+3600000)
  const app=new Hono()
  registerExtras(app);registerGuardianPlanning(app);registerGuardianRoutines(app);registerDevice(app)
  app.onError((e,c)=>e instanceof HttpError?error(c,e.status,e.message,e.code):c.json({message:e.message},500))
  const env={DB:new D1(db)}
  const call=(path,{method='GET',body,session='owner',csrf=true,device}={})=>{
    const headers={}
    if(session){headers.Cookie='__Host-malmoa_session='+session;if(csrf)headers['X-CSRF-TOKEN']='csrf-'+session}
    if(device)headers.Authorization='Bearer '+device
    if(body!==undefined)headers['Content-Type']='application/json'
    return app.request('https://malmoa.test'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)},env)
  }
  return {db,call}
}
const base='/api/v1/me/aac-users/1/care-planning/routines'
test('HTTP 인증/CSRF/타 사용자 차단, 링크 교체 및 중복 검증',async()=>{
  const {call,db}=setup()
  const today=koreaDate()
  assert.equal((await call(base+'?date='+today,{session:null})).status,401)
  assert.equal((await call(base+'?date='+today,{session:'other'})).status,404)
  assert.equal((await call(base+'?date=2026-02-30')).status,400)
  assert.equal((await call(base+'/1/cards',{method:'PUT',body:{cardIds:[10001]},csrf:false})).status,403)
  assert.equal((await call(base+'/2/cards',{method:'PUT',body:{cardIds:[10001]}})).status,404)
  assert.equal((await call(base+'/1/cards',{method:'PUT',body:{cardIds:[10002]}})).status,404)
  assert.equal((await call(base+'/1/cards',{method:'PUT',body:{cardIds:[10001,10001]}})).status,400)
  assert.equal((await call(base+'/1/cards',{method:'PUT',body:{cardIds:[10001]}})).status,200)
  const response=await call(base+'?date='+today)
  assert.equal(response.status,200)
  assert.equal(response.headers.get('Cache-Control'),'private, no-store')
  const data=(await response.json()).data
  assert.deepEqual(data.links,[{routineId:1,cardId:10001}])
  assert.deepEqual(data.usage,[{cardId:10001,count:1}])
  assert.equal((await call(base+'/1/cards',{method:'PUT',body:{cardIds:[]}})).status,200)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guardian_routine_cards').get().n,0)
  db.close()
})
test('실제 Hono 요청: 활동 기록 수정, 캘린더 집계, 기기 루틴과 보호자 메모 분리',async()=>{
  const {call,db}=setup()
  const today=koreaDate(),record={date:today,status:'TRIED',note:'보호자만 보는 메모'}
  assert.equal((await call(base+'/1/record',{method:'PUT',body:{...record,date:shiftDate(today,1)}})).status,400)
  assert.equal((await call(base+'/1/record',{method:'PUT',body:record})).status,200)
  assert.equal((await call(base+'/1/record',{method:'PUT',body:{...record,status:'RESTED'}})).status,200)
  assert.equal((await call(base+'/1/cards',{method:'PUT',body:{cardIds:[10001]}})).status,200)
  const payload=(await (await call(base+'?date='+today)).json()).data
  assert.equal(payload.records.length,1);assert.equal(payload.records[0].status,'RESTED')
  const calendar=(await (await call('/api/v1/me/aac-users/1/care-planning/calendar?month='+today.slice(0,7))).json()).data
  assert.equal(calendar[today].routines,1)
  assert.equal((await call('/api/v1/device/routines/today',{session:null})).status,401)
  const deviceResponse=await call('/api/v1/device/routines/today',{session:null,device:'device'})
  assert.equal(deviceResponse.status,200)
  const deviceData=(await deviceResponse.json()).data
  assert.deepEqual(deviceData.routines.map(r=>({id:r.id,cards:r.cardIds})),[{id:1,cards:[10001]}])
  assert.equal(JSON.stringify(deviceData).includes(record.note),false)
  assert.equal(JSON.stringify(deviceData).includes('다른 사용자'),false)
  db.exec('UPDATE devices SET access_token_expires_at=0')
  assert.equal((await call('/api/v1/device/routines/today',{session:null,device:'device'})).status,401)
  db.prepare("UPDATE devices SET status='REVOKED',access_token_expires_at=?").run(Date.now()+3600000)
  assert.equal((await call('/api/v1/device/routines/today',{session:null,device:'device'})).status,401)
  assert.equal((await call('/api/v1/me/aac-users/1/routines/1',{method:'DELETE'})).status,204)
  assert.equal(db.prepare('SELECT routine_id FROM guardian_routine_records').get().routine_id,null)
  assert.equal((await call(base+'/records/'+payload.records[0].id,{method:'DELETE',session:'other'})).status,404)
  assert.equal((await call(base+'/records/'+payload.records[0].id,{method:'DELETE'})).status,204)
  db.close()
})
test('루틴·소통 요약 API: 일별 실제 집계, 기간 검증, 타 사용자 격리',async()=>{
  const {call,db}=setup()
  const today=koreaDate()
  const yesterday=shiftDate(today,-1)
  db.prepare("INSERT INTO guardian_routine_records(user_id,routine_id,activity_date,title,time_of_day,status,note) VALUES(1,1,?,'식사','09:00:00','TRIED','메모1')").run(today)
  db.prepare("INSERT INTO guardian_routine_records(user_id,routine_id,activity_date,title,time_of_day,status,note) VALUES(1,1,?,'식사','09:00:00','CHANGED','메모2')").run(yesterday)
  db.prepare("INSERT INTO guardian_routine_cards(routine_id,user_id,card_id,position) VALUES(1,1,10001,0)").run()

  assert.equal((await call(base+'/summary?days=14',{session:null})).status,401)
  assert.equal((await call(base+'/summary?days=14',{session:'other'})).status,404)
  assert.equal((await call(base+'/summary?days=3')).status,400)
  assert.equal((await call(base+'/summary?days=40')).status,400)

  const res=await call(base+'/summary?days=7')
  assert.equal(res.status,200)
  assert.equal(res.headers.get('Cache-Control'),'private, no-store')
  const body=(await res.json()).data
  assert.equal(body.days.length,7)
  assert.equal(body.timezone,'Asia/Seoul')
  assert.equal(body.totals.tried,1)
  assert.equal(body.totals.changed,1)
  assert.equal(body.totals.rested,0)
  assert.equal(body.totals.totalRecords,2)
  assert.equal(body.totals.activeRoutines,1)
  assert.equal(body.totals.linkedCardsCount,1)
  assert.equal(body.totals.usageTotal,2)
  assert.equal(JSON.stringify(body).includes('메모'),false)
  db.close()
})
