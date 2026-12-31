import { bare, recipe, videoSettings } from './recipes.js'
import { mediaURL, readReferences } from './references.js'

export const protocols = ['common', 'wan', 'kling', 'minimax-v2']
function protocolOf(model) {
  const known = recipe(model)
  if (known?.protocol) return known.protocol
  const id = bare(model)
  if (id.startsWith('minimax-h3')) return 'minimax-v2'
  if (id === 'happywan' || id.startsWith('wan')) return 'wan'
  if (id.startsWith('kling-')) return 'kling'
  if (id.includes('seedance-')) return 'common'
}

export function describe(model, kind) {
  if (kind === 'image')
    return bare(model).includes('qwen-image')
      ? 'prompt, image (URL or array), size, seed, num_inference_steps, true_cfg_scale, negative_prompt, extra_body for extensions'
      : 'prompt, image (URL or array), size, n, seed, guidance_scale, watermark, output_format, response_format, sequential_image_generation and options, tools'
  switch (protocolOf(model)) {
    case 'wan':
      return 'input:{prompt,negative_prompt,media:[{type,url}]}, parameters:{duration,resolution,ratio,audio,seed,watermark,prompt_extend}. Omit prompt_extend on text-only wan3.0-video-720p. HappyWan supports reference_task_type.'
    case 'kling':
      return 'prompt, duration, image_url, image_tail, aspect_ratio, mode, sound, cfg_scale, camera_control, multi_prompt, video_url'
    case 'minimax-v2':
      return 'content:[{type:"text",text},{type:"image_url",role,image_url:{url}}], resolution (768P or 2K), duration (4-15), ratio. V1 uses prompt, task, conditions:[{type,uri,role}], target:{duration_seconds,short_edge,aspect_ratio}.'
    default:
      return 'Use prompt, seconds, attachment_indices. Native params can include content:[{type:"text",text},{type:"image_url",role,image_url:{url}}], duration, resolution, ratio, generate_audio, seed, watermark, tools. Roles include first_frame, last_frame, reference_image, reference_video and reference_audio.'
  }
}

export function object(v) {
  return (
    v !== null &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(v))
  )
}

// Agent parameters are the native JSON body, never a URL, a credential or a
// request template. Resolve @N only in media fields and only on this turn.
export async function prepare(args, exec, getStore) {
  const { model, protocol, attachment_indices, params = {}, ...short } = args
  if (!object(params)) throw Error('Expected a JSON object for params.')
  const refs = new Map()
  let remaining = 32 * 1024 * 1024
  async function copy(value, key = '', depth = 0) {
    if (depth > 24) throw Error('参数嵌套过深。')
    if (Array.isArray(value)) {
      const out = []
      for (const v of value) out.push(await copy(v, key, depth + 1))
      return out
    }
    if (object(value)) {
      const out = {}
      for (const [name, v] of Object.entries(value)) {
        if (
          /^(?:__proto__|prototype|constructor|approve|approved|confirm|confirmed|confirmation|model|model_endpoint|channel|channel_id|api_key|authorization|headers|base_url|endpoint|attachment_indices|protocol)$/i.test(
            name,
          )
        )
          throw Error('请勿在模型参数中指定模型名、接口或凭证。')
        out[name] = await copy(v, name, depth + 1)
      }
      return out
    }
    if (
      typeof value === 'string' &&
      /(?:^|_)(?:image|images|image_tail|urls?|uri|input_reference)$/.test(key)
    ) {
      if (!/^@[1-9]\d*$/.test(value)) return mediaURL(value)
      if (!refs.has(value)) {
        const [image] = await readReferences(exec, [Number(value.slice(1))], getStore, remaining)
        refs.set(value, image)
      }
      const image = refs.get(value)
      remaining -= Buffer.byteLength(image.slice(image.indexOf(',') + 1), 'base64')
      if (remaining < 0) throw Error('参考图总大小不能超过 32 MiB。')
      return image
    }
    if (value !== null && !['string', 'boolean'].includes(typeof value) && !Number.isFinite(value))
      throw Error('Invalid JSON value.')
    return value
  }
  if (Object.keys(short).some((k) => Object.hasOwn(params, k))) throw Error('请勿重复提供同一参数。')
  const body = await copy({ ...short, ...params })
  if (refs.size && attachment_indices !== undefined) throw Error('请只使用一种附件引用方式。')
  const files = refs.size ? [] : await readReferences(exec, attachment_indices, getStore)
  exec.signal.throwIfAborted()
  return [body, files]
}

