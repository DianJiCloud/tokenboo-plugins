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
const { default: Questions } = await load('dsh-user-questions')
const { default: Skills } = await load('dsh-skill')
const SkillTool = await load('dsh-tool-skill')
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
        { id: 'doubao-seedance-2.6', kind: 'video' },
        { id: 'wan3.0-video-720p', kind: 'video' },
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
  if (path === '/v1/video/generations') {
    const body = await req.json()
    assert.deepEqual(body.parameters, { duration: 3, resolution: '720P' })
    assert.equal(body.model, 'wan3.0-video-720p')
    assert.match(body.input.prompt, /虎牢关/)
    return good({ output: { task_id: 'task-10', task_status: 'PENDING' } })
  }
  if (path === '/v1/video/generations/task-10') return good({ id: 'task-10', status: 'completed' })
  if (path === '/v1/videos/task-10/content')
    return new Response(Buffer.from('000000186674797069736f6d', 'hex'))
  throw Error('Unexpected path ' + path)
}
try {
  ctx.provide('systemPrompt', { tools() {} })
  ctx.provide('workingDirectory', { ensure: async () => dir, host: () => undefined })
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
  await use(Skills)
  await use(Questions)
  await use(tokenboo)
  const skillName = 'tokenboo-dsh-media'
  assert.equal(await ctx.skills.get(skillName), undefined)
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
  const skill = await ctx.skills.get(skillName)
  assert.ok(skill, 'Media skill must be registered after connecting')
  assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: false })
  const exec = { signal, agent: { id: 'review' } }
  ctx.provide('agents', { get: (id) => (id === 'review' ? exec.agent : undefined) })
  const approvals = []
  let allow = false
  ctx.on(
    'user-questions/request',
    async ({ questions: [q] }) => {
      approvals.push(q)
      return { answers: [{ id: q.id, selected: [allow ? q.intent.approve : q.intent.reject] }] }
    },
    { global: true },
  )
  const invoke = async (name, params) => JSON.parse(await ctx.tools.get(name).execute(params, exec))
  assert.deepEqual(await invoke('tokenboo_models', {}), {
    image: ['draw', 'other-image'],
    video: ['video', 'doubao-seedance-2.6', 'wan3.0-video-720p'],
    duration: { 'doubao-seedance-2.6': '4–30s', 'wan3.0-video-720p': '2–30s' },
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
  // The composer has no Tokenboo commands. Only agent tools are registered.
  const agent = { session: { append() {} } }
  assert.deepEqual(
    ctx.commands.list(agent).map((c) => c.name),
    [],
  )
  const png = await readFile(new URL('./icon.png', import.meta.url))
  const attachment = await ctx.attachments.saveImage({ data: png, mediaType: 'image/png' })
  const message = {
    source: { kind: 'user' },
    content: [
      { type: 'text', text: 'edit the reference' },
      { type: 'image', attachment },
    ],
  }
  let seq = 0
  exec.agent.session = { header: {}, ownEvents: () => [{ seq, type: 'user/message', data: message }] }
  await assert.rejects(
    invoke('tokenboo_image', { model: 'draw', prompt: 'red sail at sunrise over a misty lake' }),
    /未确认/,
  )
  assert.equal(approvals.length, 1)
  assert.equal(approvals[0].intent.kind, 'approval')
  assert.ok(approvals[0].detail.includes('red sail at sunrise'))
  seq++
  allow = true
  assert.equal(images.length, 0)
  await invoke('tokenboo_image', {
    model: 'draw',
    params: { prompt: 'edit', image: '@1', size: '1536x1024', seed: 0, watermark: false },
  })
  assert.match(images.at(-1).image, /^data:image\/(png|jpeg|webp);base64,/)
  assert.equal(images.at(-1).size, '1536x1024')
  assert.equal(images.at(-1).seed, 0)
  assert.equal(images.at(-1).watermark, false)
  assert.equal(images.length, 1)
  assert(connected.display.notes.every((note) => note.button?.command.operation.startsWith('model-')))
  assert.deepEqual((await invoke('tokenboo_models', {})).attachments, [{ index: 1, type: 'image' }])
  exec.agent.session = {
    header: {},
    ownEvents: () => [{ type: 'user/message', data: { source: { kind: 'user' }, content: [] } }],
  }
  console.log('No Tokenboo commands. Native agent attachments OK.')
  const all = ctx.tools.getAll()
  assert.equal(all.length, 4)
  await use(SkillTool)
  const loaded = await ctx.tools.get('skill').execute({ name: skillName }, exec)
  assert.match(loaded.content, /tokenboo_models/)
  assert.match(loaded.content, /tokenboo_video_status/)
  console.log('Bundled model-only skill loaded via DSH skill tool.')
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
  const selection = await invoke('tokenboo_models', { seconds: 3 })
  assert.deepEqual(selection.video, ['wan3.0-video-720p'])
  const prompt = '虎牢关前，低机位追拍四骑合围，赤色战袍在风沙中翻卷，镜头停在长戟交锋的一瞬。'
  await assert.rejects(invoke('tokenboo_video', { model: 'doubao-seedance-2.6', prompt, seconds: 3 }), /4–30/)
  assert.equal(approvals.length, 3)
  const task = await invoke('tokenboo_video', { model: selection.video[0], prompt, seconds: 3 })
  const video = await invoke('tokenboo_video_status', { id: task.id, protocol: task.protocol })
  assert.equal(approvals.length, 4)
  assert.ok(approvals.at(-1).detail.includes(prompt))
  assert.match(approvals.at(-1).detail, /3 秒/)
  assert.equal(calls.filter((path) => path === '/v1/videos').length, 0)
  assert.equal(calls.filter((path) => path === '/v1/video/generations').length, 1)
  assert.equal(calls.filter((path) => path === '/v1/video/generations/task-10').length, 1)
  console.log('3s preflight, native consent, one approved Wan payload and original task polling OK.')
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
  assert.deepEqual(
    ctx.tools.getAll().map((t) => t.name),
    ['skill'],
  )
  assert.equal(await ctx.skills.get(skillName), undefined)
  assert.equal(ctx.commands.list(agent).length, 0)
  assert(!(await ctx.credentials.resolve('DSH_TOKENBOO_ACCESS')))
  assert(!(await ctx.credentials.readRecord('tokenboo/account')))
  expired = false
  await ctx.connectorAccounts.start(key, 'login')
  assert.equal((await settled()).display.phase, 'connected')
  await ctx.connectorAccounts.start(key, 'logout')
  assert.equal((await settled()).display.phase, 'disconnected')
  assert.equal(ctx.llm.listProviders().length, 0)
  assert.deepEqual(
    ctx.tools.getAll().map((t) => t.name),
    ['skill'],
  )
  assert.equal(await ctx.skills.get(skillName), undefined)
  assert.equal(ctx.commands.list(agent).length, 0)
  await watch.return()
  assert.equal(calls.filter((path) => path === '/api/dsh/token').length, 4)
  assert.equal(calls.at(-1), '/api/dsh/revoke')
  console.log('OK')
} finally {
  await ctx.fiber.dispose()
  await rm(dir, { recursive: true, force: true })
}
