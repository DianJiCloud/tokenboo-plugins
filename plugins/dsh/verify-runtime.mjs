import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import * as tokenboo from './index.js'

// Use the selected DSH installation. No credentials or configuration from a user profile.
if (!process.argv[2]) throw Error('Pass a DSH runtime directory with node_modules/@deepseek-ai.')
const runtime = createRequire(resolve(process.argv[2], 'package.json'))
const load = (name) => import(pathToFileURL(runtime.resolve('@deepseek-ai/' + name)))
const { Context } = await load('cordis')
const { default: Auth } = await load('dsh-authorization')
const { default: Credentials } = await load('dsh-credentials-local')
const Pi = await load('dsh-llm-pi-ai')
const { default: LLM } = await load('dsh-llm')
const { default: Account } = await load('dsh-client-ui-connector-account')
const { default: AttachmentStore } = await load('dsh-attachment-local')
const { default: Commands } = await load('dsh-commands')
const { default: Tools } = await load('dsh-tools')
const Native = await load('dsh-tool-registry-native')
const { default: LocalFS } = await load('dsh-fs-local')
const key = 'dsh-tokenboo'
const dir = await mkdtemp(join(tmpdir(), 'dsh-native-'))
const ctx = new Context()
const use = (plugin, config) => (ctx.use ?? ctx.plugin).call(ctx, plugin, config)
let bearer = 'sk-dsh_' + 'x'.repeat(48)
const id = '12345678901234567'
const calls = []
const images = []

