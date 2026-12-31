# 视频

视频调用分提交、查询和下载。记录创建响应的 `id` 或 `task_id`，兼容从顶层、`data`、`output` 或 `task` 对象中读取。若原生响应把任务 ID 写成数字，使用能保留大整数精度的解析器，并在后续请求里当作字符串处理。用提交任务的账号对应密钥查询和下载。

## 统一接口示例

以下 Seedance 示例需要 `curl`、`jq` 和已注入的 `TOKENBOO_API_KEY`。示例读取 `TOKENBOO_VIDEO_MODEL`，也可以把 `model` 改为本次任务明确指定的模型 ID。先核对模型权限。配置了 Wan、Kling 或 MiniMax 时，按下方表格选择该模型的提交路径和参数。

```bash
base="${TOKENBOO_BASE_URL:-https://api.tokenboo.com:8443}"
model="${TOKENBOO_VIDEO_MODEL:-doubao-seedance-2.0}"
prompt="一只猫缓慢走过雨后的庭院，镜头平稳推进"

jq -n --arg model "$model" --arg prompt "$prompt" \
  '{model:$model,prompt:$prompt,seconds:5}' |
  curl --silent --show-error --fail-with-body --max-time 120 \
    -H "Authorization: Bearer $TOKENBOO_API_KEY" \
    -H 'Content-Type: application/json' \
    --data-binary @- "${base%/}/v1/videos"
```

网关统一响应中的 `queued` 和 `in_progress` 表示已受理，`completed` 表示可取片，`failed` 表示终止。用以下命令查询已有任务。`task_id` 为创建时记录的 ID，脚本成功时输出原始查询 JSON，超时后保留同一个 ID 继续查询。

```bash
python3 scripts/wait_video.py "$task_id" --protocol common --timeout 600
```

统一接口完成后，把 URL 路径中的任务 ID 按单段路径编码，再下载。例如，在有 `jq` 的环境中运行以下命令。

```bash
encoded_task_id=$(printf '%s' "$task_id" | jq -sRr @uri)
curl --silent --show-error --fail-with-body --max-time 180 \
  -H "Authorization: Bearer $TOKENBOO_API_KEY" \
  -o clip.mp4 "${base%/}/v1/videos/$encoded_task_id/content"
```

`/content` 在任务完成前返回 HTTP 400，支持 `Range`。原生响应含直链时，可按实际响应读取 `content.video_url`、`content.url`、`output.results[].video_url` 等字段。向外部成品域名发请求时省略网关鉴权头。

## 模型与协议

| 模型 | 提交 | 查询 | `--protocol` |
| --- | --- | --- | --- |
| Seedance 统一 | `POST /v1/videos` | `GET /v1/videos/{id}` | `common` |
| Seedance 原生 | `POST /api/v3/contents/generations/tasks` | `GET /api/v3/contents/generations/tasks/{id}` | `seedance` |
| Wan | `POST /v1/video/generations` | `GET /v1/video/generations/{id}` | `wan` |
| Kling | `POST /kling/v1/videos/text2video` 或 `/kling/v1/videos/image2video` | `GET /v1/videos/{id}` | `common` |
| MiniMax H3 | `POST /v2/video_generation` | `GET /v2/query/video_generation/{id}` | `minimax-v2` |
| MiniMax H3 首尾帧或参考生成 | `POST /v1/videos`，发送 `task`、`conditions` 和 `target` | `GET /v1/videos/{id}` | `common` |

- Seedance 原生用 `content[]` 传文本和参考媒体。参考视频使用 URL。
- Wan 原生用 `input.prompt`、`input.media` 和 `parameters`。请求含 `input` 时保留原生提交、查询和结果结构。
- Kling 必须指定正数 `duration`。按文本或图像输入选择路径，图像路径传 `image_url` 或对应模型支持的参考字段。
- MiniMax H3 V2 用 `content`、`resolution`、`duration` 和 `ratio`，查询结果可能在 `task` 对象内。首尾帧或参考生成的 V1 在 `target.duration_seconds` 中传时长。

### Wan 3.0 Standard 720p 纯文生视频

`wan3.0-video-720p` 不带参考素材时，省略 `parameters.prompt_extend`，即使值为 `false` 也不要发送。遇到 `unsupported_parameter` 时先核对是否误传了该字段。如果用户明确要求控制提示词扩写，说明该模式不支持，不要擅自改用上游默认行为。这个限制不自动套用到 Prime 或带参考素材的请求。

```bash
base="${TOKENBOO_BASE_URL:-https://api.tokenboo.com:8443}"
prompt="雨后庭院里，一只猫缓缓穿过石板路"
jq -n --arg prompt "$prompt" \
  '{model:"wan3.0-video-720p",input:{prompt:$prompt},parameters:{duration:5,resolution:"720P",audio:false}}' |
  curl --silent --show-error --fail-with-body --max-time 120 \
    -H "Authorization: Bearer $TOKENBOO_API_KEY" \
    -H 'Content-Type: application/json' \
    --data-binary @- "${base%/}/v1/video/generations"
```

用返回的同一任务 ID 运行 `python3 scripts/wait_video.py "$task_id" --protocol wan`。计费时长以服务端明确给出的输出用量或最终账单为准，不拿请求的 `duration` 当实耗。

### 可灵的成片与计费

`kling-3.0-turbo` 按实际 **视频输出 Token** 计费。`duration` 是请求时长，`seconds` 是成片时长，二者都不是计费 Token。任务完成且有成片时可正常下载；如果任务响应没有用量，费用以[用量日志](https://tokenboo.com/usage-logs)为准，尚无结算记录就说明费用待确认。不要把缺失用量当成免费，不按秒推算、不为查费重新提交生成。其他型号先核对[模型广场](https://tokenboo.com/pricing)的计费单位。

### MiniMax H3 文生视频

```bash
base="${TOKENBOO_BASE_URL:-https://api.tokenboo.com:8443}"
prompt="一只橘猫缓步走过雨后的青石庭院，镜头平稳跟拍"
jq -n --arg prompt "$prompt" \
  '{model:"minimax-h3",content:[{type:"text",text:$prompt}],duration:5,resolution:"768P",ratio:"16:9"}' |
  curl --silent --show-error --fail-with-body --max-time 120 \
    -H "Authorization: Bearer $TOKENBOO_API_KEY" \
    -H 'Content-Type: application/json' \
    --data-binary @- "${base%/}/v2/video_generation"
```

记录响应中的 `task_id` 或 `id`，用 `python3 scripts/wait_video.py "$task_id" --protocol minimax-v2` 查询。状态成功后读取 `task.content.url` 或顶层 `content.url`，下载临时成片时省略拓普密钥。

按所用模型核对输入媒体、时长和分辨率。需要原生请求示例时查看 [Tokenboo 视频文档](https://tokenboo.com/docs/videos)及相应的 [Seedance](https://tokenboo.com/docs/seedance)、[Wan](https://tokenboo.com/docs/wan)、[Kling](https://tokenboo.com/docs/kling)小节。
