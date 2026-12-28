import type { Hono } from 'hono'
import { initializeDefaultBoard } from './board-defaults'
import {assertCsrf, HttpError, jsonBody, ok, requireSession, userOwned, type AppContext, type Env} from './common'

const prefix = '/api/v1/me/aac-users/:userId/board'
function asCategory(row: Record<string, unknown>) {
  return {id:row.id,name:row.name,color:row.color,icon:row.icon??null,displayOrder:row.display_order}
}
function categoryIcon(value: unknown): string | null {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || value.trim().length > 16) {
    throw new HttpError(400, '카테고리 아이콘을 확인해 주세요.')
  }
  return value.trim()
}
function categoryColor(value: unknown): string {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new HttpError(400, '카테고리 색상은 #RRGGBB 형식이어야 해요.')
  }
  return value
}
function asCard(row: Record<string, unknown>) {
  return {
    id:row.id,categoryId:row.category_id,text:row.text,imageUrl:row.image_url,
    ttsText:row.tts_text,emergency:!!row.emergency,favorite:!!row.favorite,
    displayOrder:row.display_order,
  }
}
async function boardAccess(c: AppContext, mutation = false) {
  const session = await requireSession(c)
  if (mutation) await assertCsrf(c, session)
  const id = Number(c.req.param('userId'))
  const user = await userOwned(c, id, session.account_id)
  return {userId:id,user,session}
}
async function changed(c: AppContext, userId: number) {
  await c.env.DB.prepare('UPDATE aac_users SET board_version=board_version+1,updated_at=datetime(\'now\') WHERE id=?')
    .bind(userId).run()
}
async function categoryOwned(c:AppContext,userId:number,categoryId:number) {
  const row = await c.env.DB.prepare('SELECT * FROM board_categories WHERE id=? AND user_id=?')
    .bind(categoryId,userId).first<Record<string,unknown>>()
  if(!row) throw new HttpError(404,'분류를 찾을 수 없어요.','NOT_FOUND')
  return row
}
async function cardOwned(c:AppContext,userId:number,cardId:number) {
  const row = await c.env.DB.prepare('SELECT * FROM board_cards WHERE id=? AND user_id=?')
    .bind(cardId,userId).first<Record<string,unknown>>()
  if(!row) throw new HttpError(404,'카드를 찾을 수 없어요.','NOT_FOUND')
  return row
}
export function registerBoard(app:Hono<{Bindings:Env}>) {
  app.get(prefix,async c=>{
    const {userId,session}=await boardAccess(c)
    await initializeDefaultBoard(c.env.DB,userId)
    const user=await userOwned(c,userId,session.account_id)
    const [cats,cards]=await Promise.all([
      c.env.DB.prepare('SELECT * FROM board_categories WHERE user_id=? ORDER BY display_order,id').bind(userId).all<Record<string,unknown>>(),
      c.env.DB.prepare('SELECT * FROM board_cards WHERE user_id=? ORDER BY display_order,id').bind(userId).all<Record<string,unknown>>(),
    ])
    return ok(c,{
      aacUserId:userId,version:user.board_version,gridSize:user.grid_size,
      status:user.status,categories:cats.results.map(asCategory),cards:cards.results.map(asCard),
    })
  })
  app.post(prefix+'/restore',async c=>{
    const {userId}=await boardAccess(c,true)
    if (Number(c.req.header('Content-Length')??0)>200000) throw new HttpError(413,'백업 파일이 너무 커요.')
    const raw=await c.req.text()
    if(raw.length>200000) throw new HttpError(413,'백업 파일이 너무 커요.')
    let input: unknown
    try { input=JSON.parse(raw) } catch { throw new HttpError(400,'백업 파일 형식을 확인해 주세요.') }
    if(!input || typeof input!=='object') throw new HttpError(400,'백업 파일 형식을 확인해 주세요.')
    const data=input as {format?:unknown;categories?:unknown;cards?:unknown}
    if(data.format!=='malmoa-text-board-v1'||!Array.isArray(data.categories)||!Array.isArray(data.cards)||data.categories.length>100||data.cards.length>500)
      throw new HttpError(400,'지원하는 백업은 카테고리 100개, 카드 500개 이하여야 해요.')
    const categories=new Map<string,{name:string;color:string;icon:string|null}>()
    for(const item of data.categories){
      if(!item||typeof item!=='object'||typeof item.name!=='string'||!item.name.trim()||item.name.trim().length>50)
        throw new HttpError(400,'백업 카테고리 이름을 확인해 주세요.')
      const name=item.name.trim()
      if(!categories.has(name))categories.set(name,{name,color:item.color===''?'':categoryColor(item.color),icon:categoryIcon(item.icon)})
    }
    const cards=new Map<string,{category:string|null;text:string;ttsText:string|null;emergency:boolean;favorite:boolean}>()
    for(const item of data.cards){
      if(!item||typeof item!=='object'||typeof item.text!=='string'||!item.text.trim()||item.text.trim().length>80||
         (item.ttsText!=null&&(typeof item.ttsText!=='string'||item.ttsText.length>200))||
         (item.category!=null&&(typeof item.category!=='string'||!categories.has(item.category.trim())))||
         typeof item.emergency!=='boolean'||typeof item.favorite!=='boolean')
        throw new HttpError(400,'백업 카드 내용을 확인해 주세요.')
      const category=item.category==null?null:item.category.trim()
      const text=item.text.trim()
      const key=JSON.stringify([category,text])
      if(!cards.has(key))cards.set(key,{category,text,ttsText:item.ttsText??null,emergency:item.emergency,favorite:item.favorite})
    }
    const categoryJson=JSON.stringify([...categories.values()])
    const cardJson=JSON.stringify([...cards.values()])
    const results=await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO board_categories(user_id,name,color,icon,display_order)
        SELECT ?,json_extract(j.value,'$.name'),json_extract(j.value,'$.color'),json_extract(j.value,'$.icon'),
          (SELECT COALESCE(MAX(display_order),-1) FROM board_categories WHERE user_id=?)+1+CAST(j.key AS INTEGER)
        FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM board_categories b WHERE b.user_id=? AND b.name=json_extract(j.value,'$.name'))`)
        .bind(userId,userId,categoryJson,userId),
      c.env.DB.prepare(`WITH incoming AS (
        SELECT CAST(j.key AS INTEGER) AS n,json_extract(j.value,'$.text') AS text,
          json_extract(j.value,'$.ttsText') AS tts,json_extract(j.value,'$.emergency') AS emergency,json_extract(j.value,'$.favorite') AS favorite,
          (SELECT MIN(b.id) FROM board_categories b WHERE b.user_id=? AND b.name=json_extract(j.value,'$.category')) AS category_id
        FROM json_each(?) j
      )
      INSERT INTO board_cards(user_id,category_id,text,tts_text,emergency,favorite,display_order)
      SELECT ?,i.category_id,i.text,i.tts,i.emergency,i.favorite,
        (SELECT COALESCE(MAX(display_order),-1) FROM board_cards WHERE user_id=?)+1+i.n
      FROM incoming i WHERE NOT EXISTS(SELECT 1 FROM board_cards b WHERE b.user_id=? AND b.category_id IS i.category_id AND trim(b.text)=i.text)`)
        .bind(userId,cardJson,userId,userId,userId),
      c.env.DB.prepare("UPDATE aac_users SET board_version=board_version+1,updated_at=datetime('now') WHERE id=?").bind(userId),
    ])
    return ok(c,{categoriesAdded:results[0].meta.changes??0,cardsAdded:results[1].meta.changes??0})
  })
  app.post(prefix+'/categories',async c=>{
    const {userId}=await boardAccess(c,true)
    const input=await jsonBody<{name:string;color?:string;icon?:string|null;displayOrder?:number}>(c)
    if(!input.name?.trim()||input.name.length>50)throw new HttpError(400,'분류명을 확인해 주세요.')
    const result=await c.env.DB.prepare('INSERT INTO board_categories(user_id,name,color,icon,display_order) VALUES(?,?,?,?,?)')
      .bind(userId,input.name.trim(),categoryColor(input.color??'#47B492'),categoryIcon(input.icon),input.displayOrder??0).run()
    await changed(c,userId)
    return ok(c,asCategory((await categoryOwned(c,userId,Number(result.meta.last_row_id)))),201)
  })
  app.patch(prefix+'/categories/:categoryId',async c=>{
    const {userId}=await boardAccess(c,true)
    const id=Number(c.req.param('categoryId'))
    const old=await categoryOwned(c,userId,id)
    const input=await jsonBody<Partial<{name:string;color:string;icon:string|null;displayOrder:number}>>(c)
    if(input.name!==undefined&&(!input.name.trim()||input.name.length>50))throw new HttpError(400,'분류명을 확인해 주세요.')
    await c.env.DB.prepare('UPDATE board_categories SET name=?,color=?,icon=?,display_order=? WHERE id=?')
      .bind(input.name?.trim()??old.name,input.color===undefined?old.color:categoryColor(input.color),
        input.icon===undefined?old.icon:categoryIcon(input.icon),input.displayOrder??old.display_order,id).run()
    await changed(c,userId)
    return ok(c,asCategory((await categoryOwned(c,userId,id))))
  })
  app.delete(prefix+'/categories/:categoryId',async c=>{
    const {userId}=await boardAccess(c,true)
    const id=Number(c.req.param('categoryId'))
    await categoryOwned(c,userId,id)
    await c.env.DB.prepare('DELETE FROM board_categories WHERE id=?').bind(id).run()
    await changed(c,userId)
    return c.body(null,204)
  })
  app.post(prefix+'/cards',async c=>{
    const {userId}=await boardAccess(c,true)
    const i=await jsonBody<{
      categoryId:number;text:string;imageUrl?:string|null;ttsText?:string|null
      emergency?:boolean;displayOrder?:number
    }>(c)
    if(!i.text?.trim()||i.text.length>80||(i.ttsText?.length??0)>200)
      throw new HttpError(400,'AAC 카드 문장의 길이를 확인해 주세요.')
    if(i.categoryId!=null)await categoryOwned(c,userId,Number(i.categoryId))
    const r=await c.env.DB.prepare(
      'INSERT INTO board_cards(user_id,category_id,text,image_url,tts_text,emergency,display_order) VALUES(?,?,?,?,?,?,?)',
    ).bind(userId,i.categoryId??null,i.text.trim(),i.imageUrl??null,i.ttsText??null,i.emergency?1:0,i.displayOrder??0).run()
    await changed(c,userId)
    return ok(c,asCard(await cardOwned(c,userId,Number(r.meta.last_row_id))),201)
  })
  app.patch(prefix+'/cards/:cardId',async c=>{
    const {userId}=await boardAccess(c,true)
    const id=Number(c.req.param('cardId'))
    const old=await cardOwned(c,userId,id)
    const i=await jsonBody<Partial<{
      categoryId:number|null;text:string;imageUrl:string|null;ttsText:string|null;
      emergency:boolean;displayOrder:number
    }>>(c)
    if(i.categoryId!=null)await categoryOwned(c,userId,Number(i.categoryId))
    if(i.text!==undefined&&(!i.text.trim()||i.text.length>80))
      throw new HttpError(400,'AAC 카드 문장은 1~80자여야 해요.')
    await c.env.DB.prepare(
      'UPDATE board_cards SET category_id=?,text=?,image_url=?,tts_text=?,emergency=?,display_order=? WHERE id=?',
    ).bind(i.categoryId===undefined?old.category_id:i.categoryId,i.text??old.text,
      i.imageUrl===undefined?old.image_url:i.imageUrl,
      i.ttsText===undefined?old.tts_text:i.ttsText,
      i.emergency===undefined?old.emergency:(i.emergency?1:0),
      i.displayOrder??old.display_order,id).run()
    await changed(c,userId)
    return ok(c,asCard(await cardOwned(c,userId,id)))
  })
  app.patch(prefix+'/cards/:cardId/favorite',async c=>{
    const {userId}=await boardAccess(c,true)
    const id=Number(c.req.param('cardId'))
    await cardOwned(c,userId,id)
    const {favorite}=await jsonBody<{favorite:boolean}>(c)
    await c.env.DB.prepare('UPDATE board_cards SET favorite=? WHERE id=?').bind(favorite?1:0,id).run()
    await changed(c,userId)
    return ok(c,asCard(await cardOwned(c,userId,id)))
  })
  app.delete(prefix+'/cards/:cardId',async c=>{
    const {userId}=await boardAccess(c,true)
    const id=Number(c.req.param('cardId'))
    await cardOwned(c,userId,id)
    await c.env.DB.prepare('DELETE FROM board_cards WHERE id=?').bind(id).run()
    await changed(c,userId)
    return c.body(null,204)
  })
  app.get('/api/v1/me/aac-users/:userId/favorites',async c=>{
    const {userId}=await boardAccess(c)
    const rows=await c.env.DB.prepare('SELECT * FROM board_cards WHERE user_id=? AND favorite=1')
      .bind(userId).all<Record<string,unknown>>()
    return ok(c,rows.results.map(asCard))
  })
  app.get('/api/v1/me/aac-users/:userId/communication-profile',async c=>{
    const {userId,user}=await boardAccess(c)
    return ok(c,{
      aacUserId:userId,sentenceLevel:user.sentence_level,
      maxRecommendedSentenceWords:user.max_recommended_sentence_words,
      easyWordsPreferred:!!user.easy_words_preferred,
      abstractExpressionsRestricted:!!user.abstract_expressions_restricted,
      complexGrammarRestricted:!!user.complex_grammar_restricted,
      conciseDirectPreferred:!!user.concise_direct_preferred,
    })
  })
  app.patch('/api/v1/me/aac-users/:userId/communication-profile',async c=>{
    const {userId,user}=await boardAccess(c,true)
    const data=await jsonBody<Record<string,unknown>>(c)
    const pick=(field:string,existing:string)=> data[field]===undefined?user[existing]:(data[field]?1:0)
    const level=Number(data.sentenceLevel??user.sentence_level)
    if(level<1||level>4)throw new HttpError(400,'언어 수준은 1~4단계예요.')
    await c.env.DB.prepare(
      `UPDATE aac_users SET sentence_level=?,max_recommended_sentence_words=?,
      easy_words_preferred=?,abstract_expressions_restricted=?,
      complex_grammar_restricted=?,concise_direct_preferred=? WHERE id=?`,
    ).bind(level,data.maxRecommendedSentenceWords??user.max_recommended_sentence_words,
      pick('easyWordsPreferred','easy_words_preferred'),
      pick('abstractExpressionsRestricted','abstract_expressions_restricted'),
      pick('complexGrammarRestricted','complex_grammar_restricted'),
      pick('conciseDirectPreferred','concise_direct_preferred'),userId).run()
    const updated=await userOwned(c,userId,(await requireSession(c)).account_id)
    return ok(c,{
      aacUserId:userId,sentenceLevel:updated.sentence_level,
      maxRecommendedSentenceWords:updated.max_recommended_sentence_words,
      easyWordsPreferred:!!updated.easy_words_preferred,
      abstractExpressionsRestricted:!!updated.abstract_expressions_restricted,
      complexGrammarRestricted:!!updated.complex_grammar_restricted,
      conciseDirectPreferred:!!updated.concise_direct_preferred,
    })
  })
  app.patch('/api/v1/me/aac-users/:userId/sentence-level',async c=>{
    const {userId}=await boardAccess(c,true)
    const {level}=await jsonBody<{level:number}>(c)
    if(!Number.isInteger(level)||level<1||level>4)throw new HttpError(400,'언어 수준은 1~4단계예요.')
    await c.env.DB.prepare('UPDATE aac_users SET sentence_level=? WHERE id=?').bind(level,userId).run()
    return ok(c,{level})
  })
  app.patch('/api/v1/me/aac-users/:userId/status',async c=>{
    const {userId}=await boardAccess(c,true)
    const {status}=await jsonBody<{status:string}>(c)
    if(!['STABLE','EMERGENCY'].includes(status))throw new HttpError(400,'상태가 올바르지 않아요.')
    await c.env.DB.prepare('UPDATE aac_users SET status=? WHERE id=?').bind(status,userId).run()
    return ok(c,{status})
  })
}
