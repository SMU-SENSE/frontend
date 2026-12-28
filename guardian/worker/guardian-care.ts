import type { Hono } from 'hono'
import { assertCsrf, HttpError, jsonBody, ok, requireSession, userOwned, type Env } from './common'

type NoteRow = { id: number; content: string; created_at: string }
const route = '/api/v1/me/aac-users/:userId/guardian-notes'

function formatNote(note: NoteRow) {
  return {
    id: note.id,
    content: note.content,
    createdAt: note.created_at.replace(' ', 'T') + 'Z',
  }
}

export function registerGuardianCare(app: Hono<{ Bindings: Env }>) {
  app.get(route, async c => {
    const session = await requireSession(c)
    const userId = Number(c.req.param('userId'))
    await userOwned(c, userId, session.account_id)
    const rows = await c.env.DB.prepare(
      'SELECT id, content, created_at FROM guardian_notes WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 50',
    ).bind(userId).all<NoteRow>()
    c.header('Cache-Control', 'private, no-store')
    return ok(c, rows.results.map(formatNote))
  })

  app.post(route, async c => {
    const session = await requireSession(c)
    await assertCsrf(c, session)
    const userId = Number(c.req.param('userId'))
    await userOwned(c, userId, session.account_id)
    const data = await jsonBody<{ content?: unknown }>(c)
    if (typeof data.content !== 'string' || !data.content.trim() || data.content.trim().length > 500) {
      throw new HttpError(400, '소통 기록은 1~500자로 입력해 주세요.', 'INVALID_NOTE')
    }
    const result = await c.env.DB.prepare(
      'INSERT INTO guardian_notes(user_id, author_account_id, content) VALUES(?,?,?)',
    ).bind(userId, session.account_id, data.content.trim()).run()
    const saved = await c.env.DB.prepare(
      'SELECT id, content, created_at FROM guardian_notes WHERE id=? AND user_id=?',
    ).bind(result.meta.last_row_id, userId).first<NoteRow>()
    if (!saved) throw new HttpError(500, '소통 기록을 저장하지 못했어요.')
    c.header('Cache-Control', 'private, no-store')
    return ok(c, formatNote(saved), 201)
  })

  app.patch(`${route}/:noteId`, async c => {
    const session = await requireSession(c)
    await assertCsrf(c, session)
    const userId = Number(c.req.param('userId'))
    await userOwned(c, userId, session.account_id)
    const noteId = Number(c.req.param('noteId'))
    if (!Number.isSafeInteger(noteId) || noteId < 1) throw new HttpError(400, '기록 번호가 올바르지 않아요.')
    const data = await jsonBody<{ content?: unknown }>(c)
    if (typeof data.content !== 'string' || !data.content.trim() || data.content.trim().length > 500) {
      throw new HttpError(400, '소통 기록은 1~500자로 입력해 주세요.', 'INVALID_NOTE')
    }
    const result = await c.env.DB.prepare(
      'UPDATE guardian_notes SET content=? WHERE id=? AND user_id=? AND author_account_id=?',
    ).bind(data.content.trim(), noteId, userId, session.account_id).run()
    if (!result.meta.changes) throw new HttpError(404, '수정할 소통 기록을 찾지 못했어요.', 'NOT_FOUND')
    const saved = await c.env.DB.prepare(
      'SELECT id, content, created_at FROM guardian_notes WHERE id=? AND user_id=? AND author_account_id=?',
    ).bind(noteId, userId, session.account_id).first<NoteRow>()
    if (!saved) throw new HttpError(404, '수정할 소통 기록을 찾지 못했어요.', 'NOT_FOUND')
    c.header('Cache-Control', 'private, no-store')
    return ok(c, formatNote(saved))
  })

  app.delete(`${route}/:noteId`, async c => {
    const session = await requireSession(c)
    await assertCsrf(c, session)
    const userId = Number(c.req.param('userId'))
    await userOwned(c, userId, session.account_id)
    const noteId = Number(c.req.param('noteId'))
    if (!Number.isSafeInteger(noteId) || noteId < 1) throw new HttpError(400, '기록 번호가 올바르지 않아요.')
    const result = await c.env.DB.prepare(
      'DELETE FROM guardian_notes WHERE id=? AND user_id=? AND author_account_id=?',
    ).bind(noteId, userId, session.account_id).run()
    if (!result.meta.changes) throw new HttpError(404, '삭제할 소통 기록을 찾지 못했어요.', 'NOT_FOUND')
    return c.body(null, 204)
  })
}
