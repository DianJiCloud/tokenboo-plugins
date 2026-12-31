// Keep the catalog, preflight checks and request builders on the same model rules.
// Lane-qualified IDs are looked up by base name, never rewritten on the wire.
export const bare = (model) =>
  model
    .split('/')
    .at(-1)
    .toLowerCase()
    .replace(/:ch-\d+$/, '')

const hd = ['480p', '720p', '1080p']
const seedance = { protocol: 'common', min: 4, max: 30, resolutions: [...hd, '4k'] }
const wan = { protocol: 'wan', min: 2, max: 30 }
const standard = { ...wan, resolutions: ['720P'] }
const high = { ...wan, resolutions: ['1080P'] }
// These are the site's tested Kling presets, not an exhaustive native API enum.
const kling = { protocol: 'kling', presets: [5, 10], resolutions: ['720p', '1080p'] }
const recipes = new Map(
  Object.entries({
    'doubao-seedream-4.0': { sizes: ['1K', '2K', '4K'] },
    'doubao-seedream-5.0-pro': { sizes: ['1K', '1.5K', '2K'] },
    'qwen-image-2.1': { sizes: ['1024x1024', '1536x1024', '1024x1536'] },
    'doubao-seedance-2.0': { ...seedance, max: 15, resolutions: hd },
    'doubao-seedance-2.5': seedance,
    'doubao-seedance-2.6': seedance,
    'wan3.0-video-720p': { ...standard, omitTextPromptExtend: true },
    'wan3.0-video-1080p': high,
    'wan3.0-video-prime-720p': standard,
    'wan3.0-video-prime-1080p': high,
    happywan: { ...wan, max: 45, resolutions: ['480P', '720P', '1080P'] },
    'kling-2.6': kling,
    'kling-3.0': kling,
    'kling-3.0-omni': kling,
    'kling-3.0-turbo': kling,
    'minimax-h3': { protocol: 'minimax-v2', min: 4, max: 15, resolutions: ['768P', '2K'] },
  }),
)
export const recipe = (model) => recipes.get(bare(model))

function resolution(rule, value) {
  return rule.resolutions?.find((v) => v.toLowerCase() === value?.toLowerCase?.())
}

function limits(rule) {
  return {
    ...(rule.sizes && { sizeExamples: rule.sizes }),
    ...(rule.min && { fixedSeconds: { min: rule.min, max: rule.max } }),
    ...(rule.presets && { secondsExamples: rule.presets }),
    ...(rule.resolutions && { resolutions: rule.resolutions }),
    ...(rule.omitTextPromptExtend && { textOnlyOmit: ['prompt_extend'] }),
  }
}

export function modelDetails(model, kind, params, seconds = 5, requested) {
  const rule = recipe(model)
  const example = { model, prompt: kind === 'video' ? '红帆船缓缓驶过湖面' : '晨雾中的红帆船' }
  if (kind === 'video') {
    example.seconds = seconds
    if (requested) example.resolution = requested
  }
  if (rule?.sizes) example.size = rule.sizes[0]
  return { model, kind, params, example, ...(rule && limits(rule)) }
}

export function videoChoices(video, seconds, requested) {
  if (seconds === undefined && requested === undefined) {
    const duration = {}
    for (const model of video) {
      const rule = recipe(model)
      if (rule?.min) duration[model] = rule.min + '–' + rule.max + 's'
      else if (rule?.presets) duration[model] = 'examples: ' + rule.presets.join(', ') + 's'
    }
    return { video, ...(Object.keys(duration).length && { duration }) }
  }
  if (seconds !== undefined && (!Number.isSafeInteger(seconds) || seconds < 1))
    throw Error('请提供正整数秒数。')
  const matches = video.filter((model) => {
    const rule = recipe(model)
    if (!rule?.protocol) return false
    if (requested !== undefined && !resolution(rule, requested)) return false
    if (seconds === undefined) return true
    return rule.presets ? rule.presets.includes(seconds) : seconds >= rule.min && seconds <= rule.max
  })
  if (matches.length) return { video: matches }
  return {
    video: [],
    reason: '当前设置下没有匹配的已知规格。请先与用户确认，勿自行改时长、分辨率或模型。',
    limits: video.map((model) => ({ model, ...limits(recipe(model) ?? {}) })),
  }
}

// Native time fields must not bypass the checks performed on short tool calls.
export function videoSettings(model, mode, body) {
  const rule = recipe(model)
  const v1 = mode === 'minimax-v2' && Boolean(body.task || body.conditions || body.target)
  if (body.vendor_body !== undefined) throw Error('请直接填写原生 params，勿使用 vendor_body 包装。')
  const values = [
    body.seconds,
    body.duration,
    body.parameters?.duration,
    body.target?.duration_seconds,
    body.metadata?.seconds,
    body.metadata?.duration,
    body.input?.duration,
  ].filter((v) => v !== undefined)
  if (values.length > 1) throw Error('请只填写一种时长参数。')
  if (body.parameters?.duration !== undefined && mode !== 'wan')
    throw Error('该模型请使用 seconds 或 duration。')
  if (body.target?.duration_seconds !== undefined && !v1) throw Error('该模型请使用 seconds 或 duration。')
  const raw = values[0]
  const length = typeof raw === 'string' && /^-?\d+$/.test(raw) ? Number(raw) : raw
  if (length !== undefined) {
    const auto = length === -1 && (mode === 'wan' || mode === 'common')
    const min = v1 ? (body.task === 'ref2va' ? 0 : 5) : (rule?.min ?? 1)
    const max = rule?.max
    if (!Number.isSafeInteger(length) || (!auto && (length < min || (max !== undefined && length > max)))) {
      const range = max === undefined ? '正整数' : min + '–' + max + ' 秒的整数'
      throw Error(
        model +
          ' 的固定时长应为 ' +
          range +
          '。未提交。请通过 tokenboo_models 按原秒数筛选，勿自行更改用户要求。',
      )
    }
  }
  const resolutions = [
    body.resolution,
    body.size,
    body.metadata?.resolution,
    body.metadata?.size,
    body.parameters?.resolution,
    body.input?.resolution,
  ].filter((v) => v !== undefined)
  if (resolutions.length > 1) throw Error('请只填写一种分辨率参数。')
  const requested = resolutions[0]
  let normalized = requested
  if (rule?.resolutions && mode !== 'kling' && !v1 && requested !== undefined) {
    normalized = resolution(rule, requested)
    if (!normalized) throw Error(model + ' 支持的分辨率为 ' + rule.resolutions.join('、') + '。未提交。')
  }
  if (mode === 'wan' && normalized === undefined && rule?.resolutions?.length === 1)
    normalized = rule.resolutions[0]
  return { length, normalized, v1 }
}