function images(body, files) {
  const items = [...files]
  for (const key of ['image', 'image_url', 'image_urls', 'input_reference']) {
    if (body[key] !== undefined) items.push(...[body[key]].flat())
    delete body[key]
  }
  if (items.some((v) => typeof v !== 'string')) throw Error('Expected reference image URLs.')
  return items
}
export function imageRequest(model, body, files) {
  if (typeof body.prompt !== 'string' || !body.prompt.trim()) throw Error('请填写图片提示词。')
  for (const count of [body.n, body.sequential_image_generation_options?.max_images]) {
    if (count !== undefined && (!Number.isSafeInteger(count) || count < 1 || count > 128))
      throw Error('图片数量必须为 1 到 128 的整数。')
  }
  const sizes = recipe(model)?.sizes
  if (sizes && typeof body.size === 'string' && /^\d+(?:\.\d+)?k$/i.test(body.size)) {
    const size = sizes.find((s) => s.toLowerCase() === body.size.toLowerCase())
    if (!size) throw Error(model + ' 请使用 ' + sizes.join('、') + ' 或模型支持的像素尺寸。未提交。')
    body.size = size
  }
  if ('mask' in body && /seedream|qwen-image/.test(bare(model)))
    throw Error('该模型不支持 mask，请用提示词说明编辑区域。')
  if (files.length || body.image_urls || body.image_url || body.input_reference) {
    const items = images(body, files)
    body.image = items.length === 1 ? items[0] : items
  }
  return { model, n: 1, ...body }
}

function frames(items) {
  return items.map((url, i) => ({
    url,
    role: items.length > 2 ? 'reference_image' : i ? 'last_frame' : 'first_frame',
  }))
}

