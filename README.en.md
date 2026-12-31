# Tokenboo plugins

[中文](README.md) · [Tokenboo](https://tokenboo.com) · [Models and pricing](https://tokenboo.com/pricing)

Install only the client you use. Model calls are billed to the connected account. Never include credentials or authorization codes in issues or commits.

## DeepSeek Harness

Enable **Custom plugin indexes** under **Plugins → Experimental**, then paste this URL in **Discover → Add index source**.

```text
https://raw.githubusercontent.com/DianJiCloud/tokenboo-plugins/main/index.json
```

Search for Tokenboo, confirm the repository and the `plugins/dsh` directory, and install the plugin. Open **Settings → Tokenboo**. Choose image and video models independently or let the text model select them. [Usage and commands](plugins/dsh/README.md)

Device sign-in requires server support. The plugin has been tested against a development deployment. Installation alone cannot enable sign-in on a site where the device flow is disabled.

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
