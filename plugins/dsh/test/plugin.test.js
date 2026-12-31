import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalog, endpoints, authorize, access, disconnect } from '../tokenboo.js'
import { mediaTools, saveMedia } from '../media.js'

const site = endpoints()
const fake = (n = 1) => ({
  token_type: 'Bearer',
  access_token: 'sk-dsh_' + String(n).repeat(48),
  refresh_token: String(n).repeat(64),
  account_id: '9007199254740993',
  phone: '13800001234',
  expires_in: 3600,
})
const code = '1234-5678-ABCD-EF00'
const challenge = {
  user_code: code,
  device_code: 'a'.repeat(64),
  interval: 1,
  expires_in: 600,
  verification_uri_complete: 'https://tokenboo.com/connect/dsh?user_code=' + code,
}
const inventory = {
  data: [
    {
      id: 'chat',
      kind: 'chat',
      supported_endpoint_types: ['openai'],
      context_window: 200000,
      modalities: { input: ['text', 'image'] },
    },
    { id: 'answer', kind: 'chat', supported_endpoint_types: ['openai_response'] },
    { id: 'paint', kind: 'image', supported_endpoint_types: ['openai'] },
    { id: 'clip', metadata: { category: 'video' } },
    { id: 'speech', kind: 'speech', supported_endpoint_types: ['openai'] },
  ],
}

test('maps only chat routes to the picker and keeps media separate', () => {
  const c = catalog(inventory)
  assert.deepEqual(c.chat, [{ id: 'chat', input: ['text', 'image'], contextWindow: 200000 }])
  assert.equal(c.responses[0].id, 'answer')
  assert.deepEqual(c.image, ['paint'])
  assert.deepEqual(c.video, ['clip'])
  assert.throws(() => catalog({ error: {} }))
  assert.throws(() => endpoints('http://insecure.test'))
})

test('device login respects slow_down and commits an opaque grant only once', async (t) => {
  const waits = [],
    calls = [],
    notices = [],
    records = []
  const responses = [
    Response.json(challenge),
    Response.json({ error: 'slow_down' }, { status: 400 }),
    Response.json({ error: 'authorization_pending' }, { status: 400 }),
    Response.json(fake()),
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(url)
    assert.equal(init.redirect, 'error')
    assert.equal(init.body.get('client_id'), 'tokenboo-dsh')
    return responses.shift()
  })
  await authorize(
    site,
    { signal: new AbortController().signal, notify: (n) => notices.push(n), commit: (r) => records.push(r) },
    async (ms) => waits.push(ms),
  )
  assert.deepEqual(waits, [1000, 6000, 6000])
  assert.equal(calls.length, 4)
  assert.equal(notices[0].code, code)
  assert.equal(JSON.stringify(notices).includes(challenge.device_code), false)
  assert.equal(records.length, 1)
  assert.equal(records[0].payload.account, '9007199254740993')
  assert.equal(records[0].payload.phone, '13800001234')
  assert.equal(JSON.stringify(notices).includes('13800001234'), false)
})
test('rejects substitute consent pages, cancellation and denied consent', async (t) => {
  const bad = {
    ...challenge,
    verification_uri_complete: challenge.verification_uri_complete.replace('/dsh', '/opencode'),
  }
  const queue = [
    Response.json(bad),
    Response.json(challenge),
    Response.json({ error: 'access_denied' }, { status: 400 }),
    Response.json(challenge),
  ]
  t.mock.method(globalThis, 'fetch', async () => queue.shift())
  const session = {
    signal: new AbortController().signal,
    notify() {},
    commit() {
      assert.fail('unexpected grant')
    },
  }
  await assert.rejects(authorize(site, session), /challenge/)
  await assert.rejects(
    authorize(site, session, async () => {}),
    /denied/,
  )
  const controller = new AbortController()
  await assert.rejects(
    authorize(site, {
      ...session,
      signal: controller.signal,
      notify() {
        controller.abort()
      },
    }),
    { name: 'AbortError' },
  )
})
test('concurrent access refreshes once under the DSH record lock and revocation uses the rotated token', async (t) => {
  let record,
    rotations = 0,
    lock = Promise.resolve()
  const store = {
    readRecord: async () => record,
    modifyRecord: (_key, fn) => (lock = lock.then(async () => (record = (await fn(record)) ?? record))),
    deleteRecord: async () => {
      record = undefined
    },
    unset: async () => {},
    set: async () => {},
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/device')) return Response.json(challenge)
    if (url.endsWith('/revoke')) {
      assert.equal(init.body.get('token'), fake(2).refresh_token)
      return new Response(null)
    }
    if (init.body.has('refresh_token')) rotations++
    return Response.json(fake(1 + rotations))
  })
  await authorize(
    site,
    {
      signal: new AbortController().signal,
      notify() {},
      commit(r) {
        record = r
      },
    },
    async () => {},
  )
  // Upgrade a valid pre-phone device grant once, even with two concurrent readers.
  delete record.payload.phone
  record.payload.chosen = { video: 'clip' }
  const results = await Promise.all([access(site, store), access(site, store)])
  assert.equal(rotations, 1)
  assert.equal(results[0].access, results[1].access)
  assert.equal(results[0].phone, '13800001234')
  assert.equal(results[1].chosen.video, 'clip')
  await disconnect(site, store)
  assert.equal(record, undefined)
})

