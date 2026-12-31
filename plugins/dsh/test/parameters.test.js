import test from 'node:test'
import assert from 'node:assert/strict'
import { mediaTools } from '../media.js'
import { availableMedia, mediaCommands } from '../commands.js'
import { catalog } from '../tokenboo.js'

const img = 'doubao-seedream-4.0',
  qwen = 'qwen-image-2.1',
  ark = 'doubao-seedance-2.6'
const wan = 'wan3.0-video-720p',
  kling = 'kling-3.0',
  mini = 'minimax-h3'
const url = 'https://example.org/a.png',
  url2 = 'https://example.org/b.png'
const ref = (n) => ({
  type: 'image',
  attachment: { attachmentId: String(n), mediaType: 'image/png', bytes: 9 },
})
const png = (n) => Buffer.from('89504e470d0a1a0a0' + n, 'hex')
const data = (n) => 'data:image/png;base64,' + png(n).toString('base64')
const turn = (...content) => ({ type: 'user/message', data: { source: { kind: 'user' }, content } })
function fixture(result) {
  const calls = [],
    read = [],
    events = [turn(ref(1)), turn(ref(2), ref(3))],
    queued = []
  const models = {
    image: [img, qwen, 'doubao-seedream-5.0-pro'],
    video: [ark, mini, kling, wan, 'happywan'],
    chosen: {},
  }
  const getStore = () => ({
    async readImage(ref) {
      read.push(ref.attachmentId)
      return { ref, data: png(ref.attachmentId) }
    },
  })
  const call = async (path, body) => {
    calls.push([path, body && JSON.parse(JSON.stringify(body))])
    if (path.includes('/images/')) return result ?? Response.json({ data: [{ url }, { url: url2 }] })
    return Response.json({
      id: 'job',
      status: body ? 'queued' : 'completed',
      video_url: 'https://example.org/a.mp4',
    })
  }
  const tools = mediaTools(
    call,
    () => availableMedia(models),
    async () => 'saved.png',
    getStore,
  )
  const cmds = mediaCommands(
    mediaTools(
      call,
      () => models,
      async () => 'saved.png',
      getStore,
    ),
    () => models,
    { sleep: async () => {} },
  )
  const exec = {
    signal: new AbortController().signal,
    agent: { session: { ownEvents: () => events }, followup: (m) => queued.push(m) },
  }
  const command = (kind) => cmds.find((c) => c.name === 'tb-' + kind)
  const run = (kind, rawInput, attachments = []) => command(kind).handler({ rawInput, ...exec, attachments })
  const use = async (kind, args) =>
    JSON.parse(await tools.find((t) => t.name === 'tokenboo_' + kind).execute(args, exec))
  return { command, calls, read, events, queued, models, tools, use, run }
}
test('DSH never sends catalog-scale output budgets by default, including Responses', () => {
  const data = [393216, '384000', 4096, 1048576].map((max_output_tokens, i) => ({
    id: 'chat' + i,
    kind: 'chat',
    supported_endpoint_types: [i === 3 ? 'openai_responses' : i === 2 ? 'openai_chat_completions' : 'openai'],
    context_window: 1000000,
    max_output_tokens,
  }))
  const { chat, responses } = catalog({ data })
  assert.deepEqual(
    chat.map((m) => m.maxTokens),
    [16384, 16384, 4096],
  )
  assert.equal(responses[0].maxTokens, 16384)
  assert.equal(chat[0].contextWindow, 1000000)
})

