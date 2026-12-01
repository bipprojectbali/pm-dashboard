import { useMutation } from '@tanstack/react-query'
import { api } from './types'

export type RequestDecisionResult = { ok: boolean; deduped: boolean; notified: number }

// Shared by the locked detail screen and the list dialog so both hit the same
// endpoint and read `deduped` the same way (a repeat within 12h is still a success).
// Feedback is left to the caller: the screen toasts, the dialog renders inline.
export function useRequestDecision(projectId: string) {
  return useMutation({
    mutationFn: () => api<RequestDecisionResult>(`/api/projects/${projectId}/request-decision`, { method: 'POST' }),
  })
}