test('media saves inline bytes and resumes a video without another create', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const requests = []
  const png = Buffer.from('89504e470d0a1a0a00000000', 'hex')
  const replies = [
    Response.json({ data: [{ b64_json: png.toString('base64') }] }),
    new Response('{"id":9007199254740993,"status":"queued"}'),
    Response.json({ status: 'completed' }),
    new Response(Buffer.from('000000186674797069736f6d', 'hex'), {
      headers: { 'content-type': 'video/mp4' },
    }),
  ]
  const tools = mediaTools(
    async (path, body) => {
      requests.push([path, body])
      return replies.shift()
    },
    () => catalog(inventory),
    async (_, buf, ext) => {
      const path = join(dir, 'test.' + ext)
      await writeFile(path, buf)
      return path
    },
  )
  const run = async (name, args) =>
    JSON.parse(
      await tools.find((x) => x.name === name).execute(args, { signal: new AbortController().signal }),
    )
  const image = await run('tokenboo_image', { model: 'paint', prompt: 'cat' })
  assert.deepEqual(await readFile(image.path), png)
  const task = await run('tokenboo_video', { model: 'clip', prompt: 'cat' })
  assert.equal(task.id, '9007199254740993')
  const file = await run('tokenboo_video_status', { id: task.id })
  assert.equal(file.status, 'completed')
  assert.equal((await readFile(file.path)).length, 12)
  await assert.rejects(run('tokenboo_video_status', { id: '../x' }))
  await assert.rejects(run('tokenboo_image', { model: 'clip', prompt: 'cat' }))
  assert.deepEqual(
    requests.map(([path]) => path),
    ['/v1/images/generations', '/v1/videos', '/v1/videos/' + task.id, '/v1/videos/' + task.id + '/content'],
  )
})

test('never replay an ambiguous paid submit and keep native video protocols distinct', async () => {
  let attempts = 0
  const tools = mediaTools(
    async (path, body) => {
      attempts++
      assert.equal(path, '/v1/video/generations')
      assert.equal(body.input.prompt, 'cat')
      throw new Error('connection closed')
    },
    () => catalog(inventory),
  )
  await assert.rejects(
    tools
      .find((x) => x.name === 'tokenboo_video')
      .execute({ model: 'clip', prompt: 'cat', protocol: 'wan' }, { signal: new AbortController().signal }),
    /do not resubmit/i,
  )
  assert.equal(attempts, 1)
})

