import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { koreaDate, validDate, shiftDate, validTime, routinesOnDate, suggestRoutineCards, parseRoutineInput, normalizeExpression } from '../src/lib/routinePlanner.ts'

const routine=(overrides={})=>({id:1,title:'아침 식사',message:'물 주세요',timeOfDay:'09:00:00',daysOfWeek:['TUESDAY'],timezone:'Asia/Seoul',enabled:true,...overrides})
const card=(id,text,categoryId=1,favorite=false)=>({id,text,categoryId,favorite,displayOrder:id})

test('한국 날짜 경계와 유효한 윤년·날짜',()=>{
  assert.equal(koreaDate(new Date('2026-12-21T14:59:59Z')),'2026-12-21')
  assert.equal(koreaDate(new Date('2026-12-21T15:00:00Z')),'2026-12-22')
  assert.equal(validDate('2028-02-29'),true)
  for(const date of ['2026-02-29','2026-04-31','2026-13-01','2026-1-01','1999-12-31',null])assert.equal(validDate(date),false)
  assert.equal(shiftDate('2026-12-31',1),'2027-01-01')
  assert.equal(shiftDate('2026-03-01',-1),'2026-02-28')
})
test('반복 요일, 비활성, 다른 시간대, 잘못된 시간 제외 및 시간순 정렬',()=>{
  const rows=[routine({id:1}),routine({id:2,timeOfDay:'08:00'}),routine({id:3,enabled:false}),routine({id:4,daysOfWeek:['MONDAY']}),routine({id:5,timezone:'UTC'}),routine({id:6,timeOfDay:'24:00'}),routine({id:7,daysOfWeek:[]})]
  assert.deepEqual(routinesOnDate(rows,'2026-12-22').map(x=>x.id),[2,1])
  assert.deepEqual(routinesOnDate(rows,'2026-12-23'),[])
  assert.equal(validTime('23:59:59'),true)
  assert.equal(validTime('12:60'),false)
})
test('추천은 연결된 카드 제외, 일치 표현 우선, 실제 사용 기록만 활용',()=>{
  const cards=[card(1,'물 주세요!'),card(2,'물 주세요'),card(3,'밥'),card(4,'쉬어요',2),card(5,'안녕',2,true),card(6,'책',2)]
  const result=suggestRoutineCards(routine(),cards,[{id:1,name:'식사'},{id:2,name:'기타'}],{'4':5,'2':1,'6':0},[1])
  assert.deepEqual(result.map(x=>x.card.id),[2,3,4,5])
  assert.equal(result[0].reason,'루틴 문장 일치')
  assert.equal(result[2].usageCount,5)
  assert.equal(normalizeExpression(' 물 주세요! '),'물주세요')
  assert.deepEqual(suggestRoutineCards(routine({title:'다른 활동',message:'새 문장'}),[card(3,'밥')],[],{},[]),[])
})
test('루틴 입력 검증: 타입, 길이, 중복 요일, 잘못된 시간대',()=>{
  const input={title:'  아침 식사 ',message:'물 주세요',timeOfDay:'09:00',daysOfWeek:['TUESDAY'],timezone:'Asia/Seoul',enabled:true}
  assert.deepEqual(parseRoutineInput(input),{...input,title:'아침 식사',timeOfDay:'09:00:00'})
  for(const patch of [{title:' '},{title:4},{message:[]},{message:'a'.repeat(301)},{timeOfDay:'25:00'},{daysOfWeek:['SUN']},{daysOfWeek:['TUESDAY','TUESDAY']},{timezone:'invalid-zone'},{enabled:'false'}])assert.equal(parseRoutineInput({...input,...patch}),null)
  assert.equal(parseRoutineInput(null),null)
})
function fixture(){
  const db=new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys=ON;')
  const dir=new URL('../migrations/',import.meta.url)
  for(const name of readdirSync(dir).filter(s=>s.endsWith('.sql')).sort())db.exec(readFileSync(new URL(name,dir),'utf8'))
  db.exec(`INSERT INTO accounts(id,email,name) VALUES(1,'a@example.test','A'),(2,'b@example.test','B');
    INSERT INTO aac_users(id,owner_account_id,name) VALUES(1,1,'AAC1'),(2,2,'AAC2');
    INSERT INTO routines(id,user_id,title,message) VALUES(1,1,'식사','물 주세요'),(2,2,'외출','가요');
    INSERT INTO board_cards(id,user_id,text) VALUES(10001,1,'물 주세요'),(10002,2,'가요');`)
  return db
}
test('전체 마이그레이션 적용 및 사용자 간 카드 연결 DB 차단',()=>{
  const db=fixture()
  const insert=db.prepare('INSERT INTO guardian_routine_cards(routine_id,user_id,card_id,position) VALUES(?,?,?,?)')
  insert.run(1,1,10001,0)
  assert.throws(()=>insert.run(1,1,10002,1))
  assert.throws(()=>insert.run(1,2,10002,1))
  assert.throws(()=>insert.run(1,1,10001,12))
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM guardian_routine_cards').get().count,1)
  db.exec('DELETE FROM board_cards WHERE id=10001')
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM guardian_routine_cards').get().count,0)
  db.close()
})
test('일자별 활동 기록 upsert 및 루틴 삭제 뒤 기록 보존, 사용자 삭제 시 정리',()=>{
  const db=fixture()
  db.exec("INSERT INTO guardian_routine_cards(routine_id,user_id,card_id,position) VALUES(1,1,10001,0)")
  const save=db.prepare(`INSERT INTO guardian_routine_records(user_id,routine_id,activity_date,title,time_of_day,status,note)
    VALUES(1,1,?,'식사','09:00',?,?) ON CONFLICT(routine_id,activity_date) DO UPDATE SET status=excluded.status,note=excluded.note`)
  assert.throws(()=>db.exec("INSERT INTO guardian_routine_records(user_id,routine_id,activity_date,title,time_of_day,status) VALUES(2,1,'2026-12-22','잘못된 연결','09:00','TRIED')"))
  save.run('2026-12-22','TRIED','처음 기록')
  save.run('2026-12-22','RESTED','수정 기록')
  save.run('2026-12-23','CHANGED','다른 날')
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM guardian_routine_records').get().count,2)
  assert.equal(db.prepare("SELECT note FROM guardian_routine_records WHERE activity_date='2026-12-22'").get().note,'수정 기록')
  db.exec('DELETE FROM routines WHERE id=1')
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM guardian_routine_cards').get().count,0)
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM guardian_routine_records WHERE routine_id IS NULL AND user_id=1').get().count,2)
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM board_cards WHERE id=10001').get().count,1)
  db.exec('DELETE FROM aac_users WHERE id=1')
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM guardian_routine_records').get().count,0)
  db.close()
})