export function videoRequest(model, protocol, body, files) {
  const mode = protocolOf(model) ?? protocol ?? 'common'
  if (!protocols.includes(mode)) throw Error('Unknown video protocol.')
  const { length, normalized, v1 } = videoSettings(model, mode, body)
  // Canonicalize aliases recognized by the gateway before building native payloads.
  if (
    length !== undefined &&
    body.seconds === undefined &&
    body.duration === undefined &&
    body.parameters?.duration === undefined &&
    !v1
  )
    body.duration = length
  if (normalized !== undefined) delete body.size
  for (const item of [body.metadata, body.input]) {
    if (object(item)) {
      delete item.duration
      delete item.resolution
    }
  }
  if (object(body.metadata)) {
    delete body.metadata.seconds
    delete body.metadata.size
    if (!Object.keys(body.metadata).length) delete body.metadata
  }
  if (body.seconds !== undefined) body.seconds = length
  if (body.duration !== undefined) body.duration = length
  if (mode !== 'wan' && normalized !== undefined) body.resolution = normalized
  if (
    !body.prompt?.trim?.() &&
    !body.input?.prompt?.trim?.() &&
    !body.input?.media?.length &&
    !body.content?.length &&
    !body.multi_prompt?.length &&
    !body.conditions?.length &&
    !files.length
  )
    throw Error('请提供视频提示词或原生输入。')
  if (mode === 'kling') {
    if (!length)
      throw Error(
        'Kling requires duration. Use 5 or 10 seconds unless the user requests another supported duration.',
      )
    const refs = [...files, ...(body.image_urls ?? [])]
    if (
      refs.length > 2 ||
      (refs.length && (body.image || body.image_url)) ||
      (refs.length === 2 && body.image_tail)
    )
      throw Error('请检查 Kling 首尾帧参数。')
    if (refs[0]) body.image_url = refs[0]
    if (refs[1]) body.image_tail = refs[1]
    delete body.image_urls
    if (body.ratio !== undefined) {
      body.aspect_ratio ??= body.ratio
      delete body.ratio
    }
    delete body.seconds
    const path = body.image || body.image_url || body.image_list?.length ? 'image2video' : 'text2video'
    return [mode, '/kling/v1/videos/' + path, { model, ...body, duration: length }]
  }
  if (mode === 'wan') {
    const { prompt, input = {}, parameters = {}, ...extra } = body
    if (!object(input) || !object(parameters)) throw Error('Wan needs input and parameters objects.')
    const refs = frames(images(extra, files))
    if (extra.negative_prompt !== undefined) {
      if (input.negative_prompt !== undefined) throw Error('请只填写一次 negative_prompt。')
      input.negative_prompt = extra.negative_prompt
      delete extra.negative_prompt
    }
    if (prompt && input.prompt) throw Error('请只填写一次提示词。')
    if (prompt) input.prompt = prompt
    if (refs.length)
      input.media = [...(input.media ?? []), ...refs.map(({ role, url }) => ({ type: role, url }))]
    for (const [key, native] of Object.entries({
      seconds: 'duration',
      duration: 'duration',
      resolution: 'resolution',
      ratio: 'ratio',
      generate_audio: 'audio',
      audio: 'audio',
      seed: 'seed',
      prompt_extend: 'prompt_extend',
      watermark: 'watermark',
    })) {
      if (extra[key] === undefined) continue
      if (native in parameters) throw Error('参数重复 ' + native)
      parameters[native] = extra[key]
      delete extra[key]
    }
    if (length !== undefined) parameters.duration = length
    if (normalized !== undefined) parameters.resolution = normalized
    if (recipe(model)?.omitTextPromptExtend && !input.media?.length && 'prompt_extend' in parameters)
      throw Error('Wan 3.0 标准版 720p 纯文本模式不支持 prompt_extend。')
    return [mode, '/v1/video/generations', { model, input, parameters, ...extra }]
  }
  if (v1) {
    if (length !== undefined) {
      body.target = { ...body.target, duration_seconds: length }
      delete body.duration
      delete body.seconds
    }
    if (files.length) throw Error('请在 conditions 的 uri 中使用 @1、@2 引用附件。')
    return ['common', '/v1/videos', { model, ...body }]
  }
  // Preserve native content and every vendor field. For older tool callers
  // expand just the short prompt/image form of the selected API.
  if (mode === 'common' && body.audio !== undefined) {
    if ('generate_audio' in body) throw Error('请只填写一种音频参数。')
    body.generate_audio = body.audio
    delete body.audio
  }
  if (body.content !== undefined && !Array.isArray(body.content)) throw Error('Expected content array.')
  const refs = frames(images(body, files))
  if (
    mode === 'common' &&
    !recipe(model) &&
    refs.length <= 1 &&
    Object.keys(body).every((k) => ['prompt', 'seconds', 'resolution', 'ratio'].includes(k))
  )
    return [mode, '/v1/videos', { model, ...body, input_reference: refs[0]?.url }]
  const { prompt, seconds, content = [], ...rest } = body
  if (prompt && content.some((c) => c.type === 'text')) throw Error('请只填写一次提示词。')
  if (prompt) content.unshift({ type: 'text', text: prompt })
  for (const { role, url } of refs) content.push({ type: 'image_url', role, image_url: { url } })
  if (seconds !== undefined) rest.duration ??= seconds
  if (mode === 'minimax-v2') {
    if (!body.content) {
      rest.resolution ??= '768P'
      if (!refs.length) rest.ratio ??= '16:9'
    }
    return [mode, '/v2/video_generation', { model, content, ...rest }]
  }
  return [mode, '/v1/videos', { model, content, ...rest }]
}
