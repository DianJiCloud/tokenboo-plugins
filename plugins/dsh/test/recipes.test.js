import assert from 'node:assert/strict'
import test from 'node:test'
import { mediaTools } from '../test-support/approval.js'
import { availableMedia } from '../media.js'
import { endpoints, request } from '../tokenboo.js'

const seed = 'doubao-seedance-2.6'
const wan = 'wan3.0-video-720p'
const prompt = '三英战吕布'
const image = ['doubao-seedream-4.0', 'doubao-seedream-5.0-pro', 'qwen-image-2.1']
const video = [
  'doubao-seedance-2.0',
  'doubao-seedance-2.5',
  seed,
  'happywan',
  'kling-2.6',
  'kling-3.0',
  'kling-3.0-omni',
  'kling-3.0-turbo',
  'minimax-h3',
  wan,
  'wan3.0-video-1080p',
  'wan3.0-video-prime-720p',
  'wan3.0-video-prime-1080p',
]

function fixture(send) {
  const calls = []
  const models = { image, video, chosen: {} }
  const events = []
  const turn = () =>
    events.push({
      type: 'user/message',
      id: String(events.length),
      data: { source: { kind: 'user' }, content: [] },
    })
  turn()
  const exec = { signal: AbortSignal.timeout(5000), agent: { session: { ownEvents: () => events } } }
  const tools = mediaTools(
    async (path, body, signal) => {
      calls.push([path, JSON.parse(JSON.stringify(body ?? null))])
      if (send) return send(path, body, signal)
      return Response.json(
        path.includes('images') ? { data: [{ url: 'https://example.org/a.jpg' }] } : { id: 'job' },
      )
    },
    () => availableMedia(models),
  )
  const run = async (name, args) =>
    JSON.parse(await tools.find((t) => t.name === 'tokenboo_' + name).execute(args, exec))
  return { calls, run, models, turn }
}

test('3s selection excludes Seedance, keeps pinned choices and never submits an invalid duration', async () => {
  const { calls, run, models } = fixture()
  assert.deepEqual((await run('models', { model: seed, seconds: 3 })).video, [])
  assert.equal((await run('models', { model: wan, seconds: 3 })).example.seconds, 3)
  const options = await run('models', { seconds: 3 })
  assert.deepEqual(
    options.video,
    video.filter((m) => m.startsWith('wan') || m === 'happywan'),
  )
  assert.deepEqual((await run('models', { seconds: 3, resolution: '1080p' })).video, [
    'happywan',
    'wan3.0-video-1080p',
    'wan3.0-video-prime-1080p',
  ])
  for (const params of [
    { prompt, seconds: 3 },
    { prompt, duration: 3, generate_audio: false, watermark: false },
    { content: [{ type: 'text', text: prompt }], duration: 3 },
    { prompt, seconds: 31 },
    { prompt, seconds: 4.5 },
  ]) {
    await assert.rejects(run('video', { model: seed, params }), /doubao-seedance-2\.6.*4.*30/)
  }
  models.chosen.video = seed
  const pinned = await run('models', { seconds: 3 })
  assert.deepEqual(pinned.video, [])
  assert.match(JSON.stringify(pinned), /doubao-seedance-2\.6.*4.*30/)
  await assert.rejects(run('video', { model: wan, prompt, seconds: 3 }), /available model/)
  assert.equal(calls.length, 0)
  models.chosen.video = ''
  await run('video', { model: wan, prompt, seconds: 3 })
  assert.deepEqual(calls, [
    [
      '/v1/video/generations',
      { model: wan, input: { prompt }, parameters: { duration: 3, resolution: '720P' } },
    ],
  ])
})

test('each listed model has an executable example using the exact allowed ID', async () => {
  const { run, calls } = fixture()
  for (const model of [...image, ...video]) {
    const detail = await run('models', { model })
    assert.equal(detail.example.model, model)
    assert.ok(detail.example.prompt)
    await run(detail.kind, detail.example)
    assert.equal(calls.at(-1)[1].model, model)
  }
  assert.equal(calls.length, 16)
})

