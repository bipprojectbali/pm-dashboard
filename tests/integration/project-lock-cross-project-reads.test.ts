// An overdue-locked project is readable by system admins only. The per-project
// routes enforce this through canReadProject (project-lock-read-denial.test.ts);
// this file covers the surfaces that bypass it: project agent tokens (/api/agent,
// /mcp) and cross-project lists (tasks, dashboards, activity feed, phases,
// milestones, events).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { withLockBypass } from '../../src/lib/prisma-project-lock'
import { generateProjectToken } from '../../src/lib/project-access-tokens'
import { invalidateProjectLockCache, LOCK_GRACE_SETTING_KEY } from '../../src/lib/project-lock'
import { lockedProjectIds } from '../../src/lib/project-lock.ids'
import { createTestApp, createTestSession, prisma, seedTestUser } from '../helpers'

const app = createTestApp()
const DAY_MS = 86_400_000
const EMAILS = ['xp-member@example.com', 'xp-admin@example.com']

let memberSession = ''
let adminSession = ''
let lockedId = ''
let healthyId = ''
let lockedTaskId = ''
let lockedAgentToken = ''
let healthyAgentToken = ''
let lockedEventId = ''
let extraIds: string[] = []
let previousGrace: string | null = null

const get = (session: string, path: string) =>
  app.handle(new Request(`http://localhost${path}`, { headers: { cookie: `session=${session}` } }))
const agentGet = (token: string, path: string) =>
  app.handle(new Request(`http://localhost${path}`, { headers: { Authorization: `Bearer ${token}` } }))
const mcpCall = (token: string, method: string, params: unknown) =>
  app.handle(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
  )

async function makeToken(projectId: string, createdById: string) {
  const { raw, hash, prefix } = generateProjectToken()
  await prisma.projectAccessToken.create({
    data: { projectId, createdById, name: 'xp-token', tokenHash: hash, tokenPrefix: prefix, scope: 'WRITE', status: 'ACTIVE' },
  })
  return raw
}

beforeAll(async () => {
  const member = await seedTestUser(EMAILS[0], 'pass123', 'XP Member')
  const admin = await seedTestUser(EMAILS[1], 'pass123', 'XP Admin', 'SUPER_ADMIN')
  memberSession = await createTestSession(member.id)
  adminSession = await createTestSession(admin.id)

  const now = Date.now()
  const base = { ownerId: member.id, status: 'ACTIVE' as const, priority: 'MEDIUM' as const, visibility: 'PRIVATE' as const }
  const members = { create: [{ userId: member.id, role: 'OWNER' as const }, { userId: admin.id, role: 'MEMBER' as const }] }
  lockedId = (await prisma.project.create({ data: { ...base, name: 'XP Locked', description: 'x', endsAt: new Date(now + 30 * DAY_MS), members } })).id
  healthyId = (await prisma.project.create({ data: { ...base, name: 'XP Healthy', description: 'x', endsAt: new Date(now + 30 * DAY_MS), members } })).id

  // Fixtures are written while healthy; the data-layer lock guard rejects writes to a locked project.
  const task = (projectId: string, title: string) => ({
    projectId, reporterId: member.id, title, description: '', kind: 'TASK' as const, status: 'OPEN' as const, priority: 'MEDIUM' as const,
  })
  lockedTaskId = (await prisma.task.create({ data: task(lockedId, 'XP locked task') })).id
  const healthyTask = await prisma.task.create({ data: task(healthyId, 'XP healthy task') })
  for (const t of [lockedTaskId, healthyTask.id]) {
    await prisma.taskComment.create({ data: { taskId: t, authorId: member.id, authorTag: 'MEMBER', body: 'xp comment' } })
  }
  for (const projectId of [lockedId, healthyId]) {
    await prisma.projectPhase.create({ data: { projectId, title: `xp phase ${projectId}`, createdById: member.id } })
    await prisma.projectMilestone.create({ data: { projectId, title: `xp milestone ${projectId}` } })
  }
  const event = (projectId: string, title: string) => ({
    title, startsAt: new Date(now + DAY_MS), endsAt: new Date(now + 2 * DAY_MS), projectId, createdById: member.id,
  })
  lockedEventId = (await prisma.event.create({ data: event(lockedId, 'XP locked event') })).id
  await prisma.event.create({ data: event(healthyId, 'XP healthy event') })
  await prisma.event.create({ data: { ...event(healthyId, 'XP free event'), projectId: null } })
  // Lock boundary: none of these may be treated as locked (no deadline, or a real disposition).
  // ON_HOLD / DRAFT past deadline ARE locked (indexes 2-3 below), so they are not exempt.
  const past = new Date(now - 30 * DAY_MS)
  const boundary = [
    { name: 'XP NoDeadline', status: 'ACTIVE' as const, endsAt: null },
    { name: 'XP Completed', status: 'COMPLETED' as const, endsAt: past },
    { name: 'XP OnHold', status: 'ON_HOLD' as const, endsAt: past },
    { name: 'XP Draft', status: 'DRAFT' as const, endsAt: past },
  ]
  for (const b of boundary) {
    const p = await prisma.project.create({ data: { ...base, ...b, description: 'x', members } })
    extraIds.push(p.id)
    // Past-deadline fixtures are locked under default grace 0, so seed their task via bypass.
    await withLockBypass(() => prisma.task.create({ data: task(p.id, `${b.name} task`) }))
  }
  // PRIVATE project the member does not belong to: its events must stay hidden from the member.
  const priv = await prisma.project.create({
    data: { ...base, ownerId: admin.id, name: 'XP Private', description: 'x', endsAt: new Date(now + 30 * DAY_MS), members: { create: [{ userId: admin.id, role: 'OWNER' as const }] } },
  })
  extraIds.push(priv.id)
  await prisma.event.create({ data: event(priv.id, 'XP private event') })
  lockedAgentToken = await makeToken(lockedId, member.id)
  healthyAgentToken = await makeToken(healthyId, member.id)

  previousGrace = (await prisma.appSetting.findUnique({ where: { key: LOCK_GRACE_SETTING_KEY } }))?.value ?? null
  await prisma.appSetting.upsert({
    where: { key: LOCK_GRACE_SETTING_KEY },
    update: { value: '7' },
    create: { key: LOCK_GRACE_SETTING_KEY, value: '7' },
  })
  await prisma.project.update({ where: { id: lockedId }, data: { endsAt: new Date(now - 30 * DAY_MS) } })
  invalidateProjectLockCache()
})

