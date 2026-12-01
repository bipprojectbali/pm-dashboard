import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import Elysia from 'elysia'
import { buildTokenScopedServer } from '../../scripts/mcp/token-scoped-server'
import { resolveAgentAuth } from '../lib/agent-auth'
import { appLog } from '../lib/applog'

function readBearer(request: Request): string | null {
  const header = request.headers.get('authorization') ?? ''
  if (!header.startsWith('Bearer ')) return null
  const raw = header.slice('Bearer '.length).trim()
  return raw || null
}

// JSON-RPC server-error code (implementation-defined range) for a locked project.
const MCP_PROJECT_LOCKED_CODE = -32003

function unauthorized(message = 'Unauthorized'): Response {
  return new Response(
    JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }),
    { status: 401, headers: { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer' } },
  )
}

// Token-scoped HTTP MCP endpoint. A `pmt_` project access token authenticates
// the request and locks every tool to that token's project + scope. Stateless:
// a fresh McpServer + transport is built per request (the SDK forbids reusing a
// stateless transport). Distinct from the stdio MCP server (MCP_SECRET / NODE_ENV).
async function handleMcp(request: Request, parsedBody?: unknown): Promise<Response> {
  const raw = readBearer(request)
  if (!raw || !raw.startsWith('pmt_')) return unauthorized()

  // Same resolver as /api/agent/*, deliberately: it owns token verification,
  // the dangling-project guard, and the overdue-lock downgrade to READ. This
  // endpoint used to call verifyProjectToken directly and so handed a WRITE
  // token the write toolset on a locked project, while the REST surface refused
  // it — two answers to the same question.
  const auth = await resolveAgentAuth(request)
  if (!auth.ok) {
    if (auth.locked) return lockedResponse(auth)
    await appLog('warn', 'MCP token rejected')
    return unauthorized()
  }

  const ctx = { projectId: auth.projectId, scope: auth.scope, tokenId: auth.tokenId, userId: auth.userId }
  const server = buildTokenScopedServer(ctx)
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)
  await appLog('info', `MCP token tokenId=${ctx.tokenId} project=${ctx.projectId} scope=${ctx.scope}`)
  return transport.handleRequest(request, {
    parsedBody,
    authInfo: { token: raw, clientId: ctx.tokenId, scopes: [ctx.scope], extra: ctx },
  })
}

// 403 (not 401): the token is valid, the project is locked and tokens never get the admin exception.
function lockedResponse(auth: { error: string }): Response {
  return new Response(
    JSON.stringify({ jsonrpc: '2.0', error: { code: MCP_PROJECT_LOCKED_CODE, message: auth.error, data: { locked: true } }, id: null }),
    { status: 403, headers: { 'Content-Type': 'application/json' } },
  )
}

export function mcpRoutes() {
  return new Elysia()
    // Elysia auto-parses JSON bodies, so hand the already-parsed body to the
    // transport (it accepts parsedBody to avoid a second request.json()).
    .post('/mcp', ({ request, body }) => handleMcp(request, body))
    .get('/mcp', ({ request }) => handleMcp(request))
    .delete('/mcp', ({ request }) => handleMcp(request))
}
