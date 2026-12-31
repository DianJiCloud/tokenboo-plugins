import { setTimeout as delay } from 'node:timers/promises'

export class GrantExpired extends Error {}

const official = 'https://tokenboo.com'
const loopback = 'http://127.0.0.1:19602'
const refreshWindow = 60_000
const requestTimeout = 15_000
const validSecret = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const validAccess = (value) => typeof value === 'string' && /^sk-dsh_[a-zA-Z0-9]{48}$/.test(value)
const positive = (value) => Number.isSafeInteger(value) && value > 0

// Development can never resolve a production credential, including after a reload.
export function endpoints(origin = official) {
  if (origin !== official && origin !== loopback) throw new Error('Unsupported Tokenboo origin')
  const dev = origin === loopback
  return {
    web: origin,
    api: dev ? origin : 'https://api.tokenboo.com:8443',
    key: dev ? 'tokenboo/development' : 'tokenboo/account',
    ref: dev ? 'DSH_TOKENBOO_DEV_ACCESS' : 'DSH_TOKENBOO_ACCESS',
  }
}

async function form(site, action, fields, signal) {
  const res = await fetch(site.api + '/api/dsh/' + action, {
    method: 'POST',
    redirect: 'error',
    body: new URLSearchParams({ client_id: 'tokenboo-dsh', ...fields }),
    signal: AbortSignal.any([AbortSignal.timeout(requestTimeout), ...(signal ? [signal] : [])]),
  })
  if (res.ok && action === 'revoke') return
  const value = await res.json().catch(() => null)
  if (res.ok && value) return value
  const code = value?.error
  if (code === 'authorization_pending' || code === 'slow_down') return { error: code }
  if (code === 'access_denied') throw new Error('Tokenboo authorization denied.')
  if (code === 'expired_token') throw new Error('Tokenboo device code expired.')
  if (code === 'invalid_grant' && fields.grant_type === 'refresh_token')
    throw new GrantExpired('Sign in to Tokenboo again.')
  if (code === 'invalid_grant') throw new Error('Tokenboo device code expired.')
  throw new Error('Tokenboo ' + action + ' failed (HTTP ' + res.status + ').')
}

function record(value) {
  if (
    value?.token_type !== 'Bearer' ||
    !validAccess(value.access_token) ||
    !validSecret(value.refresh_token) ||
    typeof value.account_id !== 'string' ||
    !/^[1-9]\d*$/.test(value.account_id) ||
    !positive(value.expires_in) ||
    value.expires_in > 3600
  )
    throw new Error('Invalid Tokenboo credential')
  return {
    kind: 'grant',
    payload: {
      access: value.access_token,
      refresh: value.refresh_token,
      account: value.account_id,
      phone: typeof value.phone === 'string' && /^1\d{10}$/.test(value.phone) ? value.phone : '',
      expires: Date.now() + value.expires_in * 1000,
    },
  }
}

export async function authorize(site, session, sleep = delay) {
  const { signal } = session
  const d = await form(site, 'device', {}, signal)
  if (
    !validSecret(d.device_code) ||
    typeof d.user_code !== 'string' ||
    !/^(?:[A-F0-9]{4}-){3}[A-F0-9]{4}$/.test(d.user_code) ||
    d.verification_uri_complete !== site.web + '/connect/dsh?user_code=' + d.user_code ||
    !positive(d.interval) ||
    d.interval > 60 ||
    !positive(d.expires_in) ||
    d.expires_in > 600
  ) {
    throw new Error('Invalid Tokenboo device challenge.')
  }
  const expires = Date.now() + d.expires_in * 1000
  session.notify({
    url: d.verification_uri_complete,
    code: d.user_code,
    message: 'Confirm the code in Tokenboo.',
  })
  let interval = d.interval * 1000
  while (Date.now() + interval < expires) {
    await sleep(interval, undefined, { signal })
    signal.throwIfAborted()
    if (Date.now() >= expires) break
    const result = await form(
      site,
      'token',
      {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: d.device_code,
      },
      signal,
    )
    if (result.error === 'slow_down') interval += 5000
    if (result.error) continue
    const grant = record(result)
    try {
      signal.throwIfAborted()
      await session.commit(grant)
    } catch (error) {
      await form(site, 'revoke', { token: grant.payload.refresh })
      throw error
    }
    return
  }
  throw new Error('Tokenboo device code expired.')
}

function payload(entry) {
  const p = entry?.payload
  if (
    entry?.kind !== 'grant' ||
    !validAccess(p?.access) ||
    !validSecret(p.refresh) ||
    !Number.isSafeInteger(p.expires) ||
    typeof p.account !== 'string' ||
    !/^[1-9]\d*$/.test(p.account)
  ) {
    throw new Error('Sign in to Tokenboo again.')
  }
  return p
}

// A grant from before the phone field was introduced needs one refresh.
function currentGrant(entry) {
  const p = payload(entry)
  return typeof p.phone === 'string' && p.expires > Date.now() + refreshWindow
}

export async function access(site, store, signal) {
  const entry = await store.readRecord(site.key)
  if (!entry) return
  if (currentGrant(entry)) return entry.payload
  const rotated = await store.modifyRecord(site.key, async (current) => {
    if (!current || currentGrant(current)) return
    signal?.throwIfAborted()
    // Rotation consumes the old refresh token. Finish the write even if a tool was cancelled.
    const next = record(
      await form(site, 'token', { grant_type: 'refresh_token', refresh_token: current.payload.refresh }),
    )
    if (next.payload.account !== current.payload.account) throw new Error('Unexpected Tokenboo account.')
    // Model preferences belong to this connection and survive credential rotation.
    if (current.payload.chosen) next.payload.chosen = current.payload.chosen
    return next
  })
  return rotated && payload(rotated)
}

