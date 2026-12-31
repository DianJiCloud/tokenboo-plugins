import { randomUUID } from 'node:crypto'
import {
  access,
  authorize,
  balance,
  catalog,
  disconnect,
  endpoints,
  forget,
  GrantExpired,
  request,
} from './tokenboo.js'
import { mediaCommands, availableMedia } from './commands.js'
import { mediaTools, saveMedia } from './media.js'

export const name = 'tokenboo'
export const inject = ['authorization', 'credentials', 'piAiProviders', 'tools', 'fs', 'workingDirectory']

const pkg = 'dsh-tokenboo'
const label = (en, zh) => ({ en, zh })
const signIn = label('Sign in with Tokenboo', '登录 Tokenboo')
const signOut = label('Disconnect', '断开连接')
const link = { kind: 'start', operation: 'login' }
const hint = label(
  'Chat and media requests are billed to the connected Tokenboo account. Access renews with use and expires after 14 days of inactivity.',
  '对话、图片和视频调用按已连接的拓普账号计费。使用期间自动续期，连续 14 天未使用需重新登录。',
)
const copy = {
  title: label('Tokenboo account', '拓普账号'),
  hint,
  activation: { title: signIn, body: hint, connect: signIn },
}

const kinds = ['image', 'video']
function maskPhone(phone) {
  return /^1\d{10}$/.test(phone) ? phone.slice(0, 3) + '****' + phone.slice(7) : ''
}
const automatic = label('Automatic · let the text model choose', '自动（由文本模型选择）')
function preferences(account) {
  const notes = []
  for (const kind of kinds) {
    const models = account.models[kind]
    const current = account.chosen?.[kind] || ''
    const choices = ['', ...models]
    if (current && !models.includes(current)) choices.push(current)
    for (const model of choices) {
      const selected = model === current
      const missing = model && !models.includes(model)
      notes.push({
        text: missing ? label(model + ' (unavailable)', model + '（不可用）') : model || automatic,
        button: {
          label: selected ? label('Selected', '已选中') : label('Use', '选用'),
          variant: selected ? 'primary' : 'ghost',
          command: { kind: 'start', operation: 'model-' + kind + ':' + model },
        },
      })
    }
  }
  return notes
}

function present({ account, operation, result, recent }) {
  const buttons = []
  const view = { buttons, notes: [] }
  if (operation && !operation.kind.startsWith('model-')) {
    if (operation.authorizationUrl) {
      buttons.push({
        label: label('Open Tokenboo', '打开拓普授权页'),
        command: { kind: 'open' },
        variant: 'primary',
      })
      view.detail = label(
        'Match this code in your browser: ' + operation.code,
        '请核对浏览器中的验证码 ' + operation.code,
      )
    }
    if (operation.cancellable) buttons.push({ label: label('Cancel', '取消'), command: { kind: 'cancel' } })
    return {
      ...view,
      phase: 'connecting',
      status: operation.authorizationUrl
        ? label('Waiting for approval', '等待确认授权')
        : label('Connecting to Tokenboo…', '正在连接拓普…'),
    }
  }
  if (result?.outcome === 'failed') view.failure = { text: result.failure }
  if (!account) {
    buttons.push({ label: signIn, command: link, variant: 'primary' })
    return { ...view, phase: 'disconnected', status: label('Not connected', '未连接'), connect: link }
  }
  buttons.push(
    { label: label('Refresh models', '刷新模型'), command: { kind: 'start', operation: 'refresh' } },
    {
      label: signOut,
      command: { kind: 'start', operation: 'logout' },
      confirm: {
        title: label('Disconnect Tokenboo?', '断开拓普连接？'),
        body: label(
          'Revoke this login. Submitted media tasks may keep running.',
          '撤销本次授权。已提交的媒体任务可能继续运行。',
        ),
        label: signOut,
      },
    },
  )
  if (!account.models)
    return { ...view, phase: 'unavailable', status: label('Models unavailable', '模型暂不可用') }
  view.notes = preferences(account)
  for (const [kind, text] of recent) {
    view.notes.push({ text: label('Latest /' + kind + ' · ' + text, '最近 /' + kind + ' · ' + text) })
  }
  const { chat, responses, image, video } = account.models
  const count = chat.length + responses.length
  return {
    ...view,
    phase: 'connected',
    badge: label('Connected', '已连接'),
    status: account.maskedPhone || label('No phone linked', '未绑定手机号'),
    detail: label(
      count + ' chat · ' + image.length + ' image · ' + video.length + ' video models',
      '对话 ' + count + ' 个 · 图片 ' + image.length + ' 个 · 视频 ' + video.length + ' 个',
    ),
  }
}