test('media writes carry the session sandbox policy and cannot replace a file', async () => {
  const policy = { mode: 'workspace-write' }
  const exec = {
    agent: { session: 'test' },
    parent: { token: 'parent' },
    signal: new AbortController().signal,
  }
  const ctx = {
    workingDirectory: { ensure: async () => '/workspace' },
    fs: {
      sandboxMode: 'read-only',
      resolve: async (displayPath) => ({ displayPath }),
      writeBytes: async (target, data, flags, signal, actual) => {
        assert.match(target.displayPath, /^tokenboo-[0-9a-f-]+\.png$/)
        assert.deepEqual(flags, { kind: 'createIfAbsent' })
        assert.equal(actual, policy)
      },
    },
    get() {
      return undefined
    },
  }
  await assert.rejects(saveMedia(ctx, exec, Buffer.alloc(1), 'png'), /sandbox policy/i)
  ctx.get = (key) =>
    key === 'sandboxPolicy'
      ? {
          resolve(params) {
            assert.deepEqual(params, { session: 'test', parent: 'parent' })
            return policy
          },
        }
      : undefined
  await saveMedia(ctx, exec, Buffer.alloc(1), 'png')
})

test('video ids, statuses and results can be in different envelopes', async () => {
  const replies = [
    { id: 'trace', data: { output: { task_id: 'job-1', task_status: 'PENDING' } } },
    {
      data: {
        task_id: 'job-1',
        output: { taskStatus: 'SUCCEED', results: [{ video_url: 'https://media.example/test.mp4' }] },
      },
    },
    {
      task: { id: 'job-2' },
      state: 'DONE',
      data: { result_url: 'https://api.tokenboo.com:8443/v1/videos/job-2/content' },
    },
    { task: { id: 'job-3', status: 'FAILURE' } },
  ]
  const calls = []
  const tools = mediaTools(
    async (path, body) => {
      calls.push([path, body])
      if (path.endsWith('/content')) return new Response(Buffer.from('000000186674797069736f6d', 'hex'))
      return Response.json(replies.shift())
    },
    () => catalog(inventory),
    async () => '/ws/a.mp4',
  )
  const run = async (name, args) =>
    JSON.parse(
      await tools.find((x) => x.name === name).execute(args, { signal: new AbortController().signal }),
    )
  const job = await run('tokenboo_video', {
    model: 'clip',
    protocol: 'minimax-v2',
    prompt: 'cat',
    image_url: 'https://test.example/a.jpg',
  })
  assert.equal(job.id, 'job-1')
  assert.equal(calls[0][1].content[1].role, 'first_frame')
  assert.equal(
    (await run('tokenboo_video_status', { id: job.id, protocol: job.protocol })).url,
    'https://media.example/test.mp4',
  )
  assert.equal(calls[1][0], '/v2/query/video_generation/job-1')
  assert.equal((await run('tokenboo_video_status', { id: 'job-2' })).path, '/ws/a.mp4')
  assert.equal((await run('tokenboo_video_status', { id: 'job-3' })).status, 'failed')
  await assert.rejects(
    run('tokenboo_video', { model: 'clip', prompt: 'cat', image_url: 'file:///etc/hosts' }),
  )
  assert.equal(calls.length, 5)
})

