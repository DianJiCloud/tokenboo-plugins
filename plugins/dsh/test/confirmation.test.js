import assert from 'node:assert/strict'
import test from 'node:test'
import { mediaTools } from '../media.js'

const video = 'doubao-seedance-2.6',
  image = 'qwen-image-2.1'
const raw = '生成三英战吕布的视频，时长5秒'
const prompt = '夕阳下的虎牢关，吕布持戟迎战刘关张。低机位横移，马蹄扬起尘土，末秒定格在四骑交锋的全景。'
const args = {
  model: video,
  prompt,
  seconds: 5,
  ratio: '16:9',
  resolution: '720p',
  params: { generate_audio: false },
}
function harness(answer) {
  const requests = [],
    questions = []
  const controller = new AbortController()
  const session = {
    ownEvents: () => [
      {
        seq: 0,
        type: 'user/message',
        data: { source: { kind: 'user' }, content: [{ type: 'text', text: raw }] },
      },
    ],
  }
  const exec = { signal: controller.signal, agent: { session } }
  const tools = mediaTools(
    async (path, body) => {
      requests.push([path, body])
      return Response.json(
        body ? { id: 'job', data: [{ url: 'https://example.org/p.png' }] } : { status: 'queued' },
      )
    },
    () => ({ image: [image], video: [video] }),
    undefined,
    undefined,
    async (request) => {
      assert.equal(request.questions.length, 1)
      assert.equal(request.agent, exec.agent)
      assert.equal(request.wait, undefined)
      const [question] = request.questions
      questions.push(question)
      const reply = await answer(question)
      return { answers: [{ id: question.id, ...reply }] }
    },
  )
  const run = (kind, args) => tools.find((t) => t.name === 'tokenboo_' + kind).execute(args, exec)
  return { run, requests, questions, controller }
}

test('the final native prompt and parameters are reviewed before a single video POST', async () => {
  const ready = Promise.withResolvers(),
    approved = Promise.withResolvers()
  const t = harness(async (q) => {
    ready.resolve(q)
    await approved.promise
    return { selected: [q.intent.approve] }
  })
  const pending = t.run('video', args)
  const q = await ready.promise
  assert.equal(q.intent.kind, 'approval')
  assert.equal(q.intent.remember, undefined)
  for (const value of [prompt, video, '5 秒', '16:9', '720p', '关闭'])
    assert.ok(q.detail.includes(value), value)
  assert.deepEqual(t.requests, [])
  await assert.rejects(t.run('video', args), /确认/)
  approved.resolve()
  await pending
  assert.equal(t.requests.length, 1)
  assert.equal(t.requests[0][1].content[0].text, prompt)
  assert.equal(t.requests[0][1].duration, 5)
  await t.run('video_status', { id: 'job' })
  assert.equal(t.questions.length, 1)
})

test('images require new confirmation for each payload and show quantity, size and references', async () => {
  const t = harness((q) => ({ selected: [q.intent.approve] }))
  for (const text of ['晨雾中的红帆船，逆光，水面有细碎倒影。', '换成雪山湖泊的清晨，保留帆船的位置。'])
    await t.run('image', {
      model: image,
      prompt: text,
      size: '1024x1024',
      params: { n: 2, image: 'https://example.org/private.jpg?sig=secret' },
    })
  assert.equal(t.questions.length, 2)
  assert.notEqual(t.questions[0].id, t.questions[1].id)
  for (const [i, q] of t.questions.entries()) {
    assert.ok(q.detail.includes(t.requests[i][1].prompt))
    assert.match(q.detail, /2 张/)
    assert.match(q.detail, /1024x1024/)
    assert.match(q.detail, /参考/)
    assert.doesNotMatch(q.detail, /secret|example.org/)
  }
})

test('a refusal, skipped or disguised answer, stale approval, or canceled question cannot spend', async () => {
  for (const answer of [
    (q) => ({ selected: [q.intent.reject] }),
    () => ({ selected: [] }),
    (q) => ({ selected: [q.intent.approve], custom: '改一下' }),
    (q) => ({ id: 'other', selected: [q.intent.approve] }),
    () => {
      throw Error('dismissed')
    },
  ]) {
    const t = harness(answer)
    await assert.rejects(t.run('video', args), /未确认|取消/)
    await assert.rejects(t.run('video', args), /本轮/)
    assert.equal(t.questions.length, 1)
    assert.equal(t.requests.length, 0)
  }
  const t = harness((q) => {
    t.controller.abort()
    return { selected: [q.intent.approve] }
  })
  await assert.rejects(t.run('video', args))
  assert.equal(t.requests.length, 0)
})

test('no automatic approval through model args, verbatim user text or missing human interaction', async () => {
  const t = harness((q) => ({ selected: [q.intent.approve] }))
  for (const params of [
    { prompt: raw },
    { content: [{ type: 'text', text: raw }] },
    { prompt, confirmed: true },
  ])
    await assert.rejects(t.run('video', { model: video, params }))
  await assert.rejects(t.run('video', { ...args, confirmed: true }))
  await assert.rejects(t.run('video', { ...args, seconds: 3 }))
  assert.equal(t.questions.length, 0)
  assert.equal(t.requests.length, 0)
  const tools = mediaTools(
    () => {
      throw Error('unexpected submit')
    },
    () => ({ video: [video] }),
  )
  await assert.rejects(
    tools.find((x) => x.name === 'tokenboo_video').execute(args, { signal: new AbortController().signal }),
    /确认/,
  )
})
