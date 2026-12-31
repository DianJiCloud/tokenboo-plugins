import { confirmGeneration } from './approval.js'
import { modelDetails, videoChoices } from './recipes.js'
import { safeReason } from './tokenboo.js'
import { randomUUID } from 'node:crypto'

import { currentFiles, mediaURL, imageType, userTurn } from './references.js'
import { imageRequest, videoRequest, protocols, describe, object, prepare } from './requests.js'
const maxJSON = 48 * 1024 * 1024
const maxVideo = 256 * 1024 * 1024
const text = { type: 'string' }
const protocol = { type: 'string', enum: protocols }
const generation = {
  model: text,
  params: {
    type: 'object',
    additionalProperties: true,
    description:
      'Optional native fields, without model. Request tokenboo_models with model for its example. Do not repeat top-level fields. For local images use @1, @2 etc. in image, url or uri fields.',
  },
  prompt: text,
  image_url: text,
  attachment_indices: {
    type: 'array',
    items: { type: 'integer' },
    description:
      'Alternatively, 1-based images from this user message in order, only as requested. Do not combine with @N.',
  },
}

async function bytes(res, limit) {
  if (!res.body || Number(res.headers.get('content-length')) > limit) {
    await res.body?.cancel()
    throw new Error('Missing or oversized Tokenboo response.')
  }
  let size = 0
  const chunks = []
  for await (const chunk of res.body) {
    size += chunk.length
    if (size > limit) throw new Error('Tokenboo response exceeds the download limit.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

async function json(res) {
  const body = (await bytes(res, maxJSON)).toString()
  return JSON.parse(body, (key, value, context) => {
    if (['id', 'task_id'].includes(key) && typeof value === 'number') return context.source
    return value
  })
}

function taskID(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,255}$/.test(id)) {
    throw new Error('Invalid Tokenboo video task id.')
  }
  return id
}

async function imageResult(res) {
  if (!res.headers.get('content-type')?.includes('text/event-stream')) return json(res)
  const data = []
  const stream = (await bytes(res, maxJSON)).toString()
  let incomplete = true
  for (const block of stream.split(/\r?\n\r?\n/)) {
    const body = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
    if (!body || body === '[DONE]') continue
    const item = JSON.parse(body)
    if (item.type === 'image_generation.partial_succeeded') data.push(item)
    if (item.type === 'image_generation.completed') incomplete = false
  }
  if (incomplete && !data.length) throw Error('Incomplete image stream.')
  return { data, incomplete }
}

async function imageOutput(item, save, exec) {
  if (item?.url?.startsWith('https://')) return { url: mediaURL(item.url) }
  const raw = item?.b64_json ?? item?.url?.match(/^data:image\/(?:png|jpeg|webp);base64,(.+)$/)?.[1]
  if (typeof raw !== 'string' || !raw)
    throw Error('Tokenboo returned no image. Do not resubmit automatically.')
  const buf = Buffer.from(raw, 'base64')
  return { path: await save(exec, buf, imageType(buf)) }
}

// Providers can put the task ID, state and final media in separate envelopes.
function taskOf(result) {
  const parts = [result?.task, result?.data?.output, result?.output, result?.data, result].filter(Boolean)
  const first = (fn) => parts.map(fn).find((value) => typeof value === 'string' && value.trim())
  const id = first((t) => t.task_id) ?? first((t) => t.id)
  let status = first((t) => t.task_status ?? t.taskStatus ?? t.state ?? t.status)
    ?.trim()
    .toLowerCase()
  if (['success', 'succeed', 'succeeded', 'ok', 'finished', 'done', 'complete'].includes(status))
    status = 'completed'
  if (['failure', 'fail', 'error'].includes(status)) status = 'failed'
  const url = first(
    (t) =>
      t.content?.video_url ??
      t.content?.url ??
      t.results?.[0]?.video_url ??
      t.video_url ??
      t.result_url ??
      t.task_result?.videos?.[0]?.url,
  )
  const reason = status === 'failed' ? first((t) => safeReason(t)) : undefined
  return { id, status, url, reason }
}

function tool(name, description, properties, required, run) {
  return {
    name,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) {
      if (
        !object(args) ||
        required.some((k) => typeof args[k] !== 'string' || !args[k].trim()) ||
        Object.entries(args).some(
          ([k, v]) =>
            !Object.hasOwn(properties, k) || (properties[k].type === 'string' && typeof v !== 'string'),
        )
      ) {
        throw new Error('Invalid arguments for ' + name)
      }
      exec.signal.throwIfAborted()
      return JSON.stringify(await run(args, exec))
    },
  }
}

