# Tokenboo for OpenCode / Rune

将整个目录安装在 OpenCode 服务器上，Rune 可通过该服务器使用拓普。需要支持 v2 Effect integration API 的版本。网页登录依赖拓普的 OpenCode 授权服务。

Install this **server plugin** on the OpenCode server Rune connects to. Use a build with the OpenCode v2 Effect integration API.

## Installation

1. Copy this directory to a trusted location on the machine running OpenCode.
2. Add it to the server's existing user-level OpenCode configuration without replacing other entries:

   ```jsonc
   {
     "plugins": ["/absolute/path/to/tokenboo-plugins/plugins/opencode"]
   }
   ```

3. Restart that OpenCode server, then in Rune open **Connect provider → Tokenboo → Sign in with Tokenboo**.
4. Verify the short code in the browser matches Rune, then approve. A model request is billed to the account displayed on the consent page. No API key is copied into the browser or project configuration.

## Credentials

- The consent page hides the middle four digits of the phone number. Use the eye to reveal it on that page. For new connections, OpenCode receives a masked label such as `138****1234`. If there is no linked number the label is `Tokenboo`. The server plugin does not add a reveal control to the OpenCode connection list.

- The device secret and one-time verification code are distinct. Only the short verification code goes to the browser. Confirmation uses the existing authenticated web session with explicit consent. A challenge expires in ten minutes.
- Access is scoped to model discovery and text inference (Chat Completions and Responses). It expires after an hour and is rotated with the refresh credential. The grant expires after 30 days. The existing account wallet, KYC and model restrictions remain in use; the grant does not provide separate spending credit.
- OpenCode handles saving the OAuth credential; project config does not contain it. Tokenboo stores hashes. Disconnect in OpenCode or delete the dedicated connection in Tokenboo **API Keys** to revoke. An existing API key does not change.

References: [OpenCode's Effect plugin API](https://opencode.ai/docs/build/plugins/effect/#integrations) and [OAuth device authorization, RFC 8628](https://www.rfc-editor.org/rfc/rfc8628).

## Model metadata accepted by Rune

The plugin requests Tokenboo's authenticated `GET /v1/models?include_metadata=true&include_tariff=true` for the active account. It translates each model's metadata into the OpenCode model registry; no Rune UI fork or manual model entry is needed.

- **Limits:** `context_length` and `max_output` map to `limit.context` and `limit.output`. For example, `1M` becomes `1000000` tokens.
- **Reasoning:** Set the channel model's `thinking_level` to a comma-separated list of explicit OpenAI-compatible effort values the route accepts, for example `low,high`. OpenCode receives `variants` with each option's `settings.reasoningEffort`. On the wire OpenAI Chat sends `reasoning_effort`, and OpenAI Responses sends `reasoning.effort`. A bare `supported` does not add an effort selector. Do not guess levels from a name or assume vendors sharing an OpenAI-compatible route support the same parameters.
- **Prices:** `text_price_snapshot` is the current account's unambiguous Tokenboo estimate, not the public list price. Each `rates` entry contains input, cached input, and output in CNY per million tokens. The snapshot carries the configured `cny_per_usd` rate and may contain either flat `rates` or context `tiers`. The plugin converts it to OpenCode's USD per million token `cost`, preserving explicit free prices and context tier boundaries. Cache writes use the ordinary input rate. If eligible routes disagree or there is no compatible quote, don't publish a made-up rate. The catalog rechecks periodically, so time-of-use prices are estimates; Tokenboo still settles the actual request.
