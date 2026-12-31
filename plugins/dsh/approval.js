import { randomUUID } from 'node:crypto'

function prompts(body) {
  const text = [body.prompt, body.input?.prompt]
  for (const part of body.content ?? []) if (part?.type === 'text') text.push(part.text)
  for (const part of body.multi_prompt ?? []) text.push(part?.prompt)
  return text.filter((v) => typeof v === 'string' && v.trim())
}

const normalized = (value) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\s]/gu, '')

function details(body, kind, turn) {
  const text = prompts(body)
  const userText =
    turn?.data.content
      ?.filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('') ?? ''
  if (!text.length || (userText && normalized(text.join('')) === normalized(userText)))
    throw Error(
      '请先理解用户意图，保留主体和明确限制，优化构图、光线或镜头动作，再提交提示词供用户确认。未发起生成。',
    )
  const fields = [body.model]
  const options = body.input && body.parameters ? body.parameters : body
  if (kind === 'image') {
    const max = body.sequential_image_generation_options?.max_images
    fields.push((body.n ?? 1) + ' 张')
    if (max) fields.push('连续生成上限 ' + max + ' 张')
    if (body.size) fields.push(body.size)
  } else {
    const seconds = options.duration ?? body.seconds ?? body.target?.duration_seconds
    fields.push(seconds === undefined ? '模型默认时长' : seconds === -1 ? '自动时长' : seconds + ' 秒')
    const resolution = options.resolution ?? body.target?.short_edge
    if (resolution) fields.push(resolution)
    const ratio = options.ratio ?? body.aspect_ratio ?? body.target?.aspect_ratio
    if (ratio) fields.push(ratio)
    const audio = options.generate_audio ?? options.audio ?? options.sound
    if (audio !== undefined) fields.push('声音' + (audio === false || audio === 'off' ? '关闭' : '开启'))
  }
  if (options.watermark !== undefined) fields.push('水印' + (options.watermark ? '开启' : '关闭'))
  const refs = [
    body.image,
    body.input_reference,
    body.image_url,
    body.image_tail,
    body.image_list,
    body.video_url,
    body.input?.media,
    body.conditions,
    body.content?.filter((c) => c.type !== 'text'),
  ]
    .flat()
    .filter(Boolean)
  if (refs.length) fields.push('参考素材 ' + refs.length + ' 个')
  const negative = body.negative_prompt ?? body.input?.negative_prompt
  return [fields.join(' · '), text.join('\n'), negative && '避免出现的内容\n' + negative]
    .filter(Boolean)
    .join('\n\n')
}

// Ask via the live DSH owner-only interaction. Never accept model-supplied
// confirmation flags, remembered decisions, free text, or a different question.
export async function confirmGeneration(ask, exec, kind, body, turn) {
  const detail = details(body, kind, turn)
  if (!ask) throw Error('当前会话无法确认，未提交。')
  const id = randomUUID()
  const approve = '确认生成',
    reject = '取消'
  const question =
    '按这份提示词生成' + (kind === 'image' ? '图片' : '视频') + '吗？确认后将使用拓普账号计费。'
  const item = {
    id,
    question,
    detail,
    options: [{ label: approve }, { label: reject }],
    intent: {
      kind: 'approval',
      approve,
      reject,
      subject: { name: 'Tokenboo 拓普' },
      display: {
        question: {
          zh: question,
          en: 'Generate this ' + kind + ' and charge the connected Tokenboo account?',
        },
        approve: { zh: approve, en: 'Generate' },
      },
    },
  }
  let result
  try {
    result = await ask({ agent: exec.agent, signal: exec.signal, questions: [item] })
  } catch {
    exec.signal.throwIfAborted()
    return false
  }
  exec.signal.throwIfAborted()
  const answer = result?.answers?.[0]
  return (
    result?.answers?.length === 1 &&
    answer?.id === id &&
    !answer.custom &&
    Array.isArray(answer.selected) &&
    answer.selected.length === 1 &&
    answer.selected[0] === approve
  )
}
