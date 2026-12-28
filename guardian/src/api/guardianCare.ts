import { apiRequest } from './client'

export interface GuardianNote {
  id: number
  content: string
  createdAt: string
}

const base = (userId: number) => `/api/v1/me/aac-users/${userId}/guardian-notes`

export const guardianCareApi = {
  listNotes: (userId: number) => apiRequest<GuardianNote[]>(base(userId)),
  addNote: (userId: number, content: string) =>
    apiRequest<GuardianNote>(base(userId), { method: 'POST', body: { content } }),
  updateNote: (userId: number, noteId: number, content: string) =>
    apiRequest<GuardianNote>(`${base(userId)}/${noteId}`, { method: 'PATCH', body: { content } }),
  deleteNote: (userId: number, noteId: number) =>
    apiRequest<void>(`${base(userId)}/${noteId}`, { method: 'DELETE' }),
}
