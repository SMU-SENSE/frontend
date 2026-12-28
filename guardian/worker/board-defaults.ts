import type { Env } from './common'

// Original SMU-SENSE/backend DataInitializer.java, commit 3e02ca48.
// Only the public default vocabulary is copied; no demo accounts or usage logs.
const categories = [{"name":"음식","order":10},{"name":"감정","order":20},{"name":"사람","order":30},{"name":"장소","order":40},{"name":"긴급어","order":50},{"name":"인사·사회어","order":60},{"name":"시간","order":70},{"name":"어미","order":80},{"name":"신체","order":90}]
const cards = [{"category":"음식","text":"물","tts":"물 주세요","emergency":0,"order":10},{"category":"음식","text":"밥","tts":"밥 먹고 싶어요","emergency":0,"order":20},{"category":"감정","text":"좋아요","tts":"좋아요","emergency":0,"order":10},{"category":"감정","text":"싫어요","tts":"싫어요","emergency":0,"order":20},{"category":"감정","text":"불안해요","tts":"불안해요","emergency":0,"order":30},{"category":"사람","text":"엄마","tts":"엄마","emergency":0,"order":10},{"category":"사람","text":"선생님","tts":"선생님","emergency":0,"order":20},{"category":"장소","text":"화장실","tts":"화장실에 가고 싶어요","emergency":0,"order":10},{"category":"장소","text":"집","tts":"집에 가고 싶어요","emergency":0,"order":20},{"category":"긴급어","text":"도와주세요","tts":"도와주세요","emergency":1,"order":10},{"category":"긴급어","text":"아파요","tts":"아파요","emergency":1,"order":20},{"category":"긴급어","text":"시끄러워요","tts":"너무 시끄러워요","emergency":1,"order":30},{"category":"긴급어","text":"쉬고 싶어요","tts":"잠깐 쉬고 싶어요","emergency":1,"order":40},{"category":"인사·사회어","text":"네","tts":"네","emergency":0,"order":10},{"category":"인사·사회어","text":"아니요","tts":"아니요","emergency":0,"order":20},{"category":"인사·사회어","text":"잠깐만요","tts":"잠깐만요","emergency":0,"order":30},{"category":"인사·사회어","text":"몰라요","tts":"잘 모르겠어요","emergency":0,"order":40},{"category":"신체","text":"머리","tts":"머리가 아파요","emergency":0,"order":10},{"category":"신체","text":"배","tts":"배가 아파요","emergency":0,"order":20}]

export async function initializeDefaultBoard(db: Env['DB'], userId: number): Promise<void> {
  if (await db.prepare('SELECT user_id FROM board_initializations WHERE user_id=?').bind(userId).first()) return
  // One atomic D1 batch. A persisted marker prevents reseeding after intentional deletion.
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO board_initializations(user_id,pending) SELECT u.id, CASE WHEN NOT EXISTS(SELECT 1 FROM board_categories c WHERE c.user_id=u.id) AND NOT EXISTS(SELECT 1 FROM board_cards b WHERE b.user_id=u.id) THEN 1 ELSE 0 END FROM aac_users u WHERE u.id=?").bind(userId),
    db.prepare("INSERT INTO board_categories(user_id,name,color,display_order) SELECT i.user_id,json_extract(j.value,'$.name'),'',json_extract(j.value,'$.order') FROM board_initializations i CROSS JOIN json_each(?) j WHERE i.pending=1 AND i.user_id=?").bind(JSON.stringify(categories),userId),
    db.prepare("INSERT INTO board_cards(user_id,category_id,text,tts_text,emergency,favorite,display_order) SELECT i.user_id,c.id,json_extract(j.value,'$.text'),json_extract(j.value,'$.tts'),json_extract(j.value,'$.emergency'),0,json_extract(j.value,'$.order') FROM board_initializations i CROSS JOIN json_each(?) j JOIN board_categories c ON c.user_id=i.user_id AND c.name=json_extract(j.value,'$.category') WHERE i.pending=1 AND i.user_id=? ORDER BY i.user_id,CAST(j.key AS INTEGER)").bind(JSON.stringify(cards),userId),
    db.prepare("UPDATE aac_users SET board_version=board_version+1,updated_at=datetime('now') WHERE id IN (SELECT user_id FROM board_initializations WHERE pending=1) AND id=?").bind(userId),
    db.prepare("UPDATE board_initializations SET pending=0 WHERE pending=1 AND user_id=?").bind(userId),
  ])
}