function failure(error, kind) {
  if (kind === 'logout')
    return label(
      'Could not revoke access. Retry or delete the connection in Tokenboo API Keys.',
      '撤销失败。请重试，或在拓普「API 密钥」中删除连接。',
    )
  if (error instanceof GrantExpired)
    return label('Session expired or revoked. Sign in again.', '授权已到期或被撤销，请重新登录。')
  if (error.message?.includes('denied')) return label('Authorization denied.', '已拒绝授权。')
  if (error.message?.includes('expired'))
    return label('Code expired. Sign in again.', '验证码已过期，请重新登录。')
  if (error.message?.includes('401') || error.message?.includes('again.'))
    return label('Disconnect and sign in again.', '授权无效，请断开连接后重新登录。')
  return label(
    'Check the connection and retry. The DSH integration must be enabled on Tokenboo.',
    '连接失败，请检查网络并重试。拓普需启用 DSH 授权。',
  )
}

export function apply(ctx, config = {}) {
  const site = endpoints(config.origin)
  const store = ctx.credentials
  const lifetime = new AbortController()
  const listeners = new Set()
  const routes = new Map()
  const tools = []
  const fixedOperations = [
    { kind: 'login', notice: label('Connected to Tokenboo', '已连接拓普') },
    { kind: 'refresh' },
    { kind: 'logout' },
  ]
  const operations = [...fixedOperations]
  const recent = new Map()
  let connection = new AbortController()
  function inventory() {
    if (!account?.models || operation?.kind === 'logout')
      throw new Error('请先在插件中登录 Tokenboo 并刷新模型。')
    return { ...account.models, chosen: account.chosen }
  }
  const save = (exec, data, ext) => saveMedia(ctx, exec, data, ext)
  let account, operation, result, timer, pending

  function notify() {
    for (const listener of listeners) listener()
  }
  function withdraw() {
    connection.abort()
    connection = new AbortController()
    recent.clear()
    operations.length = fixedOperations.length
    for (const release of routes.values()) release()
    routes.clear()
    for (const release of tools.splice(0)) release()
  }
  function route(id, api, models) {
    const previous = routes.get(id)
    if (!models.length) {
      previous?.()
      routes.delete(id)
      return
    }
    const profile = {
      api,
      baseURL: site.api + '/v1',
      apiKeyEnv: site.ref,
      models,
      displayName: id === 'tokenboo' ? 'Tokenboo' : 'Tokenboo · Responses',
    }
    if (previous) previous.replace(profile)
    else routes.set(id, ctx.piAiProviders.register(id, profile))
  }
  // The relay reference and the grant are separate entries in DSH credentials.
  // Serialize publishing the rotated reference with logout, including media-triggered refresh.
  let updating = Promise.resolve()
  function withCredentials(fn) {
    const change = updating.then(fn)
    updating = change.catch(() => {})
    return change
  }
  function grant(signal) {
    return withCredentials(async () => {
      signal.throwIfAborted()
      if (operation?.kind === 'logout') throw new Error('Sign in to Tokenboo again.')
      let credential
      try {
        credential = await access(site, store, signal)
      } catch (error) {
        // Only an explicit rejection of the refresh grant ends the local session.
        if (error instanceof GrantExpired) {
          await forget(site, store)
          clearTimeout(timer)
          account = undefined
          withdraw()
          notify()
        }
        throw error
      }
      if (!credential || credential.account !== account?.id) throw new Error('Sign in to Tokenboo again.')
      signal.throwIfAborted()
      // Only the short-lived bearer is exposed to the built-in pi-ai credential resolver.
      if ((await store.resolve(site.ref))?.value !== credential.access)
        await store.set(site.ref, credential.access)
      return credential
    })
  }
  async function call(path, body, signal) {
    const combined = AbortSignal.any([signal, lifetime.signal])
    return request(site, await grant(combined), path, body, combined)
  }
  function schedule(ms) {
    clearTimeout(timer)
    if (!lifetime.signal.aborted) {
      timer = setTimeout(() => source.refresh(), ms)
      timer.unref()
    }
  }
  async function sync(signal) {
    const saved = await store.readRecord(site.key)
    if (!saved) {
      account = undefined
      withdraw()
      return
    }
    if (account?.id !== saved.payload?.account) {
      withdraw()
      account = { id: saved.payload?.account }
    }
    const credential = await grant(signal)
    const res = await request(site, credential, '/v1/models?include_metadata=true', undefined, signal)
    const models = catalog(await res.json())
    signal.throwIfAborted()
    route('tokenboo', 'openai-completions', models.chat)
    route('tokenboo-responses', 'openai-responses', models.responses)
    account = {
      id: credential.account,
      maskedPhone: maskPhone(credential.phone),
      models,
      chosen: credential.chosen ?? {},
    }
    operations.length = fixedOperations.length
    for (const kind of kinds)
      for (const model of ['', ...models[kind]]) operations.push({ kind: 'model-' + kind + ':' + model })
    if (!tools.length) {
      const definitions = mediaTools(
        call,
        () => availableMedia(inventory()),
        save,
        () => ctx.get('attachments'),
      )
      for (const tool of definitions) tools.push(ctx.tools.register(tool))
    }
    schedule(Math.min(600_000, Math.max(10_000, credential.expires - Date.now() - 60_000)))
  }
  async function select(kind, model) {
    if (!kinds.includes(kind) || (model && !inventory()[kind].includes(model)))
      throw Error('Model unavailable.')
    const saved = await withCredentials(() =>
      store.modifyRecord(site.key, (current) => {
        if (!current || current.payload.account !== account?.id) throw Error('Sign in to Tokenboo again.')
        return {
          ...current,
          payload: { ...current.payload, chosen: { ...current.payload.chosen, [kind]: model } },
        }
      }),
    )
    account = { ...account, chosen: saved.payload.chosen }
  }
  async function run(kind, controller) {
    const signal = AbortSignal.any([lifetime.signal, controller.signal])
    const id = operation.id
    try {
      if (kind.startsWith('model-')) {
        const split = kind.indexOf(':')
        await select(kind.slice(6, split), kind.slice(split + 1))
      } else if (kind === 'logout') {
        withdraw()
        await withCredentials(() => disconnect(site, store))
        account = undefined
      } else {
        if (kind === 'login') {
          const outcome = await ctx.authorization.begin({
            key: site.key,
            signal,
            interaction: {
              notify({ url, code }) {
                operation = { ...operation, authorizationUrl: url, code }
                notify()
              },
              async prompt() {
                throw new Error('Unexpected Tokenboo prompt.')
              },
            },
          })
          if (outcome.status === 'cancelled') {
            result = { id, kind, outcome: 'cancelled' }
            return
          }
          operation = { id, kind, cancellable: false }
          notify()
        }
        await sync(lifetime.signal)
      }
      result = { id, kind, outcome: 'succeeded' }
    } catch (error) {
      if (kind.startsWith('model-')) {
        result = {
          id,
          kind,
          outcome: 'failed',
          failure: label('Could not save this choice.', '未能保存模型选择，请刷新后重试。'),
        }
        return
      }
      withdraw()
      if (account) account = { id: account.id }
      result = { id, kind, outcome: signal.aborted ? 'cancelled' : 'failed', failure: failure(error, kind) }
      if (kind !== 'logout' && account) schedule(60_000)
    } finally {
      operation = undefined
      pending = undefined
      notify()
    }
  }
  const source = {
    snapshot: () => ({ account, operation, result, recent }),
    observe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh() {
      if (!pending && !lifetime.signal.aborted) source.start('refresh')
    },
    start(kind) {
      if (pending || lifetime.signal.aborted) throw new Error('Tokenboo account operation unavailable.')
      if (kind === 'login' && account) throw new Error('Disconnect Tokenboo first.')
      const id = randomUUID()
      if (!kind.startsWith('model-')) clearTimeout(timer)
      const controller = new AbortController()
      result = undefined
      operation = { id, kind, cancellable: kind === 'login' }
      pending = { controller, done: Promise.resolve().then(() => run(kind, controller)) }
      notify()
      return id
    },
    async cancel(id) {
      if (operation?.id === id && operation.cancellable) {
        pending.controller.abort()
        await pending.done
      }
    },
  }
  ctx.authorization.registerFlow({
    key: site.key,
    label: 'Tokenboo',
    methods: [{ id: 'device', label: signIn.en }],
    run: (session) => authorize(site, session),
  })
  ctx.effect(() => async () => {
    clearTimeout(timer)
    lifetime.abort()
    await pending?.done
    await updating
    listeners.clear()
  })
  ctx.inject(['commands'], (child) => {
    // Only an explicit user --model command can override a pinned ID once.
    const commands = mediaCommands(
      mediaTools(call, inventory, save, () => ctx.get('attachments')),
      inventory,
      {
        publish(name, text, exec) {
          if (!account || exec.signal.aborted || name === 'tb-models') return
          // DSH hides command-only turns on the empty-session welcome screen.
          recent.set(name, text)
          notify()
        },
      },
    )
    for (const command of commands)
      child.effect(() =>
        child.commands.register({
          ...command,
          handler: (exec) =>
            command.handler({
              ...exec,
              signal: AbortSignal.any([exec.signal, lifetime.signal, connection.signal]),
            }),
        }),
      )
  })
  // DSH restricts exact connection.fetch routes to the owner. Never put the
  // phone number or balance on the shared account stream or in a model tool.
  ctx.inject(['connection'], (child) => {
    child.connection.fetch.register({
      path: '/api/tokenboo/balance',
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(req) {
        const current = account
        const headers = { 'Cache-Control': 'no-store' }
        if (req.method !== 'POST' || !current?.models || operation?.kind === 'logout')
          return new Response(null, { status: 403, headers })
        try {
          const amount = await balance(site, await grant(req.signal), req.signal)
          if (current !== account) return new Response(null, { status: 409, headers })
          if (amount === null) return new Response(null, { status: 403, headers })
          return Response.json({ amount }, { headers })
        } catch {
          return new Response(null, { status: 503, headers })
        }
      },
    })
    child.connection.fetch.register({
      path: '/api/tokenboo/phone',
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(req) {
        const current = account
        if (req.method !== 'POST' || !current?.maskedPhone || operation?.kind === 'logout')
          return new Response(null, { status: 403 })
        try {
          const credential = await grant(req.signal)
          if (current !== account || !credential.phone || maskPhone(credential.phone) !== current.maskedPhone)
            return new Response(null, { status: 409 })
          return Response.json({ phone: credential.phone }, { headers: { 'Cache-Control': 'no-store' } })
        } catch {
          return new Response(null, { status: 401 })
        }
      },
    })
  })
  ctx.inject(['connectorAccounts'], (child) => {
    child.effect(() =>
      child.connectorAccounts.register({
        key: pkg,
        // The shared settings.section owns both pages. DSH renders the login flow
        // through its connector.account factory without a second bundle form.
        copy,
        present,
        source,
        operations,
      }),
    )
  })
  source.refresh()
}
