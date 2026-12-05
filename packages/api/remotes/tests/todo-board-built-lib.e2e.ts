import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Built-artifact mount smoke for the todoBoard Remote namespace: plain Node
 * boots the Host with the real TodoBoardService (temp SQLite path) and the
 * generated Client bundles, then drives the five incubator methods
 * (addThought / listIdeas / confirmProposal / rejectProposal /
 * requestIncubate) across the shared `/api` HTTP route. Mount-time
 * @Remote name clashes against Cordis Service reserved members surface here
 * as a host assembly failure, not a green build.
 */

const packageDir = fileURLToPath(new URL('..', import.meta.url))
const root = resolve(packageDir, '../../..')
const artifact = (path: string): string => join(root, path)
const artifactUrl = (path: string): string => pathToFileURL(artifact(path)).href

const requiredArtifacts = [
  'packages/client/connection/lib/client.js',
  'packages/client/connection/lib/index.js',
  'packages/api/remotes/lib/client.js',
  'packages/core/agent/lib/index.js',
  'packages/api/gateway/lib/client.js',
  'packages/api/gateway/lib/index.js',
  'packages/typert/registry/lib/client.js',
  'packages/typert/registry/lib/index.js',
  'packages/usage/todo-board/lib/index.js',
  'packages/usage/todo-board/lib/typert.host.js',
].every(path => existsSync(artifact(path)))

