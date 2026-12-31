import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

// A missing pinned model must never silently switch a paid request to another model.
export function availableMedia({ image, video, chosen }) {
  const enabled = (kind, list) => (chosen?.[kind] ? list.filter((id) => id === chosen[kind]) : list)
  return { image: enabled('image', image), video: enabled('video', video) }
}

function defineCommand(name, description, hint, handle, publish) {
  return {
    name,
    description,
    ...(hint && { input: { hint, ...(['tb-image', 'tb-video'].includes(name) && { attachments: true }) } }),
    async handler(exec) {
      try {
        const line = exec.rawInput.trim()
        if (
          (name === 'tb-image' || name === 'tb-video') &&
          line &&
          !line.startsWith('--') &&
          exec.agent?.followup
        ) {
          const intent = name === 'tb-image' ? '图片' : '视频'
          const text =
            '用户选择了拓普' +
            intent +
            '指令。根据下列需求决定是否调用拓普媒体工具，若需要代码或文字就直接完成该任务。\n' +
            line
          exec.agent.followup({
            role: 'user',
            id: randomUUID(),
            source: { kind: 'user' },
            content: [{ type: 'text', text }, ...(exec.attachments ?? [])],
          })
          return { kind: 'success' }
        }
        const text = await handle(line, exec)
        publish(name, text, exec)
        return { kind: 'success', text }
      } catch (error) {
        if (exec.signal.aborted) throw error
        publish(name, error.message, exec)
        return { kind: 'error', text: error.message }
      }
    },
  }
}

function parseRequest(kind, line, models) {
  const match = /^--model\s+(\S+)\s+([\s\S]+)$/.exec(line)
  const model = match?.[1] || models.chosen?.[kind]
  let prompt = match?.[2] ?? line
  if (!model || !models[kind].includes(model))
    throw Error('请在拓普插件中选定可用模型，或指定 --model 模型名。自动模式下可在普通对话中让文本模型选择。')
  if (!match && line.startsWith('--')) throw Error('请使用 --model 模型名 提示词')
  if (kind === 'video') {
    const video = /^([1-9]\d*)\s+([\s\S]+)$/.exec(prompt)
    if (!video) throw Error('用法 /tb-video 描述需求，或 --model 模型名 秒数 提示词')
    return { model, seconds: Number(video[1]), prompt: video[2] }
  }
  if (!prompt) throw Error('用法 /tb-image 描述需求，或 --model 模型名 提示词')
  return { model, prompt }
}

const resume = (task) => '/tb-status ' + task.protocol + ' ' + task.id
const finished = (task) => ['failed', 'cancelled', 'canceled', 'expired', 'completed'].includes(task.status)
function summary(task) {
  return (
    task.status +
    ' · ' +
    task.id +
    (task.path || task.url ? '\n' + (task.path ?? task.url) : finished(task) ? '' : '\n' + resume(task))
  )
}

export function mediaCommands(tools, inventory, { publish = () => {}, sleep = delay } = {}) {
  const command = (...args) => defineCommand(...args, publish)

  const run = async (name, args, exec) =>
    JSON.parse(await tools.find((t) => t.name === name).execute(args, exec))
  return [
    command('tb-models', '查看拓普图片和视频模型', '', () => {
      const { image, video, chosen } = inventory()
      return [
        '图片模型（' + (chosen?.image || '自动') + '）',
        image.join('、') || '无',
        '视频模型（' + (chosen?.video || '自动') + '）',
        video.join('、') || '无',
      ].join('\n')
    }),
    command(
      'tb-image',
      '用拓普生成或编辑图片，可附参考图',
      '描述需求，或 --model 模型名 提示词',
      async (line, exec) => {
        const args = parseRequest('image', line, inventory())
        const image = await run('tokenboo_image', args, exec)
        return [image.model, ...(image.images ?? [image]).map((item) => item.path ?? item.url), image.warning]
          .filter(Boolean)
          .join('\n')
      },
    ),
    command(
      'tb-video',
      '用拓普提交视频任务，按模型计费',
      '描述需求，或 --model 模型名 秒数 提示词',
      async (line, exec) => {
        const args = parseRequest('video', line, inventory())
        const task = await run('tokenboo_video', args, exec)
        const { protocol, id } = task
        const receipt = task.model + ' · ' + task.status + '\n' + resume(task)
        publish('tb-video', receipt, exec)
        // Never submit twice. Keep the ID visible even if the wait gets interrupted.
        const deadline = Date.now() + 600_000
        while (Date.now() < deadline) {
          await sleep(6000, undefined, { signal: exec.signal })
          try {
            const state = await run('tokenboo_video_status', { protocol, id }, exec)
            if (finished(state)) return task.model + ' · ' + summary(state)
          } catch (error) {
            if (exec.signal.aborted) throw error
            return '任务已提交，查询中断。请用原任务继续查询。\n' + resume(task) + '\n' + error.message
          }
        }
        return '任务仍在处理，请继续查询。\n' + resume(task)
      },
    ),
    command('tb-status', '查询拓普视频进度并取回成片', '协议 任务ID', async (line, exec) => {
      inventory()
      const [protocol, id, ...rest] = line.split(/\s+/)
      if (!id || rest.length) throw Error('用法 /tb-status 协议 任务ID')
      const task = await run('tokenboo_video_status', { id, protocol }, exec)
      return summary(task)
    }),
  ]
}
