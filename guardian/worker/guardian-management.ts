import type { Hono } from 'hono'
import { assertCsrf, HttpError, ok, requireSession, userOwned, type AppContext, type Env } from './common'
import { getGuardianDevicesSyncView } from './device-sync'

const root='/api/v1/me/aac-users/:userId/care-management'
async function access(c:AppContext,write=false){
 const session=await requireSession(c)
 if(write)await assertCsrf(c,session)
 const userId=Number(c.req.param('userId'))
 await userOwned(c,userId,session.account_id)
 c.header('Cache-Control','private, no-store')
 return userId
}
export function registerGuardianManagement(app:Hono<{Bindings:Env}>){
 app.get(root+'/history',async c=>{
  const userId=await access(c)
  const rows=await c.env.DB.prepare(`SELECT h.id,h.action,h.created_at AS createdAt,h.restored_at AS restoredAt,
    json_extract(h.before_json,'$.text') AS beforeText,json_extract(h.after_json,'$.text') AS afterText,
    CASE WHEN h.action='DELETE' AND h.restored_at IS NULL AND NOT EXISTS(SELECT 1 FROM board_cards b WHERE b.id=h.card_id) THEN 1 ELSE 0 END AS restorable
    FROM guardian_card_history h WHERE h.user_id=? ORDER BY h.id DESC LIMIT 100`).bind(userId).all()
  return ok(c,rows.results)
 })
 app.post(root+'/history/:id/restore',async c=>{
  const userId=await access(c,true)
  const id=Number(c.req.param('id'))
  if(!Number.isSafeInteger(id)||id<1)throw new HttpError(400,'이력 번호를 확인해 주세요.')
  const restored=await c.env.DB.batch([
   c.env.DB.prepare("INSERT INTO board_cards(id,user_id,category_id,text,image_url,tts_text,emergency,favorite,display_order)\n SELECT h.card_id,h.user_id,\n (SELECT c.id FROM board_categories c WHERE c.user_id=h.user_id AND c.id=json_extract(h.before_json,'$.category_id')),\n json_extract(h.before_json,'$.text'),json_extract(h.before_json,'$.image_url'),json_extract(h.before_json,'$.tts_text'),\n json_extract(h.before_json,'$.emergency'),json_extract(h.before_json,'$.favorite'),json_extract(h.before_json,'$.display_order')\n FROM guardian_card_history h WHERE h.id=? AND h.user_id=? AND h.action='DELETE' AND h.restored_at IS NULL\n AND NOT EXISTS(SELECT 1 FROM board_cards b WHERE b.id=h.card_id)\n AND NOT EXISTS(SELECT 1 FROM board_cards b WHERE b.user_id=h.user_id\n  AND b.text=json_extract(h.before_json,'$.text') AND b.category_id IS\n   (SELECT c.id FROM board_categories c WHERE c.user_id=h.user_id AND c.id=json_extract(h.before_json,'$.category_id')))").bind(id,userId),
   // Only advance the device version and mark history if the preceding restore actually inserted a card.
   c.env.DB.prepare("UPDATE aac_users SET board_version=board_version+1,updated_at=datetime('now') WHERE id=? AND changes()>0").bind(userId),
   c.env.DB.prepare("UPDATE guardian_card_history SET restored_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND user_id=? AND action='DELETE' AND restored_at IS NULL AND changes()>0 AND EXISTS(SELECT 1 FROM board_cards b WHERE b.id=guardian_card_history.card_id AND b.user_id=?)").bind(id,userId,userId),
  ])
  if(!restored[0].meta.changes)throw new HttpError(409,'이미 복구됐거나 동일한 카드가 있어요. 기존 카드는 변경하지 않았어요.')
  return ok(c,{restored:true})
 })
 app.get(root+'/devices',async c=>{
  const userId=await access(c)
  return ok(c,await getGuardianDevicesSyncView(c.env.DB,userId))
 })
}