// Never let the model choose an output path or replace a workspace file.
export async function saveMedia(ctx, exec, data, ext) {
  if (!exec.agent) throw new Error('A DSH workspace is required to save generated media.')
  let policy
  if (ctx.fs.sandboxMode !== undefined) {
    policy = ctx
      .get('sandboxPolicy')
      ?.resolve({ session: exec.agent.session, ...(exec.parent && { parent: exec.parent.token }) })
    if (!policy) throw new Error('The DSH sandbox policy is unavailable.')
  }
  const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
  const target = await ctx.fs.resolve('tokenboo-' + randomUUID() + '.' + ext, { cwd, signal: exec.signal })
  await ctx.fs.writeBytes(target, data, { kind: 'createIfAbsent' }, exec.signal, policy)
  return target.displayPath
}

// A missing pinned model must never silently switch a paid request to another model.
export function availableMedia({ image, video, chosen }) {
  const enabled = (kind, list) => (chosen?.[kind] ? list.filter((id) => id === chosen[kind]) : list)
  return { image: enabled('image', image), video: enabled('video', video) }
}

export function mediaTools(call, inventory, save, getStore, ask) {
  async function inputs(args, kind, exec) {
    const models = inventory()
    if (!models[kind].includes(args.model))
      throw new Error('Choose an available model using tokenboo_models.')
    return prepare(args, exec, getStore)
  }
  // A model can call the tool again with a different payload after an error.
  // Hold the failed operation for the current user turn, even if the model changes.
  const failures = new WeakMap()
  const reviewing = new WeakSet()
  async function create(path, body, exec) {
    const session = exec.agent?.session
    const event = userTurn(exec)
    const turn = event?.seq ?? event?.data?.id ?? event?.id ?? event
    const kind = path === '/v1/images/generations' ? 'image' : 'video'
    if (turn !== undefined && failures.get(session)?.denied === turn)
      throw Error('用户本轮未确认，已取消。等待用户提出新要求，勿重复询问。')
    if (turn !== undefined && failures.get(session)?.[kind] === turn)
      throw Error('本轮已尝试提交并遇到错误。请向用户说明原因，核对任务记录后再由用户决定。禁止改参数重试。')
    const signal = exec.signal
    if (session && reviewing.has(session)) throw Error('已有一份提示词正在等待确认。请勿重复提交。')
    if (session) reviewing.add(session)
    try {
      if (!(await confirmGeneration(ask, exec, kind, body, event))) {
        if (turn !== undefined) failures.set(session, { ...failures.get(session), denied: turn })
        throw Error('用户未确认或确认窗口已取消。未提交生成。请等待用户修改要求，勿重新发起。')
      }
      signal.throwIfAborted()
      const current = userTurn(exec)
      if ((event?.seq ?? event?.data?.id ?? event?.id) !== (current?.seq ?? current?.data?.id ?? current?.id))
        throw Error('对话已变化。请重新确认，未提交。')
      if (!inventory()[kind].includes(body.model)) throw Error('模型设置已变化，请重新确认。未提交。')
    } finally {
      if (session) reviewing.delete(session)
    }
    try {
      const res = await call(path, body, signal)
      if (kind === 'image') {
        const result = await imageResult(res)
        if (!Array.isArray(result?.data) || !result.data.length) throw Error('Missing image')
        return result
      }
      const task = taskOf(await json(res))
      return { ...task, id: taskID(task.id) }
    } catch (error) {
      if (turn !== undefined) failures.set(session, { ...failures.get(session), [kind]: turn })
      if (error.status >= 400 && error.status < 500) throw error
      throw new Error(
        (error.status ? error.message + '. ' : '') +
          'Tokenboo submission outcome unknown. Check task history and do not resubmit automatically.',
      )
    }
  }
  return [
    tool(
      'tokenboo_models',
      'Use skill tokenboo-dsh-media. Call before generating. Pass requested seconds and resolution to filter videos. Use only returned IDs. Pass model to get its exact tool example, limits and native params. Never change a requested model or duration.',
      { model: text, seconds: { type: 'integer', minimum: 1 }, resolution: text },
      [],
      async ({ model, seconds, resolution }, exec) => {
        const { image, video } = inventory()
        if (model) {
          const kind = image.includes(model) ? 'image' : video.includes(model) ? 'video' : null
          if (!kind) throw Error('Choose an available model using tokenboo_models.')
          if (kind === 'video' && (seconds !== undefined || resolution !== undefined)) {
            const choices = videoChoices([model], seconds, resolution)
            if (!choices.video.length) return choices
          }
          return modelDetails(model, kind, describe(model, kind), seconds, resolution)
        }
        const attachments = currentFiles(exec).map((b, i) => ({ index: i + 1, type: b.type }))
        return {
          image,
          ...videoChoices(video, seconds, resolution),
          ...(attachments.length && { attachments }),
        }
      },
    ),
    tool(
      'tokenboo_image',
      'Load tokenboo-dsh-media. Compose a refined visual prompt, never copy a raw request. This tool previews the prompt and requires human approval before billing. Never use for screenshot-to-code. Use tokenboo_models. Pass model and prompt, optional size and attachment_indices. Use params for native options. For editing use image:"@1" or an array of HTTPS URLs and @N references. Return every result. Never resubmit automatically.',
      { ...generation, size: text },
      ['model'],
      async (args, exec) => {
        const body = imageRequest(args.model, ...(await inputs(args, 'image', exec)))
        const result = await create('/v1/images/generations', body, exec)
        const images = []
        for (const item of result.data) images.push(await imageOutput(item, save, exec))
        return {
          model: args.model,
          ...(images.length === 1 ? images[0] : { images }),
          ...(result.incomplete && { warning: '图片流中断，已保留收到的图片。请勿重复提交。' }),
        }
      },
    ),
    tool(
      'tokenboo_video',
      'Load tokenboo-dsh-media. Refine the idea into a timed shot and camera prompt. This tool previews it and requires human approval before billing. First filter tokenboo_models by requested seconds. Use model, prompt, seconds, optional resolution and attachment_indices. The plugin builds the request. Only add params for advanced options. Do not retry errors or inspect plugin files. Keep id and protocol for tokenboo_video_status. Never repeat a pending or ambiguous submit.',
      { ...generation, protocol, seconds: { type: 'integer' }, resolution: text, ratio: text },
      ['model'],
      async (args, exec) => {
        const [mode, path, body] = videoRequest(
          args.model,
          args.protocol,
          ...(await inputs(args, 'video', exec)),
        )
        const { id, status, reason } = await create(path, body, exec)
        return { model: args.model, id, protocol: mode, status: status ?? 'queued', reason }
      },
    ),
    tool(
      'tokenboo_video_status',
      'Query an existing Tokenboo video with its id and protocol. Wait between checks. Return the completed file or HTTPS link. Never submit again to check progress.',
      { id: text, protocol },
      ['id'],
      async (args, exec) => {
        const id = taskID(args.id)
        const mode = args.protocol ?? 'common'
        if (!protocols.includes(mode)) throw new Error('Unknown video protocol.')
        const paths = { wan: '/v1/video/generations/', 'minimax-v2': '/v2/query/video_generation/' }
        const path = (paths[mode] ?? '/v1/videos/') + encodeURIComponent(id)
        const result = await json(await call(path, undefined, exec.signal))
        const { status, url, reason } = taskOf(result)
        const info = { id, protocol: mode, status, reason }
        if (!status) throw new Error('Missing video status for ' + id)
        if (status !== 'completed') return info
        const contentPath = '/v1/videos/' + encodeURIComponent(id) + '/content'
        if (url?.startsWith('https://') && new URL(url).pathname !== contentPath)
          return { ...info, url: mediaURL(url) }
        const res = await call(contentPath, undefined, exec.signal)
        const buf = await bytes(res, maxVideo)
        if (buf.toString('ascii', 4, 8) !== 'ftyp') throw new Error('Expected MP4 content for ' + id)
        return { ...info, path: await save(exec, buf, 'mp4') }
      },
    ),
  ]
}