describe.skipIf(!requiredArtifacts)('todoBoard Remote built LIB mount', () => {
  it('mounts the namespace and drives the five incubator methods over real HTTP', async () => {
    const urls = Object.fromEntries(Object.entries({
      agent: 'packages/core/agent/lib/index.js',
      apiGatewayClient: 'packages/api/gateway/lib/client.js',
      apiGatewayHost: 'packages/api/gateway/lib/index.js',
      connectionClient: 'packages/client/connection/lib/client.js',
      connectionHost: 'packages/client/connection/lib/index.js',
      registryClient: 'packages/typert/registry/lib/client.js',
      registryHost: 'packages/typert/registry/lib/index.js',
      remotesClient: 'packages/api/remotes/lib/client.js',
      todoBoard: 'packages/usage/todo-board/lib/index.js',
      todoBoardTypert: 'packages/usage/todo-board/lib/typert.host.js',
    }).map(([key, path]) => [key, artifactUrl(path)]))
    const script = `
      import { createServer } from 'node:http'
      import { mkdtempSync } from 'node:fs'
      import { tmpdir } from 'node:os'
      import { join } from 'node:path'
      import { DatabaseSync } from 'node:sqlite'
      import * as cordis from '@deepseek-ai/cordis'

      const urls = ${JSON.stringify(urls)}
      const { Context } = cordis
      const { default: AgentRegistry } = await import(urls.agent)
      const connectionHost = await import(urls.connectionHost)
      const { default: TypertRemoteService } = await import(urls.apiGatewayHost)
      const { default: TypertRegistry } = await import(urls.registryHost)
      const { default: TodoBoardService } = await import(urls.todoBoard)
      const { TYPERT } = await import(urls.todoBoardTypert)

      const dbDir = mkdtempSync(join(tmpdir(), 'todo-board-e2e-'))
      const dbPath = join(dbDir, 'board.db')

      const routes = []
      const host = new Context()
      host.provide('webServer', {
        register(route) {
          routes.push(route)
          return () => { routes.splice(routes.indexOf(route), 1) }
        },
        tapIndex() { return () => {} },
        port: 0,
      })
      await host.plugin({ inject: connectionHost.inject, apply: connectionHost.apply })
      await host.plugin(TypertRegistry)
      await host.plugin(AgentRegistry)
      await host.plugin(TypertRemoteService)
      // Mount-time assertMethodAvailable lives in this plugin call: a @Remote
      // name clashing with a Cordis Service reserved member throws here.
      await host.plugin(TodoBoardService, { dbPath })
      host.typert.register(TYPERT)
      const mounted = typeof host.todoBoard.addThought === 'function'
        && typeof host.todoBoard.listIdeas === 'function'
        && typeof host.todoBoard.confirmProposal === 'function'
        && typeof host.todoBoard.rejectProposal === 'function'
        && typeof host.todoBoard.requestIncubate === 'function'

      if (routes.length !== 1 || routes[0].path !== '/api') {
        throw new Error('Connection did not register exactly one /api route')
      }
      const server = createServer((request, response) => { void routes[0].handler(request, response) })
      await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('HTTP server has no TCP address')
      const origin = 'http://127.0.0.1:' + String(address.port)

      const handoffs = new Map()
      globalThis.window = {
        __ModuleLoader__: {
          load(handoff) { handoffs.set(handoff.id, handoff) },
        },
      }
      globalThis.location = { hostname: '127.0.0.1', origin, search: '' }
      await import(urls.registryClient)
      await import(urls.connectionClient)
      await import(urls.apiGatewayClient)
      await import(urls.remotesClient)

      const instantiate = id => {
        const handoff = handoffs.get(id)
        if (handoff === undefined) throw new Error('missing Client bundle handoff ' + id)
        return handoff.factory(specifier => {
          if (specifier === '@deepseek-ai/cordis') return cordis
          throw new Error('unexpected Client external ' + specifier)
        })
      }
      const client = new Context()
      for (const id of [
        '@deepseek-ai/dsh-typert-registry',
        '@deepseek-ai/dsh-client-connection',
        '@deepseek-ai/dsh-api-gateway',
        '@deepseek-ai/dsh-api-remotes',
      ]) {
        const plugin = instantiate(id)
        await client.plugin({ inject: plugin.inject, apply: plugin.apply })
      }
      const remote = client.remote.todoBoard
      if (remote === undefined) throw new Error('todoBoard namespace missing on the client proxy')

      // Generated methods resolve to the RemoteResult envelope; the business
      // value of todoBoard methods is itself a { ok, value | error } union.
      const call = async (method, request) => {
        const envelope = await remote[method](request)
        return envelope && typeof envelope === 'object' && 'value' in envelope ? envelope.value : envelope
      }

      // Seed one todo through the wire, then drive the incubator methods.
      const must = res => {
        if (!res.ok) throw new Error('call failed: ' + JSON.stringify(res.error))
        return res.value
      }
      const added = await call('add', { text: '做一个关卡编辑器' })
      const todoId = must(added).item.id

      const badThought = await call('addThought', { todoId: 'nope', text: 'x' })
      const thought = await call('addThought', { todoId, text: ' 支持撤销重做 ' })

      const ideasBefore = await call('listIdeas', {})

      const reqTargeted = await call('requestIncubate', { id: todoId })
      const reqPool = await call('requestIncubate', {})

      // Simulate the incubator's proposal write-back directly in SQLite.
      const raw = new DatabaseSync(dbPath)
      raw.prepare(
        "INSERT INTO proposals (id, todo_id, requirement, plan, risks, status, created_at) VALUES ('p1', ?, '需求', '方案', '风险', 'pending', ?)",
      ).run(todoId, Date.now())
      raw.close()

      const rejected = await call('rejectProposal', { proposalId: 'p1', reason: '方案太重，先做最小闭环' })
      const badReject = await call('rejectProposal', { proposalId: 'p1', reason: 'again' })

      const raw2 = new DatabaseSync(dbPath)
      raw2.prepare(
        "INSERT INTO proposals (id, todo_id, requirement, plan, risks, status, created_at) VALUES ('p2', ?, '需求v2', '方案v2', '无', 'pending', ?)",
      ).run(todoId, Date.now())
      raw2.close()

      const confirmed = await call('confirmProposal', { proposalId: 'p2' })
      const ideasAfter = await call('listIdeas', {})
      const finalIdea = must(ideasAfter).ideas.find(idea => idea.id === todoId)

      const result = {
        mounted,
        badThoughtRejected: !badThought.ok && badThought.error.code === 'invalid',
        thought: must(thought).thought,
        ideaBefore: must(ideasBefore).ideas.find(idea => idea.id === todoId),
        reqTargeted: must(reqTargeted),
        reqPool: must(reqPool),
        rejected: must(rejected),
        badRejectedRefused: !badReject.ok,
        confirmed: must(confirmed),
        finalStatus: finalIdea?.incubationStatus,
        finalThoughtCount: finalIdea?.thoughtCount,
        finalThoughtSources: finalIdea?.thoughts.map(entry => entry.source),
      }

      await client.fiber.dispose()
      await new Promise((resolveClose, rejectClose) => server.close(error => {
        if (error === undefined) resolveClose()
        else rejectClose(error)
      }))
      await host.fiber.dispose()
      console.log(JSON.stringify(result))
    `

    const result = await runPlainNode(script)
    expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)
    const output = JSON.parse(result.stdout.trim().split('\n').at(-1) ?? '{}') as {
      mounted: boolean
      badThoughtRejected: boolean
      thought: { todoId: string; text: string; source: string }
      ideaBefore: { incubationStatus: string; thoughtCount: number }
      reqTargeted: { todoId: string }
      reqPool: { todoId: string }
      rejected: { proposal: { status: string }; thought: { source: string } }
      badRejectedRefused: boolean
      confirmed: { proposal: { status: string; confirmedAt: number } }
      finalStatus: string
      finalThoughtCount: number
      finalThoughtSources: string[]
    }
    expect(output.mounted).toBe(true)
    expect(output.badThoughtRejected).toBe(true)
    expect(output.thought).toMatchObject({ text: '支持撤销重做', source: 'user' })
    expect(output.ideaBefore).toMatchObject({ incubationStatus: 'pending', thoughtCount: 1 })
    expect(output.reqTargeted.todoId).toBe(output.thought.todoId)
    expect(output.reqPool.todoId).toBe(output.thought.todoId)
    expect(output.rejected.proposal.status).toBe('rejected')
    expect(output.rejected.thought.source).toBe('rejection')
    expect(output.badRejectedRefused).toBe(true)
    expect(output.confirmed.proposal.status).toBe('confirmed')
    expect(typeof output.confirmed.proposal.confirmedAt).toBe('number')
    expect(output.finalStatus).toBe('confirmed')
    expect(output.finalThoughtCount).toBe(2)
    expect(output.finalThoughtSources).toEqual(['user', 'rejection'])
  }, 60_000)
})

/** Execute one ESM script without tsx or a TypeScript loader. */
function runPlainNode(script: string): Promise<{
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
}> {
  return new Promise((resolveRun) => {
    execFile(process.execPath, ['--input-type=module', '-e', script], {
      cwd: packageDir,
      encoding: 'utf8',
      timeout: 55_000,
    }, (error, stdout, stderr) => {
      resolveRun({
        exitCode: error === null ? 0 : typeof error.code === 'number' ? error.code : null,
        stdout,
        stderr,
      })
    })
  })
}
