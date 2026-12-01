import { prisma } from './db'
import { recordLockActor } from './prisma-project-lock'
import { verifyProjectToken } from './project-access-tokens'
import { resolveLockState } from './project-lock'

// Auth context for the token-only `/api/agent/*` surface. Distinct from session
// auth (requireAuth): the project + scope come entirely from the pmt_ token, so
// an agent never passes projectId and can never touch another project.
export type AgentAuth =
  | { ok: true; projectId: string; scope: 'READ' | 'WRITE'; userId: string | null; tokenId: string }
  | { ok: false; status: 401 | 403; error: string; locked?: true }

// Error text for a token whose project is overdue-locked; the failure result
// also carries `locked: true`, which `deny` echoes in the body like the session side.
const PROJECT_LOCKED_TOKEN_ERROR = 'Project is locked: overdue without a decision. Only a system admin can reopen it.'

function readBearer(request: Request): string | null {
  const header = request.headers.get('authorization') ?? ''
  if (!header.startsWith('Bearer ')) return null
  const raw = header.slice('Bearer '.length).trim()
  return raw || null
}

export async function resolveAgentAuth(request: Request): Promise<AgentAuth> {
  // A project token is never a system admin, whoever created it. Recorded
  // explicitly so this surface can never pick up an admin actor.
  recordLockActor(false)
  const raw = readBearer(request)
  if (!raw?.startsWith('pmt_')) return { ok: false, status: 401, error: 'Unauthorized' }

  const result = await verifyProjectToken(raw)
  if (!result.ok) return { ok: false, status: 401, error: 'Unauthorized' }

  // Dangling-token guard: project may have been deleted after the token was issued.
  const project = await prisma.project.findUnique({
    where: { id: result.projectId },
    select: { id: true, endsAt: true, status: true, archivedAt: true },
  })
  if (!project) return { ok: false, status: 401, error: 'Unauthorized' }

  // Overdue-locked projects are readable by system admins only, and a project
  // token is never an admin (see recordLockActor above). Deny reads AND writes
  // here, at the one resolver every token surface (/api/agent/*, /mcp) shares,
  // so no handler can forget it. The guide route is the one exception: it holds
  // no project data (see /api/agent/guide in agent/project.route.ts).
  const lock = await resolveLockState(project)
  if (lock.locked) return { ok: false, status: 403, error: PROJECT_LOCKED_TOKEN_ERROR, locked: true }

  return {
    ok: true,
    projectId: result.projectId,
    scope: result.scope,
    userId: result.userId,
    tokenId: result.tokenId,
  }
}

// A pmt_ token's creator may have been deleted (userId null). Task/comment rows
// need a non-null author, so fall back to the project owner.
export async function resolveReporterId(projectId: string, userId: string | null): Promise<string> {
  if (userId) return userId
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { ownerId: true } })
  if (!project) throw new Error('Project not found')
  return project.ownerId
}

// True when the token may write. Callers return 403 on false.
export function canWrite(auth: { scope: 'READ' | 'WRITE' }): boolean {
  return auth.scope === 'WRITE'
}
