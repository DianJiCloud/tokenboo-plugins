import test from 'node:test'
import assert from 'node:assert/strict'
import { mediaTools } from '../test-support/approval.js'

const prompt = 'A red sailboat on a lake'
const reference = 'https://media.example/boat.jpg'
const url = 'https://media.example/clip.mp4'
const id = 'task-123'
const exec = { signal: new AbortController().signal }

function simulate(models, replies) {
  const requests = []
  const saved = []
  const tools = mediaTools(
    async (path, body) => {
      requests.push([path, body && JSON.parse(JSON.stringify(body))])
      const next = replies.shift()
      return Buffer.isBuffer(next) ? new Response(next) : Response.json(next)
    },
    () => models,
    async (_, bytes, ext) => {
      saved.push(bytes)
      return 'result.' + ext
    },
  )
  const run = async (name, args) => JSON.parse(await tools.find((t) => t.name === name).execute(args, exec))
  return { run, requests, saved }
}

for (const model of ['doubao-seedream-4.0', 'doubao-seedream-5.0-pro', 'qwen-image-2.1']) {
  test(model + ' handles image URLs, base64 and inline data with a reference', async () => {
    // Only the file signatures are needed to verify byte preservation and extension choice.
    const png = Buffer.from('89504e470d0a1a0a', 'hex')
    const jpeg = Buffer.from('ffd8ffe0', 'hex')
    const webp = Buffer.from('RIFF0000WEBP')
    const items = [
      { url: reference },
      { b64_json: png.toString('base64') },
      { url: 'data:image/jpeg;base64,' + jpeg.toString('base64') },
      { url: 'data:image/webp;base64,' + webp.toString('base64') },
    ]
    const { run, requests, saved } = simulate(
      { image: [model] },
      items.map((item) => ({ data: [item] })),
    )
    const args = { model, prompt }
    assert.deepEqual(await run('tokenboo_image', args), { model, url: reference })
    assert.deepEqual(requests[0], ['/v1/images/generations', { model, prompt, n: 1 }])
    for (const ext of ['png', 'jpg', 'webp']) {
      const image = await run('tokenboo_image', { ...args, image_url: reference })
      assert.equal(image.path, 'result.' + ext)
      assert.deepEqual(requests.at(-1), ['/v1/images/generations', { model, prompt, n: 1, image: reference }])
    }
    assert.deepEqual(saved, [png, jpeg, webp])
  })
}

const mp4 = Buffer.from('000000186674797069736f6d', 'hex')
const formats = [
  {
    models: ['doubao-seedance-2.0', 'doubao-seedance-2.5', 'doubao-seedance-2.6'],
    protocol: 'common',
    submit: (model, ref) => [
      '/v1/videos',
      {
        model,
        duration: 5,
        content: [
          { type: 'text', text: prompt },
          ...(ref ? [{ type: 'image_url', role: 'first_frame', image_url: { url: ref } }] : []),
        ],
      },
    ],
    query: '/v1/videos/' + id,
    replies: [{ id, status: 'queued' }, { id, status: 'completed' }, mp4],
  },
  {
    models: [
      'happywan',
      'wan3.0-video-1080p',
      'wan3.0-video-720p',
      'wan3.0-video-prime-1080p',
      'wan3.0-video-prime-720p',
    ],
    protocol: 'wan',
    submit: (model, ref) => [
      '/v1/video/generations',
      {
        model,
        input: { prompt, ...(ref && { media: [{ type: 'first_frame', url: ref }] }) },
        parameters: {
          duration: 5,
          ...(model !== 'happywan' && { resolution: model.endsWith('1080p') ? '1080P' : '720P' }),
        },
      },
    ],
    query: '/v1/video/generations/' + id,
    replies: [
      { output: { task_id: id } },
      { output: { task_status: 'SUCCEEDED', results: [{ video_url: url }] } },
    ],
  },
  {
    models: ['kling-2.6', 'kling-3.0', 'kling-3.0-omni', 'kling-3.0-turbo'],
    protocol: 'kling',
    submit: (model, ref) => [
      ref ? '/kling/v1/videos/image2video' : '/kling/v1/videos/text2video',
      { model, prompt, duration: 5, ...(ref && { image_url: ref }) },
    ],
    query: '/v1/videos/' + id,
    replies: [
      { data: { task_id: id } },
      { data: { task_status: 'succeed', task_result: { videos: [{ url }] } } },
    ],
  },
  {
    models: ['minimax-h3'],
    protocol: 'minimax-v2',
    submit: (model, ref) => {
      const content = [{ type: 'text', text: prompt }]
      if (ref) content.push({ type: 'image_url', role: 'first_frame', image_url: { url: ref } })
      return [
        '/v2/video_generation',
        { model, content, duration: 5, resolution: '768P', ...(!ref && { ratio: '16:9' }) },
      ]
    },
    query: '/v2/query/video_generation/' + id,
    replies: [{ task_id: id }, { task: { id, status: 'success', content: { url } } }],
  },
]

for (const format of formats) {
  for (const model of format.models) {
    test(model + ' submits once and retrieves the result with and without a first frame', async () => {
      for (const ref of [undefined, reference]) {
        const { run, requests, saved } = simulate({ video: [model] }, [...format.replies])
        const task = await run('tokenboo_video', {
          model,
          prompt,
          seconds: 5,
          ...(ref && { image_url: ref }),
        })
        assert.equal(task.protocol, format.protocol)
        assert.equal(task.id, id)
        const result = await run('tokenboo_video_status', { protocol: task.protocol, id: task.id })
        assert.equal(result.status, 'completed')
        const expected = [format.submit(model, ref), [format.query, undefined]]
        if (format.protocol === 'common') {
          expected.push([format.query + '/content', undefined])
          assert.equal(result.path, 'result.mp4')
          assert.deepEqual(saved, [mp4])
        } else {
          assert.equal(result.url, url)
          assert.deepEqual(saved, [])
        }
        assert.deepEqual(requests, expected)
      }
    })
  }
}
