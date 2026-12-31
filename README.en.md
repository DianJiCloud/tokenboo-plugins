# Tokenboo plugins

[中文](README.md) · [Tokenboo](https://tokenboo.com) · [Models and pricing](https://tokenboo.com/pricing)

Install only the client you use. Model calls are billed to the connected account. Never include credentials or authorization codes in issues or commits.

## DeepSeek Harness

Enable **Custom plugin indexes** under **Plugins → Experimental**, then paste this URL in **Discover → Add index source**.

```text
https://huahao-base.oss-cn-guangzhou.aliyuncs.com/tokenboo/plugins/index.json
```

Search for Tokenboo, check the package name `dsh-tokenboo`, then install and enable it. Both the index and the package are served from OSS. Open **Settings → Tokenboo** to view your balance. Older connections require a new sign-in for balance access. Choose image and video models independently or let the text model select them. [Illustrated guide](plugins/dsh/docs/DETAIL.md)

Sign in at `tokenboo.com` and verify the account and the code shown in DSH before approving. Keep the device code private. Access renews with use and expires after 14 days of inactivity.

[Tokenboo setup guide](https://tokenboo.com/docs/dsh-plugin.en.md) · [Download ZIP](https://huahao-base.oss-cn-guangzhou.aliyuncs.com/tokenboo/plugins/files/dsh-tokenboo-0.1.5.zip)

## OpenCode / Rune

[Download the OpenCode ZIP](https://huahao-base.oss-cn-guangzhou.aliyuncs.com/tokenboo/plugins/files/opencode-a744848.zip) and extract it or clone this repository. Add the absolute path to [plugins/opencode](plugins/opencode) to the OpenCode server's plugins list. Restart the server and connect the Tokenboo provider.

## Development

Run `npm test` with Node.js 24.21+ and Bun. Put new clients in their own subdirectories under `plugins/`. See [release instructions](RELEASING.md).
