# Tokenboo

Chat, create images and generate videos in DSH with your Tokenboo account. Sign in once to use your available models without copying an API key.

## Sign in and check your balance

1. Open **Settings → Tokenboo** and choose **Sign in with Tokenboo**.
2. At `tokenboo.com`, check the account and match the device code with DSH. Approve only requests you started.
3. Return to DSH. The eye button briefly reveals your masked phone number. Select **Refresh balance** to check your current balance in CNY.

![DSH settings showing a masked phone number, model counts and the demo balance](settings-en.jpg)

The demo account has a zero balance. If you connected before 0.1.2, disconnect and sign in again to grant balance access. The plugin cannot manage your account or read billing history.

## Choose image and video models

In a new chat, choose a Tokenboo text model that supports tools. Under **Settings → Tokenboo → Media models**, set the image and video preferences separately.

- Leave a selection on **Automatic** to let the text model choose. Try “Draw a red sailboat on a misty lake at sunrise.”
- Pin a model for either type of media or both. If it becomes unavailable, refresh the model list and make another selection.

![Qwen Image 2.1 selected with the video menu open on MiniMax H3](models-en.jpg)

## Describe what you want and attach references

Choose a text model that supports tools. Paste or drag images into your message and describe the result. The agent follows your model preferences and supplies the API parameters. For example:

- “Keep this composition, change the scene to a rainy night, and make two 2K images without watermarks.”
- “Use the first image as the opening frame and the second as the closing frame. Create a six-second landscape clip with a slow push-in and ambient sound.”
- “Turn this screenshot into a single HTML file in the workspace.” Use a vision-capable text model for this task.

Regular chat and `/tb-image` or `/tb-video` without `--model` use the current agent. Attach PNG, JPEG or WebP images up to 32 MiB combined, subject to DSH and model limits. Provide accessible HTTPS links for video or audio references. Available options and charges depend on the model, output count, dimensions and duration.

## Generate directly

Enter one command at a time. The first lists available models. Each of the next two submits a billable request. Use model names from your own list.

```text
/tb-models
/tb-image --model qwen-image-2.1 A red sailboat on a misty lake at sunrise
/tb-video --model minimax-h3 5 A red sailboat glides slowly to the right, fixed camera
```

Chat and media requests are billed to the connected account and renew access for 14 days. Checking the balance or refreshing the model list does not extend access. Disconnecting leaves submitted jobs running.

[Setup guide](https://tokenboo.com/docs/dsh-plugin.en.md) · [Pricing](https://tokenboo.com/pricing) · [Usage logs](https://tokenboo.com/usage-logs/common)