test('natural language commands hand the original prompt and attached blocks to the current agent once', async () => {
  const t = fixture()
  for (const kind of ['image', 'video']) {
    assert.equal(t.command(kind).input.attachments, true)
    const r = await t.run(kind, '根据这张截图生成 HTML', [ref(2)])
    assert.equal(r.kind, 'success', r.text)
    const message = t.queued.at(-1)
    assert.equal(message.role, 'user')
    assert.equal(message.source.kind, 'user')
    assert.deepEqual(message.content.at(-1), ref(2))
    assert.match(message.content[0].text, /根据这张截图生成 HTML/)
  }
  assert.equal(t.queued.length, 2)
  assert.equal(t.calls.length, 0)
  assert.equal(t.read.length, 0)
  for (const k of ['models', 'status']) assert(!t.command(k).input?.attachments)
})
test('explicit legacy commands still accept local attachments, publish all images and poll the original task', async () => {
  const t = fixture()
  assert.equal(
    (await t.run('image', '--model ' + img + ' change scene', [ref(1), ref(2)])).text,
    [img, url, url2].join('\n'),
  )
  assert.deepEqual(t.calls[0][1].image, [data(1), data(2)])
  assert.equal((await t.run('video', '--model ' + mini + ' 5 move', [ref(1)])).kind, 'success')
  assert.equal(t.calls[1][1].content[1].image_url.url, data(1))
  assert.equal(t.calls.length, 3)
  assert.equal(t.queued.length, 0)
})
test('the model supplies arbitrary native image parameters and refers to current-turn images by position', async () => {
  const t = fixture()
  const list = await t.use('models', {})
  assert.equal(list.attachments.length, 2)
  assert(!JSON.stringify(list).includes('attachmentId'))
  const params = {
    prompt: 'x',
    size: '2K',
    seed: 0,
    n: 2,
    watermark: false,
    sequential_image_generation_options: { max_images: 2 },
    image: ['@2', '@1'],
    future_field: { strength: 0.5 },
  }
  const answer = await t.use('image', { model: img, params })
  assert.deepEqual(answer.images, [{ url }, { url: url2 }])
  assert.deepEqual(t.calls[0][1], { model: img, ...params, image: [data(3), data(2)] })
  assert.deepEqual(params.image, ['@2', '@1'])
  assert.deepEqual(t.read.sort(), ['2', '3'])
  await t.use('image', {
    model: qwen,
    prompt: 'x',
    attachment_indices: [2],
    params: {
      seed: 0,
      negative_prompt: 'text',
      true_cfg_scale: 3.5,
      num_inference_steps: 20,
      extra_body: { enhance: false },
    },
  })
  assert.deepEqual(t.calls[1][1], {
    model: qwen,
    prompt: 'x',
    n: 1,
    image: data(3),
    seed: 0,
    negative_prompt: 'text',
    true_cfg_scale: 3.5,
    num_inference_steps: 20,
    extra_body: { enhance: false },
  })
})
test('all video families preserve native arguments and choose the matching endpoint', async () => {
  const t = fixture()
  const invoke = (model, params) => t.use('video', { model, params })
  const media = { type: 'image_url', role: 'first_frame', image_url: { url: '@1' } }
  const seed = {
    duration: 6,
    resolution: '720p',
    content: [
      { type: 'text', text: '波浪' },
      media,
      { type: 'video_url', role: 'reference_video', video_url: { url: 'https://example.org/v.mp4' } },
    ],
    generate_audio: false,
    seed: 0,
    watermark: false,
    tools: [{ type: 'web_search' }],
    custom_field: { a: [1, 2] },
  }
  await invoke(ark, seed)
  assert.deepEqual(t.calls[0], [
    '/v1/videos',
    {
      model: ark,
      ...seed,
      content: [seed.content[0], { ...media, image_url: { url: data(2) } }, seed.content[2]],
    },
  ])
  const w = {
    input: { prompt: 'x', negative_prompt: 'bad', media: [{ type: 'first_frame', url: '@2' }] },
    parameters: { audio: false, duration: 5, prompt_extend: false, seed: 0 },
    custom_top_level: { sku: 1 },
  }
  await invoke(wan, w)
  assert.deepEqual(t.calls[1], [
    '/v1/video/generations',
    { model: wan, ...w, input: { ...w.input, media: [{ type: 'first_frame', url: data(3) }] } },
  ])
  const happy = {
    input: { prompt: 'x', media: [{ type: 'reference_video', url: 'https://example.org/v.mp4' }] },
    parameters: { duration: -1, reference_task_type: 'edit' },
  }
  await invoke('happywan', happy)
  assert.deepEqual(t.calls[2], ['/v1/video/generations', { model: 'happywan', ...happy }])
  const k = {
    prompt: 'x',
    duration: 5,
    image_url: '@1',
    image_tail: '@2',
    aspect_ratio: '16:9',
    mode: 'pro',
    cfg_scale: 0.5,
    sound: 'on',
    camera_control: { type: 'left' },
  }
  await invoke(kling, k)
  assert.deepEqual(t.calls[3], [
    '/kling/v1/videos/image2video',
    { model: kling, ...k, image_url: data(2), image_tail: data(3) },
  ])
  const v2 = { content: [{ type: 'text', text: 'x' }], duration: 5, resolution: '2K', seed: 0 }
  await invoke(mini, v2)
  assert.deepEqual(t.calls[4], ['/v2/video_generation', { model: mini, ...v2 }])
  const v1 = {
    prompt: 'x',
    task: 'ref2va',
    target: { duration_seconds: 6, short_edge: 768 },
    conditions: [{ type: 'image', uri: '@2', role: 'reference' }],
  }
  assert.equal((await invoke(mini, v1)).protocol, 'common')
  assert.deepEqual(t.calls[5], [
    '/v1/videos',
    { model: mini, ...v1, conditions: [{ ...v1.conditions[0], uri: data(3) }] },
  ])
})
test('no stale references, bad combinations, local paths or overriding the pinned model / route', async () => {
  const t = fixture()
  t.models.chosen.image = img
  t.events.push(turn({ type: 'text', text: 'nothing' }))
  for (const params of [
    { n: 0 },
    { n: 129 },
    { model: qwen },
    { image: '@1' },
    { image: 'file:///abc' },
    { headers: {} },
    { endpoint: 'x' },
    { image: ['https://example.org/a', 'file:///abc'] },
    JSON.parse('{"__proto__":{"x":1}}'),
  ])
    await assert.rejects(t.use('image', { model: img, prompt: 'x', params }))
  await assert.rejects(t.use('image', { model: qwen, prompt: 'x' }))
  await assert.rejects(t.use('image', { model: img, prompt: 'x', attachment_indices: [1] }))
  await assert.rejects(
    t.use('video', { model: wan, params: { input: { prompt: 'x' }, parameters: { prompt_extend: false } } }),
  )
  await assert.rejects(t.use('video', { model: mini, prompt: 'x', seconds: 18 }))
  assert.equal(t.calls.length, 0)
})
test('image stream events preserve all completed items', async () => {
  const frames = [
    { type: 'image_generation.partial_succeeded', url },
    { type: 'image_generation.partial_succeeded', url: url2 },
    { type: 'image_generation.completed' },
  ]
  const t = fixture(
    new Response(frames.map((v) => 'data: ' + JSON.stringify(v) + '\n\n').join(''), {
      headers: { 'content-type': 'text/event-stream' },
    }),
  )
  const result = await t.use('image', { model: img, prompt: '海', params: { stream: true } })
  assert.deepEqual(result.images, [{ url }, { url: url2 }])
})
test('agent parameters accept new keys without a plugin update and forbid oversized references', async () => {
  const t = fixture()
  const body = { prompt: '@1 is text', n: 1, watermark: false, seed: 0, extension: { v: [true, 1, 2] } }
  await t.use('image', { model: img, params: body })
  assert.deepEqual(t.calls[0][1], { model: img, ...body })
  assert.equal(t.read.length, 0)
  const tooLarge = ref(2)
  tooLarge.attachment.bytes = 33 * 1024 * 1024
  t.events.push(turn(tooLarge))
  await assert.rejects(t.use('image', { model: img, params: { prompt: 'x', image: '@1' } }))
  assert.equal(t.calls.length, 1)
})