let expired = false
const good = Response.json.bind(Response)
globalThis.fetch = async (url, init) => {
  const req = new Request(url, init)
  const path = new URL(req.url).pathname
  calls.push(path)
  if (path === '/api/dsh/device')
    return good({
      device_code: 'a'.repeat(64),
      user_code: 'AAAA-BBBB-CCCC-DDDD',
      verification_uri_complete: 'https://tokenboo.com/connect/dsh?user_code=AAAA-BBBB-CCCC-DDDD',
      interval: 1,
      expires_in: 100,
    })
  if (path === '/api/dsh/token') {
    if (expired) return good({ error: 'invalid_grant' }, { status: 400 })
    if ((await req.text()).includes('grant_type=refresh_token')) bearer = 'sk-dsh_' + 'y'.repeat(48)
    return good({
      token_type: 'Bearer',
      access_token: bearer,
      refresh_token: 'c'.repeat(64),
      account_id: id,
      phone: '13800001234',
      expires_in: 3600,
    })
  }
  if (path === '/api/dsh/revoke') return new Response(null)
  assert.equal(req.headers.get('authorization'), 'Bearer ' + bearer)
  if (path === '/v1/models')
    return good({
      data: [
        {
          id: 'vision',
          kind: 'chat',
          supported_endpoint_types: ['openai'],
          modalities: { input: ['image', 'text'] },
          context_window: 64000,
          max_output_tokens: 393216,
          metadata: { thinking_level: 'low,high' },
        },
        { id: 'codemodel', kind: 'chat', supported_endpoint_types: ['openai_response'] },
        { id: 'draw', kind: 'image' },
        { id: 'other-image', kind: 'image' },
        { id: 'video', kind: 'video' },
        { id: 'second-video', kind: 'video' },
      ],
    })
  if (path === '/v1/chat/completions') {
    const body = await req.json()
    assert.equal(body.stream, true)
    assert.equal(body.max_completion_tokens ?? body.max_tokens, 16384)
    assert.equal(body.model, 'vision')
    assert.equal(body.tools?.length, 4)
    for (const name of ['tokenboo_image', 'tokenboo_video']) {
      const tool = body.tools.find((t) => t.function?.name === name)
      assert.equal(tool.function.parameters.properties.params.additionalProperties, true)
    }
    return new Response(
      [
        'data: ' +
          JSON.stringify({
            id: 'a',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'vision',
            choices: [{ index: 0, delta: { role: 'assistant', content: 'pong' }, finish_reason: null }],
          }),
        'data: ' +
          JSON.stringify({
            id: 'a',
            object: 'chat.completion.chunk',
            model: 'vision',
            created: 1,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
          }),
        'data: [DONE]',
        '',
      ].join('\n\n'),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  }
  if (path === '/v1/images/generations') images.push(await req.clone().json())
  if (path === '/v1/images/generations')
    return good({ data: [{ b64_json: Buffer.from('89504e470d0a1a0a00000000', 'hex').toString('base64') }] })
  if (path === '/v1/videos') return good({ id: 'task-10', status: 'queued' })
  if (path === '/v1/videos/task-10') return good({ id: 'task-10', status: 'completed' })
  if (path === '/v1/videos/task-10/content')
    return new Response(Buffer.from('000000186674797069736f6d', 'hex'))
  throw Error('Unexpected path ' + path)
}
try {
  ctx.provide('systemPrompt', { tools() {} })
  ctx.provide('workingDirectory', { ensure: async () => dir })
  await use(LLM)
  await use(Credentials, { path: join(dir, 'credential.yaml'), watch: false })
  await use(Auth)
  await use(Account)
  await use(Pi, {})
  await use(LocalFS, { cwd: dir })
  await use(AttachmentStore, { dshHome: dir })
  await use(Commands)
  await use(Tools)
  await use(Native)
  await use(tokenboo)
  const signal = AbortSignal.timeout(12000)
  const watch = ctx.connectorAccounts.watch(signal)
  async function settled() {
    while (!signal.aborted) {
      const { done, value } = await watch.next()
      if (done) break
      const { accounts } = value
      const entry = accounts.find((e) => e.key === key)
      assert(!JSON.stringify(entry).includes(bearer))
      if (entry && !entry.operation) {
        console.log('DSH', entry.display.phase, entry.display.failure)
        return entry
      }
    }
    throw Error('UI state timeout')
  }
  await settled()
  await ctx.connectorAccounts.start(key, 'login')
  const connected = await settled()
  assert.equal(connected.display.phase, 'connected')
  assert.equal((await ctx.llm.listModels('tokenboo'))[0].id, 'vision')
  assert.equal((await ctx.llm.listModels('tokenboo-responses'))[0].id, 'codemodel')
  console.log('Models', ctx.llm.listProviders())
  const exec = { signal, agent: {} }
  const invoke = async (name, params) => JSON.parse(await ctx.tools.get(name).execute(params, exec))
  assert.deepEqual(await invoke('tokenboo_models', {}), {
    image: ['draw', 'other-image'],
    video: ['video', 'second-video'],
  })
  assert.equal(connected.display.status, '138****1234')
  assert(!JSON.stringify(connected).includes('13800001234'))
  assert(!JSON.stringify(connected).includes(id))
  for (const kind of ['image', 'video']) {
    const auto = connected.display.notes.find((n) => n.button?.command.operation === 'model-' + kind + ':')
    assert.equal(auto?.text.zh, '自动（由文本模型选择）')
    assert.equal(auto.button.variant, 'primary')
  }
  assert(connected.display.notes.some((n) => n.button?.command.operation === 'model-image:draw'))
  assert(connected.display.notes.some((n) => n.button?.command.operation === 'model-video:video'))
  await ctx.connectorAccounts.start(key, 'model-image:draw')
  await settled()
  await ctx.connectorAccounts.start(key, 'model-video:video')
  await settled()
  assert.equal((await ctx.credentials.readRecord('tokenboo/account')).payload.chosen.image, 'draw')
  const agent = { session: { append() {} } }
  assert.deepEqual(
    ctx.commands.list(agent).map((c) => c.name),
    ['tb-image', 'tb-models', 'tb-status', 'tb-video'],
  )
  const direct = await ctx.commands.find(agent, 'tb-image').handler({ signal, agent, rawInput: 'a mountain' })
  assert.equal(direct.kind, 'success')
  assert(direct.text.includes('.png'))
  assert((await settled()).display.notes.some((note) => note.text.en?.includes('.png')))
  const png = await readFile(new URL('./icon.png', import.meta.url))
  const upload = { type: 'image', mediaType: 'image/png', data: png.toString('base64') }
  const pendingTurns = []
  agent.followup = (message) => pendingTurns.push(message)
  const routed = await ctx.commands.execute(agent, '/tb-image 用截图创建 HTML', [upload], signal)
  assert.equal(routed.result.kind, 'success', routed.result.text)
  assert.equal(pendingTurns.length, 1)
  assert.equal(images.length, 1)
  assert.equal(pendingTurns[0].content[1].type, 'image')
  exec.agent.session = { ownEvents: () => [{ type: 'user/message', data: pendingTurns[0] }] }
  await invoke('tokenboo_image', {
    model: 'draw',
    params: { prompt: 'edit', image: '@1', size: '1536x1024', seed: 0, watermark: false },
  })
  assert.match(images.at(-1).image, /^data:image\/(png|jpeg|webp);base64,/)
  assert.equal(images.at(-1).size, '1536x1024')
  assert.equal(images.at(-1).seed, 0)
  assert.equal(images.at(-1).watermark, false)
  const submitted = await ctx.commands.execute(agent, '/tb-image --model draw test image', [upload], signal)
  assert.equal(submitted.result.kind, 'success', submitted.result.text)
  assert.match(images.at(-1).image, /^data:image\/(png|jpeg|webp);base64,/)
  assert.deepEqual((await invoke('tokenboo_models', {})).attachments, [{ index: 1, type: 'image' }])
  exec.agent.session = {
    ownEvents: () => [{ type: 'user/message', data: { source: { kind: 'user' }, content: [] } }],
  }
  console.log('DSH native attachments, agent handoff and direct generation OK')
  const all = ctx.tools.getAll()
  assert.equal(all.length, 4)
  const chunks = []
  for await (const chunk of ctx.llm.stream({
    provider: 'tokenboo',
    model: 'vision',
    messages: [],
    tools: all.map(({ name, description, parameters }) => ({ name, description, parameters })),
    signal,
  }))
    chunks.push(chunk)
  assert(chunks.some((chunk) => chunk.type === 'text-delta' && chunk.text === 'pong'))
  assert.deepEqual(await invoke('tokenboo_models', {}), { image: ['draw'], video: ['video'] })
  await assert.rejects(invoke('tokenboo_image', { model: 'other-image', prompt: 'test' }), /available model/)
  await ctx.credentials.modifyRecord('tokenboo/account', (current) => ({
    ...current,
    payload: { ...current.payload, expires: 1 },
  }))
  const image = await invoke('tokenboo_image', { model: 'draw', prompt: 'a' })
  assert(
    (await ctx.credentials.resolve('DSH_TOKENBOO_ACCESS')).value === bearer,
    'Chat must use the new bearer after media refresh',
  )
  assert.deepEqual((await ctx.credentials.readRecord('tokenboo/account')).payload.chosen, {
    image: 'draw',
    video: 'video',
  })
  await ctx.connectorAccounts.start(key, 'model-video:')
  await settled()
  assert.equal((await ctx.credentials.readRecord('tokenboo/account')).payload.chosen.video, '')
  assert.deepEqual(await invoke('tokenboo_models', {}), { image: ['draw'], video: ['video', 'second-video'] })
  const task = await invoke('tokenboo_video', { model: 'second-video', prompt: 'a' })
  const video = await invoke('tokenboo_video_status', { id: task.id })
  for (const file of [image, video]) assert.equal((await readFile(file.path)).length, 12)
  // An unattended desktop eventually gets invalid_grant. A fresh login must be immediately available.
  expired = true
  await ctx.credentials.modifyRecord('tokenboo/account', (current) => ({
    ...current,
    payload: { ...current.payload, expires: 1 },
  }))
  await ctx.connectorAccounts.start(key, 'refresh')
  const inactive = await settled()
  assert.equal(inactive.display.phase, 'disconnected')
  assert.equal(ctx.llm.listProviders().length, 0)
  assert.equal(ctx.tools.getAll().length, 0)
  assert(!(await ctx.credentials.resolve('DSH_TOKENBOO_ACCESS')))
  assert(!(await ctx.credentials.readRecord('tokenboo/account')))
  expired = false
  await ctx.connectorAccounts.start(key, 'login')
  assert.equal((await settled()).display.phase, 'connected')
  await ctx.connectorAccounts.start(key, 'logout')
  assert.equal((await settled()).display.phase, 'disconnected')
  assert.equal(ctx.llm.listProviders().length, 0)
  assert.equal(ctx.tools.getAll().length, 0)
  await watch.return()
  assert.equal(calls.filter((path) => path === '/api/dsh/token').length, 4)
  assert.equal(calls.at(-1), '/api/dsh/revoke')
  console.log('OK')
} finally {
  await ctx.fiber.dispose()
  await rm(dir, { recursive: true, force: true })
}
