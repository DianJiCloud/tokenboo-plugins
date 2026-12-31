# 图片

以下命令需要 `curl`、`jq` 和已注入的 `TOKENBOO_API_KEY`。示例读取 `TOKENBOO_IMAGE_MODEL`，也可以把 `model` 改为本次任务明确指定的图片模型 ID。确认模型在当前密钥的可用列表中。

## 生成

```bash
base="${TOKENBOO_BASE_URL:-https://api.tokenboo.com:8443}"
model="${TOKENBOO_IMAGE_MODEL:-qwen-image-2.1}"
prompt="一只橘猫坐在雨后的石阶上，自然光，写实摄影"

jq -n --arg model "$model" --arg prompt "$prompt" '{model:$model,prompt:$prompt,n:1}' |
  curl --silent --show-error --fail-with-body --max-time 180 \
    -H "Authorization: Bearer $TOKENBOO_API_KEY" \
    -H 'Content-Type: application/json' \
    --data-binary @- "${base%/}/v1/images/generations"
```

`size`、`seed`、`response_format` 取决于模型。通过 JSON 传参考图时，支持此方式的模型可在 `image` 中接收 URL 或 URL 数组。默认只生成一张。`n` 支持的网关范围为 `1–128`，模型可能有更窄的限制。

成功响应中的 `data[]` 可能包含 `url` 或 `b64_json`。若 `url` 以 `data:image/` 开头，解码逗号后的 Base64 并保存文件。若返回 `b64_json`，直接解码。若是 HTTPS 文件链接，发起单独的下载请求，省略网关鉴权头。保留实际媒体格式，交付保存后的文件或可访问链接。

## 上传参考图编辑

Seedream 和 Qwen-Image 可走 `POST /v1/images/edits`。使用 multipart 上传本地文件，把 `reference` 设置为用户提供的文件路径。

```bash
curl --silent --show-error --fail-with-body --max-time 180 \
  -H "Authorization: Bearer $TOKENBOO_API_KEY" \
  --form-string "model=$model" --form-string "prompt=$prompt" \
  -F "image=@$reference" "${base%/}/v1/images/edits"
```

多张参考图使用重复的 `image[]` 文件字段。这两族模型按提示词编辑参考图，网关会拒绝 `mask`。支持参考图 JSON 的模型也可走生成接口的 `image` 字段。更多参数见 [Tokenboo 图片文档](https://tokenboo.com/docs/images)。
