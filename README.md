# Tokenboo 拓普插件

[English](README.en.md) · [拓普](https://tokenboo.com) · [模型与价格](https://tokenboo.com/pricing)

按客户端选择一个目录安装。各插件独立更新，共用这个仓库。

| 客户端 | 功能 | 连接方式 |
| --- | --- | --- |
| [DeepSeek Harness](plugins/dsh) | 文本对话、图片和视频生成，媒体模型可自动或手动选择 | 拓普网页授权 |
| [OpenCode / Rune](plugins/opencode) | 文本模型、上下文长度、推理档位和价格信息 | OpenCode 服务端插件，拓普网页授权 |
| [Codex](plugins/codex) | 图片生成与编辑、视频提交与取回，另附文本模型配置示例 | `TOKENBOO_API_KEY` |

安装插件不会提交生成请求。使用模型时按拓普账号的实际价格计费。请勿将 API 密钥、授权码或登录凭证写入仓库或问题反馈。

## DSH

在 DSH 的「插件」页找到「实验性」分组，打开「自定义插件索引」。切换到「发现 → 添加索引源」，粘贴下面的地址。

```text
https://raw.githubusercontent.com/DianJiCloud/tokenboo-plugins/main/index.json
```

搜索 **Tokenboo 拓普**，确认安装来源为 `DianJiCloud/tokenboo-plugins` 的 `plugins/dsh` 子目录，安装并启用。进入「设置 → Tokenboo 拓普」连接账号。图片和视频可分别指定模型，也可以选择「自动（由文本模型选择）」。

在浏览器登录 `tokenboo.com`，核对账号和 DSH 显示的设备码后授权。请勿向他人提供设备码。使用期间自动续期，连续 14 天未使用后需要重新登录。

[拓普接入教程](https://tokenboo.com/docs/dsh-plugin) · [下载 ZIP 和本地安装说明](https://github.com/DianJiCloud/tokenboo-plugins/releases/tag/dsh-tokenboo%400.1.1)

[详细用法与生成指令](plugins/dsh/README.md) · [DSH 索引说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.zh.md)

## OpenCode / Rune

克隆仓库，将 [`plugins/opencode`](plugins/opencode) 的绝对路径添加到 OpenCode 服务端配置的 `plugins` 列表，重启服务后在提供商列表选择 Tokenboo。需要支持 Effect 集成接口的 OpenCode 版本。

## Codex

```sh
codex plugin marketplace add DianJiCloud/tokenboo-plugins
codex plugin add tokenboo@tokenboo-plugins
```

按[配置指南](plugins/codex/README.md)设置环境变量。在新会话中调用 `tokenboo-media` 技能。安装媒体插件不会改变 Codex 当前使用的文本模型。

## 开发

使用 Node.js 24.21 或更高版本和 Bun，在仓库根目录运行 `npm test`。插件不需要在根目录安装运行时依赖。新客户端放入 `plugins/<client>`，在对应目录提供安装说明、凭证要求和测试。维护 DSH 索引的步骤见[发布说明](RELEASING.md)。