afterAll(async () => {
  if (previousGrace === null) await prisma.appSetting.deleteMany({ where: { key: LOCK_GRACE_SETTING_KEY } })
  else await prisma.appSetting.update({ where: { key: LOCK_GRACE_SETTING_KEY }, data: { value: previousGrace } })
  invalidateProjectLockCache()
  const ids = [lockedId, healthyId, ...extraIds]
  await withLockBypass(async () => {
    await prisma.event.deleteMany({ where: { projectId: { in: ids } } })
    await prisma.event.deleteMany({ where: { title: 'XP free event' } })
    await prisma.projectAccessToken.deleteMany({ where: { projectId: { in: ids } } })
    await prisma.projectMilestone.deleteMany({ where: { projectId: { in: ids } } })
    await prisma.projectPhase.deleteMany({ where: { projectId: { in: ids } } })
    await prisma.taskComment.deleteMany({ where: { task: { projectId: { in: ids } } } })
    await prisma.task.deleteMany({ where: { projectId: { in: ids } } })
    await prisma.projectMember.deleteMany({ where: { projectId: { in: ids } } })
    await prisma.project.deleteMany({ where: { id: { in: ids } } })
  })
  await prisma.session.deleteMany({ where: { token: { in: [memberSession, adminSession] } } })
  await prisma.user.deleteMany({ where: { email: { in: EMAILS } } })
})

describe('lockedProjectIds', () => {
  test('contains the locked project and not the healthy one', async () => {
    const ids = await lockedProjectIds()
    expect(ids).toContain(lockedId)
    expect(ids).not.toContain(healthyId)
  })
})

describe('project agent tokens', () => {
  test.each(['/api/agent/tasks', '/api/agent/tasks/stats', '/api/agent/project'])('%s -> 403 locked', async (path) => {
    const res = await agentGet(lockedAgentToken, path)
    expect(res.status).toBe(403)
    expect((await res.json()).locked).toBe(true)
  })

  test('task detail -> 403 locked', async () => {
    expect((await agentGet(lockedAgentToken, `/api/agent/tasks/${lockedTaskId}`)).status).toBe(403)
  })

  test('/mcp -> 403 for a locked project token', async () => {
    const res = await mcpCall(lockedAgentToken, 'tools/call', { name: 'task_list', arguments: {} })
    expect(res.status).toBe(403)
  })

  test('guide stays reachable (no project data)', async () => {
    const res = await agentGet(lockedAgentToken, '/api/agent/guide')
    expect(res.status).toBe(200)
  })

  test('healthy project token is unaffected', async () => {
    expect((await agentGet(healthyAgentToken, '/api/agent/tasks')).status).toBe(200)
    expect((await agentGet(healthyAgentToken, '/api/agent/project')).status).toBe(200)
  })
})

describe('lock boundary', () => {
  test('null endsAt and COMPLETED stay visible; ON_HOLD and DRAFT past deadline are excluded', async () => {
    const titles = ((await (await get(memberSession, '/api/tasks?search=XP')).json()).tasks as { title: string }[]).map(
      (t) => t.title,
    )
    expect(titles).toContain('XP NoDeadline task')
    expect(titles).toContain('XP Completed task')
    expect(titles).not.toContain('XP OnHold task')
    expect(titles).not.toContain('XP Draft task')
    const ids = await lockedProjectIds()
    expect(ids).not.toContain(extraIds[0])
    expect(ids).not.toContain(extraIds[1])
    expect(ids).toContain(extraIds[2])
    expect(ids).toContain(extraIds[3])
  })
})

