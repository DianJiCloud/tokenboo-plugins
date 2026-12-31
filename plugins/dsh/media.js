import { randomUUID } from 'node:crypto'

const maxJSON = 48 * 1024 * 1024
const maxVideo = 256 * 1024 * 1024
const protocols = ['common', 'wan', 'kling', 'minimax-v2']
const text = { type: 'string' }
const inputs = { model: text, prompt: text, image_url: text }
const protocol = { type: 'string', enum: protocols }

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

function mediaURL(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) throw new Error('Expected an HTTPS media URL.')
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Expected an HTTPS media URL.')
  return url.href
}

function imageType(buf) {
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (buf.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  throw new Error('Unsupported image data.')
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
  return { id, status, url }
}

// The catalog advertises openai_video for all four submission formats.
function modelProtocol(model) {
  const id = model.split('/').at(-1).toLowerCase()
  if (id.startsWith('minimax-h3')) return 'minimax-v2'
  if (id.startsWith('wan')) return 'wan'
  if (id.startsWith('kling-')) return 'kling'
  if (id.includes('seedance-')) return 'common'
}

function videoRequest(args, reference) {
  const { model, prompt, seconds, resolution, ratio } = args
  const mode = modelProtocol(model) ?? args.protocol ?? 'common'
  if (!protocols.includes(mode)) throw new Error('Unknown video protocol.')
  if (seconds !== undefined && (!Number.isSafeInteger(seconds) || seconds < 1))
    throw new Error('Expected positive seconds.')
  if (mode === 'wan') {
    const input = { prompt }
    if (reference) input.media = [{ type: 'first_frame', url: reference }]
    return [
      mode,
      '/v1/video/generations',
      { model, input, parameters: { duration: seconds, resolution, ratio } },
    ]
  }
  if (mode === 'kling') {
    if (!seconds) throw new Error('Kling requires seconds.')
    return [
      mode,
      '/kling/v1/videos/' + (reference ? 'image2video' : 'text2video'),
      { model, prompt, duration: seconds, image_url: reference, aspect_ratio: ratio, resolution },
    ]
  }
  if (mode === 'minimax-v2') {
    const content = [{ type: 'text', text: prompt }]
    if (reference) content.push({ type: 'image_url', role: 'first_frame', image_url: { url: reference } })
    return [
      mode,
      '/v2/video_generation',
      {
        model,
        content,
        duration: seconds,
        resolution: resolution ?? '768P',
        ratio: ratio ?? (reference ? undefined : '16:9'),
      },
    ]
  }
  return [mode, '/v1/videos', { model, prompt, seconds, resolution, ratio, input_reference: reference }]
}

function tool(name, description, properties, required, run) {
  return {
    name,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) {
      if (
        !args ||
        typeof args !== 'object' ||
        Array.isArray(args) ||
        required.some((k) => typeof args[k] !== 'string' || !args[k].trim()) ||
        Object.keys(args).some(
          (k) => !Object.hasOwn(properties, k) || (k !== 'seconds' && typeof args[k] !== 'string'),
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

export function mediaTools(call, inventory, save) {
  const check = (args, kind) => {
    if (!inventory()[kind].includes(args.model))
      throw new Error('Choose an available model using tokenboo_models.')
    if (args.image_url !== undefined) return mediaURL(args.image_url)
  }
  async function create(path, body, signal) {
    try {
      return await json(await call(path, body, signal))
    } catch (error) {
      if (error.message?.startsWith('Tokenboo HTTP 4')) throw error
      throw new Error(
        'Tokenboo submission outcome unknown. Check task history and do not resubmit automatically.',
      )
    }
  }
  return [
    tool(
      'tokenboo_models',
      'List Tokenboo image and video IDs permitted by the user’s current plugin settings. Always check before generation. Pick the best match when multiple models are offered.',
      {},
      [],
      async () => ({ image: inventory().image, video: inventory().video }),
    ),
    tool(
      'tokenboo_image',
      'Generate one billed image on Tokenboo when requested. Use an exact ID from tokenboo_models. Optional image_url is a public HTTPS reference image. Return the file or URL.',
      { ...inputs, size: text },
      ['model', 'prompt'],
      async (args, exec) => {
        const image = check(args, 'image')
        const result = await create(
          '/v1/images/generations',
          { model: args.model, prompt: args.prompt, n: 1, size: args.size, image },
          exec.signal,
        )
        const item = result?.data?.[0]
        if (item?.url?.startsWith('https://')) return { model: args.model, url: mediaURL(item.url) }
        const raw = item?.b64_json ?? item?.url?.match(/^data:image\/(?:png|jpeg|webp);base64,(.+)$/)?.[1]
        if (typeof raw !== 'string' || !raw)
          throw new Error('Tokenboo returned no image. Do not resubmit automatically.')
        const buf = Buffer.from(raw, 'base64')
        return { model: args.model, path: await save(exec, buf, imageType(buf)) }
      },
    ),
    tool(
      'tokenboo_video',
      'Submit one billed video when requested. Use an exact ID from tokenboo_models. Protocol is inferred for Seedance, Wan, Kling (requires seconds) and MiniMax H3. Keep the returned id and protocol. Use tokenboo_video_status to retrieve it. Never repeat a pending or ambiguous submit.',
      { ...inputs, protocol, seconds: { type: 'integer' }, ratio: text, resolution: text },
      ['model', 'prompt'],
      async (args, exec) => {
        const [mode, path, body] = videoRequest(args, check(args, 'video'))
        const result = await create(path, body, exec.signal)
        const { id, status } = taskOf(result)
        if (!id) throw new Error('Missing task ID. Check Tokenboo task history and do not resubmit.')
        return { model: args.model, id: taskID(id), protocol: mode, status: status ?? 'queued' }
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
        const { status, url } = taskOf(result)
        const info = { id, protocol: mode, status }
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
