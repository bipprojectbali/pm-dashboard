// Cross-project lists (tasks, dashboards, activity feed, phases, milestones,
// events) cannot call canReadProject per row, so they exclude locked projects
// by id instead. Kept apart from project-lock.ts because that module is
// imported lazily by db.ts and must not import the prisma client itself.
import { prisma } from './db'
import { computeLockState, getLockGraceDays, LOCKABLE_STATUSES } from './project-lock'

const DAY_MS = 86_400_000

// Ids of every project that is overdue-locked right now. One query narrows to
// lockable-status projects whose deadline is already past the grace window, then
// computeLockState confirms each one so the rule stays defined in one place.
export async function lockedProjectIds(now: Date = new Date()): Promise<string[]> {
  const graceDays = await getLockGraceDays()
  const candidates = await prisma.project.findMany({
    where: {
      status: { in: [...LOCKABLE_STATUSES] },
      archivedAt: null,
      endsAt: { not: null, lte: new Date(now.getTime() - graceDays * DAY_MS) },
    },
    select: { id: true, endsAt: true, status: true, archivedAt: true },
  })
  return candidates.filter((p) => computeLockState(p, graceDays, now).locked).map((p) => p.id)
}

// Prisma fragment `{ id: { notIn } }` for a Project filter; null when nothing is locked.
export async function notLockedProjectWhere(): Promise<{ id: { notIn: string[] } } | null> {
  const ids = await lockedProjectIds()
  return ids.length ? { id: { notIn: ids } } : null
}