describe('grace setting override', () => {
  test('a larger project.lockGraceDays unlocks ON_HOLD past-deadline; removing it restores default grace 0', async () => {
    const setGrace = async (v: string | null) => {
      if (v === null) await prisma.appSetting.deleteMany({ where: { key: LOCK_GRACE_SETTING_KEY } })
      else await prisma.appSetting.upsert({ where: { key: LOCK_GRACE_SETTING_KEY }, update: { value: v }, create: { key: LOCK_GRACE_SETTING_KEY, value: v } })
      invalidateProjectLockCache()
    }
    try {
      await setGrace('365')
      expect(await lockedProjectIds()).not.toContain(extraIds[2])
      await setGrace(null)
      expect(await lockedProjectIds()).toContain(extraIds[2])
    } finally {
      await setGrace('7')
    }
  })
})

describe('event visibility beyond the lock', () => {
  test('events of a PRIVATE project the caller is not in are hidden; admin sees them', async () => {
    const titles = async (s: string) =>
      ((await (await get(s, '/api/events?limit=200')).json()).events as { title: string }[]).map((e) => e.title)
    expect(await titles(memberSession)).not.toContain('XP private event')
    expect(await titles(adminSession)).toContain('XP private event')
  })

  test('badge-stats follows the same scope (member total < admin total)', async () => {
    const m = await (await get(memberSession, '/api/events/badge-stats')).json()
    const a = await (await get(adminSession, '/api/events/badge-stats')).json()
    // locked event + private event are both upcoming and invisible to the member
    expect(a.total - m.total).toBeGreaterThanOrEqual(2)
  })
})

describe('cross-project lists', () => {
  test('GET /api/tasks hides locked tasks from a member, admin still sees them', async () => {
    const titles = async (session: string) =>
      ((await (await get(session, '/api/tasks?search=XP&limit=200')).json()).tasks as { title: string }[]).map((t) => t.title)
    const m = await titles(memberSession)
    expect(m).toContain('XP healthy task')
    expect(m).not.toContain('XP locked task')
    const a = await titles(adminSession)
    expect(a).toContain('XP healthy task')
    expect(a).toContain('XP locked task')
  })

  test('GET /api/me/team-activity hides locked project comments', async () => {
    const m = await (await get(memberSession, '/api/me/team-activity?limit=100')).json()
    const projects = new Set(m.activity.map((i: { project: { id: string } }) => i.project.id))
    expect(projects.has(lockedId)).toBe(false)
    expect(projects.has(healthyId)).toBe(true)
    const a = await (await get(adminSession, '/api/me/team-activity?limit=100')).json()
    expect(a.activity.some((i: { project: { id: string } }) => i.project.id === lockedId)).toBe(true)
  })

  test('GET /api/phases and /api/milestones hide locked projects, admin keeps them', async () => {
    const mp = (await (await get(memberSession, '/api/phases')).json()).phases as { projectId: string }[]
    expect(mp.some((p) => p.projectId === lockedId)).toBe(false)
    expect(mp.some((p) => p.projectId === healthyId)).toBe(true)
    const mm = (await (await get(memberSession, '/api/milestones')).json()).milestones as { projectId: string }[]
    expect(mm.some((p) => p.projectId === lockedId)).toBe(false)
    expect(mm.some((p) => p.projectId === healthyId)).toBe(true)
    const ap = (await (await get(adminSession, '/api/phases')).json()).phases as { projectId: string }[]
    expect(ap.some((p) => p.projectId === lockedId)).toBe(true)
    const am = (await (await get(adminSession, '/api/milestones')).json()).milestones as { projectId: string }[]
    expect(am.some((p) => p.projectId === lockedId)).toBe(true)
  })

  test('GET /api/events hides locked project events, keeps project-less ones', async () => {
    const titles = async (s: string) =>
      ((await (await get(s, '/api/events?limit=200')).json()).events as { title: string }[]).map((e) => e.title)
    const m = await titles(memberSession)
    expect(m).toContain('XP healthy event')
    expect(m).toContain('XP free event')
    expect(m).not.toContain('XP locked event')
    expect(await titles(adminSession)).toContain('XP locked event')
  })

  test('GET /api/events/:id -> 403 for member, 200 for admin', async () => {
    expect((await get(memberSession, `/api/events/${lockedEventId}`)).status).toBe(403)
    expect((await get(adminSession, `/api/events/${lockedEventId}`)).status).toBe(200)
  })

  test('dashboard-stats counts the same unlocked set as the task list for a member', async () => {
    const stats = await (await get(memberSession, '/api/tasks/dashboard-stats')).json()
    const list = await (await get(memberSession, '/api/tasks?limit=1')).json()
    expect(stats.total).toBe(list.total)
    const scoped = await get(memberSession, `/api/tasks/dashboard-stats?projectId=${lockedId}`)
    expect(scoped.status).toBe(403)
  })
})
