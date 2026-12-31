import { Credential, Model, Plugin, Provider } from "@opencode/plugin/effect"
import { Effect, Stream } from "effect"
import { accountLabel } from "./account.ts"
import { reasoningEfforts, runeCost } from "./catalog-metadata.ts"

const name = "Tokenboo"
const id = "tokenboo"
const providerID = Provider.ID.make(id)
const methodID = "device"
const clientID = "tokenboo-opencode"
const deviceGrant = "urn:ietf:params:oauth:grant-type:device_code"
const officialOrigin = "https://tokenboo.com"
const apiOrigin = "https://api.tokenboo.com:8443"
const chat = "@opencode/ai/providers/openai-compatible"
const responses = "@opencode/ai/providers/openai-compatible/responses"

type Device = {
  device_code: string
  user_code: string
  verification_uri_complete: string
  interval: number
  expires_in: number
}

type CatalogModel = {
  id: string
  supported_endpoint_types?: string[]
  modalities?: { input?: string[] }
  metadata?: {
    category?: string
    context_length?: string | number
    max_output?: string | number
    thinking_level?: string
    text_price_snapshot?: unknown
  }
}

function safeOrigin(option: unknown) {
  if (option === undefined || option === officialOrigin || option === apiOrigin) return apiOrigin
  if (typeof option === "string" && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(option)) return new URL(option).origin
  throw new Error("Tokenboo only accepts the official site or a loopback development server.")
}

function record(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input)
}

const integer = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0

function decodeDevice(value: unknown, origin: string): Device {
  if (!record(value) || typeof value.device_code !== "string" || !/^[a-f0-9]{64}$/.test(value.device_code) ||
    typeof value.user_code !== "string" || !/^(?:[0-9A-F]{4}-){3}[0-9A-F]{4}$/.test(value.user_code) ||
    typeof value.verification_uri_complete !== "string" || !integer(value.interval) || value.interval > 60 ||
    !integer(value.expires_in) || value.expires_in > 600) {
    throw new Error("Tokenboo returned an invalid device challenge.")
  }
  const url = new URL(value.verification_uri_complete)
  if (url.origin !== origin || url.username || url.password || url.pathname !== "/connect/opencode" ||
    url.searchParams.get("user_code") !== value.user_code || url.hash || [...url.searchParams].length !== 1) {
    throw new Error("Tokenboo returned an unexpected authorization page.")
  }
  return {
    device_code: value.device_code, user_code: value.user_code, verification_uri_complete: url.href,
    interval: value.interval, expires_in: value.expires_in,
  }
}

function asCredential(value: unknown) {
  if (!record(value) || value.token_type !== "Bearer" || typeof value.access_token !== "string" ||
    !/^sk-ocr_[a-zA-Z0-9]{48}$/.test(value.access_token) || typeof value.refresh_token !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.refresh_token) || !integer(value.expires_in) ||
    typeof value.account_id !== "string" || !/^\d+$/.test(value.account_id)) {
    throw new Error("Tokenboo returned invalid credentials.")
  }
  return Credential.OAuth.make({
    type: "oauth", methodID, access: value.access_token, refresh: value.refresh_token,
    expires: Date.now() + value.expires_in * 1000,
    metadata: { maskedPhone: accountLabel({ maskedPhone: value.masked_phone }) },
  })
}

const attempt = <T>(fn: (signal: AbortSignal) => Promise<T>) =>
  Effect.tryPromise({ try: fn, catch: error => error instanceof Error ? error : new Error("Tokenboo request failed.") })

