---
name: tokenboo-media
description: Integrate Tokenboo image generation, image editing, and video generation into agents or applications. Use for Tokenboo model discovery, API request examples, video task polling and media downloads.
---

# Tokenboo 图片与视频接入

## 配置

| 环境变量 | 用途 |
| --- | --- |
| `TOKENBOO_API_KEY` | 必填。注入带 `sk-` 前缀的完整拓普密钥，向网关发送 `Authorization: Bearer <key>`。 |
| `TOKENBOO_BASE_URL` | 可选。默认 `https://api.tokenboo.com:8443`，填写不带 `/v1` 的网关地址。 |
| `TOKENBOO_IMAGE_MODEL` | 可选。默认选用的图片模型 ID，例如 `qwen-image-2.1`。 |
| `TOKENBOO_VIDEO_MODEL` | 可选。默认选用的视频模型 ID，例如 `minimax-h3`。 |

通过 Agent 的密钥配置或启动环境注入 `TOKENBOO_API_KEY`。任务中明确指定的模型优先于环境变量。未配置默认模型时，从当前密钥可用的模型中选一个符合任务的模型。用以下命令确认精确模型 ID，再到[模型广场](https://tokenboo.com/pricing)核对类别、能力和计费单位。

```bash
base="${TOKENBOO_BASE_URL:-https://api.tokenboo.com:8443}"
curl --silent --show-error --fail-with-body --max-time 15 \
  -H "Authorization: Bearer $TOKENBOO_API_KEY" "${base%/}/v1/models" |
  jq -r '.data[].id'
```

图片生成、参考图和上传编辑见 [references/images.md](references/images.md)。视频提交时按实际模型选择协议，查询同一个任务时沿用该协议。模型与协议的对应关系见 [references/videos.md](references/videos.md)。下载其他域名的成品时省略 Tokenboo 鉴权头。

## 执行

- 用户只要求接入代码时，用模拟响应验证。用户要求实际生成时，才提交会产生费用的请求。按用户要求设置张数、时长、分辨率，缺少参数时使用模型允许的默认值。
- 视频提交后立即记录任务 ID 和查询协议。从技能目录运行 `python3 scripts/wait_video.py <task_id> --protocol <protocol>` 查询已有任务，等待成功后取片。轮询超时可用同一 ID 继续等待。创建请求超时且没有拿到 ID 时，先查任务记录确认是否受理，避免重复提交产生费用。
- 接口报错时优先保留 HTTP 状态和 `error.message`。`401` 检查密钥，`403` 按返回检查权限或实名要求，`429` 遵守 `Retry-After`。视频任务失败时保留任务 ID 和失败原因，供后续排查。
- 实际生成完成后交付图片文件、成片文件或用户可访问的链接。附上模型 ID，视频再附任务 ID。文件链接可能有时效，用户要求长期保留时及时保存文件。
