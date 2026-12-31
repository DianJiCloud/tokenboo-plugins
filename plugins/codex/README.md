# Tokenboo for Codex

## 安装与使用

在支持插件的 Codex CLI 中运行以下命令。

```sh
codex plugin marketplace add DianJiCloud/tokenboo-plugins
codex plugin add tokenboo@tokenboo-plugins
```

在启动 Codex 的环境中设置 `TOKENBOO_API_KEY`。可用 `TOKENBOO_IMAGE_MODEL` 和 `TOKENBOO_VIDEO_MODEL` 分别指定默认模型。请在新会话中使用 [tokenboo-media](skills/tokenboo-media/SKILL.md) 技能。首次验证可输入「使用 tokenboo-media 列出我能用的图片和视频模型，不要发起生成」。实际生成会产生费用。

插件包含媒体技能、接口示例和 Python 3 视频任务查询脚本。文本模型另行配置。如需接入文本模型，请参考[示例](tokenboo.config.toml)，在 Codex 配置目录中保存为 `tokenboo.config.toml`，保留原配置，再用 `codex --profile tokenboo --model <可用模型名>` 启动。配置文件只引用环境变量名。

## Usage

After installing, set `TOKENBOO_API_KEY` in the environment used to launch Codex. Optionally set `TOKENBOO_IMAGE_MODEL` and `TOKENBOO_VIDEO_MODEL`. Start a fresh session and ask the tokenboo-media skill to list available models without generating anything. Image and video generation incur charges. Video polling requires Python 3.

To use a Tokenboo text model, save the optional [profile](tokenboo.config.toml) alongside your existing Codex config and launch `codex --profile tokenboo --model <model-id>`. The plugin does not edit your configuration.

[Codex plugin packaging](https://developers.openai.com/plugins/build/plugins) · [Tokenboo](https://tokenboo.com)