async function request(origin: string, path: string, fields: Record<string, string>, signal: AbortSignal) {
  const res = await fetch(origin + "/api/opencode/" + path, {
    method: "POST", redirect: "error", headers: { Accept: "application/json" },
    body: new URLSearchParams({ ...fields, client_id: clientID }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  })
  const body: unknown = await res.json().catch(() => null)
  return { ok: res.ok, status: res.status, error: record(body) ? body.error : undefined, body }
}

function poll(origin: string, device: Device, expires: number): Effect.Effect<Credential.OAuth, Error> {
  const loop = (seconds: number): Effect.Effect<Credential.OAuth, Error> => Effect.gen(function* () {
    if (Date.now() + seconds * 1000 >= expires) {
      return yield* Effect.fail(new Error("Tokenboo authorization expired. Start a new connection."))
    }
    yield* Effect.sleep(seconds * 1000)
    const res = yield* attempt(signal => request(origin, "token", {
      grant_type: deviceGrant, device_code: device.device_code,
    }, signal)).pipe(Effect.catch(() => Effect.succeed(undefined)))
    if (!res || res.status >= 500 || res.status === 429) return yield* loop(Math.min(seconds * 2, 60))
    if (res.ok) return yield* Effect.try({ try: () => asCredential(res.body), catch: () => new Error("Invalid Tokenboo credential.") })
    if (res.error === "authorization_pending") return yield* loop(seconds)
    if (res.error === "slow_down") return yield* loop(seconds + 5)
    return yield* Effect.fail(new Error(
      res.error === "access_denied" ? "Tokenboo authorization denied." : "Tokenboo authorization is no longer valid.",
    ))
  })
  return loop(device.interval)
}

function limit(value: unknown) {
  if (integer(value)) return value
  if (typeof value !== "string") return 0
  const normalized = value.trim().replaceAll(",", "")
  const parts = /^(\d+(?:\.\d+)?)\s*([KM])?$/i.exec(normalized)
  if (!parts) return 0
  const parsed = Math.floor(Number(parts[1]) * (parts[2]?.toUpperCase() === "M" ? 1e6 : parts[2] ? 1e3 : 1))
  return integer(parsed) ? parsed : 0
}

function mapCatalog(body: unknown): Model.Info[] {
  if (!record(body) || !Array.isArray(body.data)) throw new Error("Tokenboo model inventory is invalid.")
  const result = new Map<string, Model.Info>()
  for (const raw of body.data) {
    if (!record(raw) || typeof raw.id !== "string" || !raw.id.trim()) continue
    const model = raw as CatalogModel
    const types = Array.isArray(model.supported_endpoint_types) ? model.supported_endpoint_types : []
    const category = model.metadata?.category
    if (category && category !== "text" && category !== "chat") continue
    const pkg = types.includes("openai") ? chat : types.some(type => type === "openai_response" || type === "openai-response") ? responses : undefined
    if (!pkg) continue
    const modelID = Model.ID.make(model.id)
    const images = Array.isArray(model.modalities?.input) && model.modalities.input.includes("image")
    result.set(model.id, {
      ...Model.Info.default(providerID, modelID),
      package: pkg,
      capabilities: { tools: true, input: images ? ["text", "image"] : ["text"], output: ["text"] },
      limit: { context: limit(model.metadata?.context_length), output: limit(model.metadata?.max_output) },
      variants: reasoningEfforts(model.metadata?.thinking_level).map(effort => ({
        id: Model.VariantID.make(effort),
        settings: { reasoningEffort: effort },
      })),
      cost: runeCost(model.metadata?.text_price_snapshot),
    })
  }
  return [...result.values()]
}

export default Plugin.define({
  id: "tokenboo.opencode",
  effect: ctx => Effect.gen(function* () {
    const origin = safeOrigin(ctx.options.origin)
    const baseURL = origin + "/v1"
    type Connection = NonNullable<Effect.Success<ReturnType<typeof ctx.integration.connection.active>>>
    let catalog: { connection: Connection; models: Model.Info[] } | undefined

    yield* ctx.provider.transform(editor => {
      editor.add({
        info: {
          ...Provider.Info.empty(providerID), name, integrationID: id,
          activation: "auto", package: chat, settings: { baseURL, provider: id },
        },
        models: catalog?.models ?? [],
        sourceConnection: catalog?.connection,
      })
    })

    yield* ctx.integration.transform(editor => {
      for (const method of editor.method.list(id)) {
        if (method.type !== "oauth" || method.id !== methodID) editor.method.remove(id, method)
      }
      editor.method.update({
        integrationID: id,
        method: { type: "oauth", id: methodID, label: "Sign in with Tokenboo" },
        label: credential => accountLabel(credential.metadata),
        authorize: () => attempt(async signal => {
          const res = await request(origin, "device", {}, signal)
          if (!res.ok) throw new Error("Could not start Tokenboo authorization.")
          const d = decodeDevice(res.body, origin === apiOrigin ? officialOrigin : origin)
          const expiresAt = Date.now() + d.expires_in * 1000
          return {
            mode: "auto" as const, url: d.verification_uri_complete, expiresAt,
            instructions: "Match code " + d.user_code + " in your browser, then approve the connection.",
            callback: poll(origin, d, expiresAt),
          }
        }),
        refresh: credential => attempt(async signal => {
          const res = await request(origin, "token", {
            grant_type: "refresh_token", refresh_token: credential.refresh,
          }, signal)
          if (!res.ok) throw new Error(res.error === "invalid_grant"
            ? "Tokenboo connection expired or was revoked. Sign in again."
            : "Could not refresh the Tokenboo connection.")
          return asCredential(res.body)
        }),
        revoke: credential => attempt(async signal => {
          const res = await request(origin, "revoke", { token: credential.refresh }, signal)
          if (!res.ok) throw new Error("Could not revoke the Tokenboo connection. Delete it in API Keys.")
        }),
      })
      editor.update(id, integration => { integration.name = name })
    })
    // The provider catalog belongs to the active connection, never a
    // different account. Native credential resolution handles refresh.
    const refreshCatalog = Effect.gen(function* () {
      const connection = yield* ctx.integration.connection.active(id)
      const value = connection ? yield* ctx.integration.connection.resolve(connection) : undefined
      if (!connection || !value || value.type !== "oauth" || value.methodID !== methodID) {
        if (catalog) {
          catalog = undefined
          yield* ctx.provider.reload()
        }
        return
      }
      const models = yield* attempt(async signal => {
        const res = await fetch(baseURL + "/models?include_metadata=true&include_tariff=true", {
          redirect: "error", headers: { Authorization: "Bearer " + value.access },
          signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        })
        if (!res.ok) throw new Error("Could not read the Tokenboo model catalog.")
        return mapCatalog(await res.json())
      })
      const active = yield* ctx.integration.connection.active(id)
      if (active?.id !== connection.id) return
      if (catalog?.connection.id === connection.id && JSON.stringify(catalog.models) === JSON.stringify(models)) return
      catalog = { connection, models }
      yield* ctx.provider.reload()
    }).pipe(Effect.catch(() => Effect.void))

    yield* ctx.integration.reload()
    yield* ctx.event.subscribe({ types: ["integration.updated", "provider.updated"] }).pipe(
      Stream.runForEach(() => refreshCatalog),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* refreshCatalog
    yield* Effect.forever(Effect.sleep("60 seconds").pipe(Effect.andThen(refreshCatalog))).pipe(Effect.forkScoped)
  }),
})