test('duration and resolution checks respect variants, native fields, lanes and aliases', async () => {
  const { run, calls, models } = fixture()
  const lane = 'Vendor/doubao-seedance-2.6:ch-3'
  models.video = [...video, lane]
  for (const [model, params] of [
    [lane, { seconds: '3' }],
    [seed, { duration: 5, seconds: 6 }],
    [seed, { duration: true }],
    ['doubao-seedance-2.0', { duration: 16 }],
    ['doubao-seedance-2.5', { resolution: '8K' }],
    ['minimax-h3', { duration: 4.5 }],
    ['minimax-h3', { resolution: '1080P' }],
    ['minimax-h3', { task: 'fl2va', target: { duration_seconds: 4 } }],
    [wan, { parameters: { duration: 1 } }],
    [wan, { parameters: { duration: 5, resolution: '1080P' } }],
    ['happywan', { duration: 46 }],
    [wan, { seconds: 5, parameters: { duration: 2 } }],
  ])
    await assert.rejects(run('video', { model, prompt, params }))
  assert.equal(calls.length, 0)
  await run('video', { model: lane, prompt, seconds: 4, params: { watermark: false, seed: 0 } })
  assert.deepEqual(calls[0][1], {
    model: lane,
    content: [{ type: 'text', text: prompt }],
    duration: 4,
    watermark: false,
    seed: 0,
  })
  await run('video', { model: seed, prompt, seconds: 30, resolution: '4K' })
  assert.equal(calls[1][1].resolution, '4k')
  await run('video', { model: 'minimax-h3', prompt, seconds: 4, resolution: '768p' })
  assert.equal(calls[2][1].resolution, '768P')
})

test('submission errors retain safe parameter details and block retries with a different body in that turn', async (t) => {
  const grant = { access: 'sk-dsh_' + 'q'.repeat(48) }
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(
      {
        error: {
          code: 'invalid_parameter',
          param: 'duration',
          message:
            'Duration must be between 4 and 30 seconds. Bearer ' +
            grant.access +
            ' https://example.org/?secret=x',
        },
      },
      { status: 400 },
    ),
  )
  const { run, calls, turn } = fixture((...args) => request(endpoints(), grant, ...args))
  const submit = () => run('video', { model: seed, prompt, seconds: 5 })
  await assert.rejects(submit(), (e) => {
    assert.match(e.message, /HTTP 400.*invalid_parameter.*duration.*between 4 and 30/)
    assert.doesNotMatch(e.message, /sk-dsh|secret=x/)
    return true
  })
  await assert.rejects(run('video', { model: seed, params: { prompt, duration: 6 } }), /本轮/)
  assert.equal(calls.length, 1)
  turn()
  await assert.rejects(submit(), /HTTP 400/)
  assert.equal(calls.length, 2)
})

test('unknown acceptance and failed task queries cannot trigger a second paid request', async () => {
  const { run, calls } = fixture(async (path, body) => {
    if (body) throw Error('lost connection')
    return Response.json({ id: 'old', status: 'failed', error: { message: 'Invalid reference frame' } })
  })
  await assert.rejects(run('video', { model: wan, prompt, seconds: 3 }), /do not resubmit/i)
  await assert.rejects(run('video', { model: seed, prompt, seconds: 5 }), /本轮/)
  const failed = await run('video_status', { id: 'old' })
  assert.equal(failed.status, 'failed')
  assert.match(failed.reason, /Invalid reference frame/)
  assert.equal(calls.length, 2)
})

test('3 seconds cannot reach the gateway via another duration field', async () => {
  const { run, calls } = fixture()
  for (const params of [
    { metadata: { duration: 3 } },
    { input: { duration: 3 } },
    { vendor_body: { duration: 3 } },
    { seconds: 4, metadata: { seconds: 3 } },
  ]) {
    await assert.rejects(run('video', { model: seed, prompt, params }))
  }
  assert.deepEqual(calls, [])
})

test('HTTP failures never reveal tokens, HTML bodies or unbounded diagnostic data', async (t) => {
  const responses = [
    new Response('<html>internal error</html>', { status: 502 }),
    Response.json({ error: { message: 'private info' } }, { status: 401 }),
    Response.json({ error: { message: 'x'.repeat(20000) } }, { status: 400 }),
    Response.json({ error: { message: 'authorization: secret' } }, { status: 400 }),
  ]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  for (const status of [502, 401, 400, 400]) {
    await assert.rejects(
      request(endpoints(), { access: 'fake' }, '/v1/videos', {}, AbortSignal.timeout(2000)),
      (e) => {
        assert.equal(e.status, status)
        assert.doesNotMatch(e.message, /private info|html|x{12}|secret/)
        return true
      },
    )
  }
})
