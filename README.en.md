# Tokenboo plugins

[中文](README.md) · [Tokenboo](https://tokenboo.com) · [Models and pricing](https://tokenboo.com/pricing)

Install only the client you use. Model calls are billed to the connected account. Never include credentials or authorization codes in issues or commits.

## DeepSeek Harness

Enable **Custom plugin indexes** under **Plugins → Experimental**, then paste this URL in **Discover → Add index source**.

```text
https://raw.githubusercontent.com/DianJiCloud/tokenboo-plugins/main/index.json
```

Search for Tokenboo, confirm the repository and the `plugins/dsh` directory, and install the plugin. Open **Settings → Tokenboo**. Choose image and video models independently or let the text model select them. [Usage and commands](plugins/dsh/README.md)

Sign in at `tokenboo.com` and verify the account and the code shown in DSH before approving. Keep the device code private. Access renews with use and expires after 14 days of inactivity.

[Tokenboo setup guide](https://tokenboo.com/docs/dsh-plugin.en.md) · [ZIP and local installation](https://github.com/DianJiCloud/tokenboo-plugins/releases/tag/dsh-tokenboo%400.1.1)

## OpenCode / Rune

Clone this repository and add the absolute path to [plugins/opencode](plugins/opencode) to the OpenCode server's plugins list. Restart the server and connect the Tokenboo provider.

## Codex

```sh
codex plugin marketplace add DianJiCloud/tokenboo-plugins
codex plugin add tokenboo@tokenboo-plugins
```

[Configure the media skill](plugins/codex/README.md) with `TOKENBOO_API_KEY`. The optional text provider profile is separate.

## Development

Run `npm test` with Node.js 24.21+ and Bun. Put new clients in their own subdirectories under `plugins/`. See [release instructions](RELEASING.md).