test('direct commands respect preferences, per-call overrides and model protocol', async () => {
  const { mediaCommands } = await import('../commands.js')
  const models = { image: ['qwen-image-2.1', 'other'], video: ['minimax-h3'] }
  const chosen = {}
  const calls = []
  const tools = mediaTools(
    async (path, body) => {
      calls.push([path, body])
      if (path.includes('images')) return Response.json({ data: [{ url: 'https://example.org/a.png' }] })
      if (body) return Response.json({ task: { id: 'aaa', status: 'pending' } })
      return Response.json({
        task: { id: 'aaa', status: 'done', content: { url: 'https://example.org/a.mp4' } },
      })
    },
    () => models,
  )
  const notices = []
  const cmds = mediaCommands(tools, () => ({ ...models, chosen }), {
    publish: (name, value) => notices.push([name, value]),
    sleep: async () => {},
  })
  const run = (name, rawInput) =>
    cmds.find((c) => c.name === name).handler({ rawInput, signal: new AbortController().signal })
  assert.equal((await run('tb-image', 'a sunny day')).kind, 'error')
  assert.equal(calls.length, 0)
  chosen.image = 'qwen-image-2.1'
  chosen.video = 'minimax-h3'
  assert.match((await run('tb-image', 'a sunny day')).text, /a.png/)
  assert.equal(calls[0][1].model, chosen.image)
  assert.match((await run('tb-video', '5 sea waves')).text, /a.mp4/)
  assert(notices.some(([name, value]) => name === 'tb-video' && value.includes('/tb-status minimax-v2 aaa')))
  assert(notices.some(([name, value]) => name === 'tb-image' && value.includes('a.png')))
  assert.equal(calls[1][0], '/v2/video_generation')
  assert.equal(calls[1][1].duration, 5)
  assert.equal(calls[1][1].content[0].text, 'sea waves')
  assert.match((await run('tb-status', 'minimax-v2 aaa')).text, /a.mp4/)
  assert.equal((await run('tb-image', '--model other rainy day')).kind, 'success')
  assert.equal(calls[4][1].model, 'other')
  assert.equal(chosen.image, 'qwen-image-2.1')
  assert.equal((await run('tb-image', '--model missing no')).kind, 'error')
  assert.equal(calls.length, 5)
})

test('manual model restricts chat tools, auto lets the text model choose', async () => {
  const { availableMedia } = await import('../commands.js')
  const inv = { image: ['first', 'second'], video: ['clip'], chosen: { image: 'second' } }
  assert.deepEqual(availableMedia(inv).image, ['second'])
  assert.deepEqual(availableMedia(inv).video, ['clip'])
  inv.chosen.image = ''
  assert.deepEqual(availableMedia(inv).image, ['first', 'second'])
  inv.chosen.image = 'unavailable'
  assert.deepEqual(availableMedia(inv).image, [])
})

test('balance reads only the connected grant and distinguishes zero, missing consent and outages', async (t) => {
  const { balance } = await import('../tokenboo.js')
  const grant = { access: fake().access_token }
  const queue = [0, 12345, -3, '100', 1.5].map((balance_cny_cents) =>
    Response.json({ success: true, data: { balance_cny_cents, ignored: 'private' } }))
  queue.push(new Response(null, { status: 403 }), new Response(null, { status: 503 }))
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, site.api + '/api/dsh/balance')
    assert.equal(init.method, 'GET')
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers.Authorization, 'Bearer ' + grant.access)
    return queue.shift()
  })
  const read = () => balance(site, grant, AbortSignal.timeout(3000))
  assert.equal(await read(), '¥0.00')
  assert.equal(await read(), '¥123.45')
  assert.equal(await read(), '-¥0.03')
  await assert.rejects(read, /Invalid/)
  await assert.rejects(read, /Invalid/)
  assert.equal(await read(), null)
  await assert.rejects(read, /503/)
})

test('DSH resolves the icon, manifest and both localized documents with packaged screenshots', async () => {
  const pkg = JSON.parse(await readFile(new URL(import.meta.resolve('dsh-tokenboo/package.json'))))
  assert.ok(pkg.files.includes('docs'))
  const icon = await readFile(new URL(import.meta.resolve('dsh-tokenboo/icon')))
  assert.ok(icon.length > 0 && icon.length <= 256 * 1024)
  const documents = new Set()
  for (const language of ['zh', 'en']) {
    const locale = JSON.parse(await readFile(new URL(import.meta.resolve('dsh-tokenboo/locale/' + language + '.json'))))
    const file = new URL('../' + locale.meta.detail, import.meta.url)
    const md = await readFile(file, 'utf8')
    documents.add(md)
    const screenshots = [...md.matchAll(/!\[.*?\]\(([\w.-]+\.jpg)\)/g)]
    assert.ok(screenshots.length >= 2)
    for (const [, path] of screenshots)
      assert.equal((await readFile(new URL(path, file))).subarray(0, 3).toString('hex'), 'ffd8ff')
  }
  assert.equal(documents.size, 2)
})