export async function disconnect(site, store) {
  await store.modifyRecord(site.key, async (current) => {
    if (current) await form(site, 'revoke', { token: payload(current).refresh })
  })
  await forget(site, store)
}

export async function forget(site, store) {
  await store.unset(site.ref)
  await store.deleteRecord(site.key)
}

// Only surface selected fields of a bounded JSON error. A gateway may instead
// return an HTML page, credentials, an upstream URL, or an echo of the request.
export function safeReason(payload) {
  const error = payload?.error ?? payload?.base_resp ?? payload
  const code = error?.code ?? error?.status_code
  const param = error?.param
  const msg =
    typeof error === 'string'
      ? error
      : (error?.message ?? error?.status_msg ?? error?.task_status_msg ?? error?.fail_reason)
  const fields = [code, param].filter(
    (x) => (typeof x === 'string' || Number.isSafeInteger(x)) && /^[\w.[\]-]{1,80}$/.test(String(x)),
  )
  if (
    typeof msg === 'string' &&
    !/[<>]|(?:api[_-]?key|password|authorization|access_token|refresh_token|cookie|data:[^,]*;base64|postgres(?:ql)?:|stack trace|\/Users\/)/i.test(
      msg,
    )
  )
    fields.push(
      msg
        .replace(/[\x00-\x1f\x7f]/g, ' ')
        .replace(
          /https?:\/\/\S+|bearer\s+\S+|\bsk-[\w-]+|[\w-]{48,}|\b1\d{10}\b|[\w.+-]+@[\w.-]+/gi,
          '[redacted]',
        )
        .trim()
        .slice(0, 300),
    )
  return (
    fields
      .filter(Boolean)
      .join(' · ')
      .replace(/\bsk-[\w-]+/gi, '[redacted]') || undefined
  )
}

async function errorDetail(res) {
  const limit = 16 * 1024
  if (!res.body) return
  if (Number(res.headers.get('content-length')) > limit || res.status === 401) {
    await res.body.cancel()
    return
  }
  try {
    const chunks = []
    let size = 0
    for await (const chunk of res.body) {
      size += chunk.length
      if (size > limit) return
      chunks.push(chunk)
    }
    return safeReason(JSON.parse(Buffer.concat(chunks).toString()))
  } catch {
    // Keep the HTTP status even if the error body is truncated or not JSON.
    return undefined
  }
}

export async function request(site, grant, path, body, signal) {
  if (!grant) throw new Error('Sign in to Tokenboo first.')
  const timeout = path.startsWith('/v1/models') || path === '/api/dsh/balance' ? requestTimeout : 240_000
  const res = await fetch(site.api + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + grant.access, ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.any([AbortSignal.timeout(timeout), signal]),
  })
  if (!res.ok) {
    const reason = await errorDetail(res)
    const error = new Error(
      'Tokenboo HTTP ' +
        res.status +
        (res.status === 401 ? '. Sign in again.' : reason ? ' · ' + reason : '') +
        (body ? ' · 请停止提交并核对任务记录，勿自动重试。' : ''),
    )
    error.status = res.status
    throw error
  }
  return res
}

export async function balance(site, grant, signal) {
  let response
  try {
    response = await request(site, grant, '/api/dsh/balance', undefined, signal)
  } catch (error) {
    if (error.status === 403) return null
    throw error
  }
  const value = await response.json()
  const cents = value?.data?.balance_cny_cents
  if (value?.success !== true || !Number.isSafeInteger(cents)) throw new Error('Invalid Tokenboo balance.')
  const digits = String(Math.abs(cents)).padStart(3, '0')
  return (cents < 0 ? '-¥' : '¥') + digits.slice(0, -2) + '.' + digits.slice(-2)
}

export function catalog(body) {
  if (!Array.isArray(body?.data)) throw new Error('Invalid Tokenboo catalog.')
  const result = { chat: [], responses: [], image: [], video: [] }
  const seen = new Set()
  for (const model of body.data) {
    const id = model?.id
    if (typeof id !== 'string' || !id.trim() || seen.has(id)) continue
    seen.add(id)
    const kind = model.kind || model.metadata?.category
    if (kind === 'image' || kind === 'video') {
      result[kind].push(id)
      continue
    }
    if (kind && kind !== 'chat' && kind !== 'text') continue
    const types = model.supported_endpoint_types
    if (!Array.isArray(types)) continue
    const route = types.some((t) => ['openai', 'openai_chat_completions'].includes(t)) ? 'chat' : 'responses'
    if (
      route === 'responses' &&
      !types.some((t) => ['openai_response', 'openai-response', 'openai_responses'].includes(t))
    )
      continue
    const input = ['text']
    if (Array.isArray(model.modalities?.input) && model.modalities.input.includes('image'))
      input.push('image')
    const info = { id, input }
    const capacity = (value) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value)
    const context = capacity(model.context_window)
    const output = capacity(model.max_output_tokens)
    if (positive(context)) info.contextWindow = context
    // DSH sends an explicit model maxTokens on every turn. A catalog ceiling
    // can exceed a serving lane's cap and can also consume the input budget.
    if (positive(output)) info.maxTokens = Math.min(16384, output, info.contextWindow ?? Infinity)
    const efforts = String(model.metadata?.thinking_level ?? '')
      .split(',')
      .map((e) => e.trim())
      .filter((e) => ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(e))
    if (efforts.length) info.reasoningEfforts = Object.fromEntries(efforts.map((e) => [e, e]))
    result[route].push(info)
  }
  return result
}
