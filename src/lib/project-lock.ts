// Overdue lock: a project whose deadline passed without disposition becomes
// read-only. The lock is a forcing function, not a penalty — being blocked is
// what makes an unhandled project impossible to ignore. Derived from endsAt on
// every read so it can never go stale; there is no stored lock column.
import { getSetting } from './app-settings'

export type LockStage = 'EXEMPT' | 'ON_TIME' | 'DUE_SOON' | 'OVERDUE' | 'ESCALATED' | 'LOCKED'

export type LockState = {
  stage: LockStage
  locked: boolean
  overdueDays: number
  graceDays: number
  lockAt: Date | null
}

export type LockableProject = {
  endsAt: Date | null
  status: string
  archivedAt: Date | null
}

export const LOCK_GRACE_SETTING_KEY = 'project.lockGraceDays'
export const DEFAULT_LOCK_GRACE_DAYS = 0
export const DUE_SOON_LEAD_DAYS = 7

const DAY_MS = 86_400_000
const CACHE_TTL_MS = 60_000

// ACTIVE, ON_HOLD and DRAFT lock. ON_HOLD / DRAFT are included so parking a
// project (or sending it back to draft) is not a way to dodge the lock; only a
// real disposition (COMPLETED / CANCELLED) or archiving exempts.
export const LOCKABLE_STATUSES = ['ACTIVE', 'ON_HOLD', 'DRAFT'] as const
const LOCKABLE_SET: ReadonlySet<string> = new Set(LOCKABLE_STATUSES)

// ponytail: escalation threshold derived from grace, add its own setting if
// teams need to tune the two independently.
export function escalateAfterDays(graceDays: number): number {
  return Math.max(1, Math.ceil(graceDays / 2))
}

export function computeLockState(project: LockableProject, graceDays: number, now: Date = new Date()): LockState {
  const exempt: LockState = {
    stage: 'EXEMPT',
    locked: false,
    overdueDays: 0,
    graceDays,
    lockAt: null,
  }
  if (!project.endsAt || project.archivedAt || !LOCKABLE_SET.has(project.status)) return exempt

  const elapsedMs = now.getTime() - project.endsAt.getTime()
  const overdueDays = Math.floor(elapsedMs / DAY_MS)
  // Boundary matches the frontend computeOverdue (red OVERDUE badge): overdue
  // only once now is strictly past endsAt, so with grace 0 the lock lands on
  // the same instant as the badge and the two can never disagree.
  const pastDeadline = elapsedMs > 0
  const lockAt = new Date(project.endsAt.getTime() + graceDays * DAY_MS)

  let stage: LockStage
  if (pastDeadline && overdueDays >= graceDays) stage = 'LOCKED'
  else if (pastDeadline && overdueDays >= escalateAfterDays(graceDays)) stage = 'ESCALATED'
  else if (pastDeadline) stage = 'OVERDUE'
  else if (overdueDays >= -DUE_SOON_LEAD_DAYS) stage = 'DUE_SOON'
  else stage = 'ON_TIME'

  return { stage, locked: stage === 'LOCKED', overdueDays, graceDays, lockAt }
}

let _cache: { value: number; expiresAt: number } | null = null

export async function getLockGraceDays(): Promise<number> {
  const now = Date.now()
  if (_cache && _cache.expiresAt > now) return _cache.value
  const raw = await getSetting(LOCK_GRACE_SETTING_KEY)
  const parsed = raw === null ? Number.NaN : Number(raw)
  const value = Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : DEFAULT_LOCK_GRACE_DAYS
  _cache = { value, expiresAt: now + CACHE_TTL_MS }
  return value
}

export function invalidateProjectLockCache(): void {
  _cache = null
}

export async function resolveLockState(project: LockableProject, now?: Date): Promise<LockState> {
  return computeLockState(project, await getLockGraceDays(), now)
}
