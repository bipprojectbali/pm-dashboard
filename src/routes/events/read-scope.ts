import { prisma } from '../../lib/db'
import { notLockedProjectWhere } from '../../lib/project-lock.ids'
import { isSystemAdmin } from '../../lib/route-helpers'

// Prisma `where` fragment for GET /api/events: events without a project stay
// visible to everyone; events tied to a project follow canReadProject rules —
// member or INTERNAL/PUBLIC visibility, and never an overdue-locked project
// (system admins see all). Mirrors canReadProject without a per-row lookup.
export async function eventReadableWhere(auth: { userId: string; role: string }): Promise<Record<string, unknown>> {
  if (isSystemAdmin(auth.role)) return {}
  const memberOf = (
    await prisma.projectMember.findMany({ where: { userId: auth.userId }, select: { projectId: true } })
  ).map((m) => m.projectId)
  const visible = {
    OR: [{ id: { in: memberOf } }, { visibility: 'INTERNAL' as const }, { visibility: 'PUBLIC' as const }],
  }
  const unlocked = await notLockedProjectWhere()
  return { OR: [{ projectId: null }, { project: unlocked ? { AND: [visible, unlocked] } : visible }] }
}
