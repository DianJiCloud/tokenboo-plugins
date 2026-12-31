export function mediaURL(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) throw new Error('Expected an HTTPS media URL.')
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Expected an HTTPS media URL.')
  return url.href
}

export function imageType(buf) {
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (buf.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  throw new Error('请使用 PNG、JPEG 或 WebP 图片。视频或音频素材请使用 HTTPS 链接。')
}

// Never accept file paths, store IDs or another turn's attachments from a tool.
export function currentFiles(exec) {
  const events = exec.agent?.session?.ownEvents?.() ?? []
  const last = events.findLast((e) => e.type === 'user/message' && e.data.source?.kind === 'user')
  return last?.data.content?.filter((block) => ['image', 'file'].includes(block.type)) ?? []
}

export async function readReferences(exec, indices, getStore, limit = 32 * 1024 * 1024) {
  let blocks = exec.attachments ?? []
  if (indices !== undefined) {
    const available = currentFiles(exec)
    if (
      exec.attachments ||
      !Array.isArray(indices) ||
      new Set(indices).size !== indices.length ||
      indices.some((index) => !Number.isSafeInteger(index) || index < 1 || index > available.length)
    )
      throw Error('请使用本条消息中的附件序号，从 1 开始。')
    blocks = indices.map((index) => available[index - 1])
  }
  if (!blocks.length) return []
  const store = getStore?.()
  if (!store) throw Error('DSH 附件服务不可用，请检查插件或使用 HTTPS 链接。')
  let bytes = 0
  const check = (n) => {
    if (!Number.isSafeInteger(n) || n < 0 || bytes + n > limit) throw Error('参考图总大小不能超过 32 MiB。')
  }
  const images = []
  for (const { type, attachment } of blocks) {
    exec.signal.throwIfAborted()
    check(attachment.bytes)
    let data
    if (type === 'image') {
      data = Buffer.from((await store.readImage(attachment, exec.signal)).data)
      check(data.length)
      bytes += data.length
    } else {
      if (type !== 'file' || !/\.(png|jpe?g|webp)$/i.test(attachment.name))
        throw Error('仅支持图片附件。参考视频和音频请提供 HTTPS 链接。')
      const chunks = []
      for await (const chunk of store.readFileStream(attachment, exec.signal)) {
        check(chunk.length)
        bytes += chunk.length
        chunks.push(chunk)
      }
      data = Buffer.concat(chunks)
    }
    const ext = imageType(data)
    images.push('data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + data.toString('base64'))
  }
  return images
}
