# AI PCB Enclosure Generator

[简体中文](./README.md)

An extension for EasyEDA Pro that reads the board outline, mounting holes, and component positions from the current PCB or a STEP assembly. Preview the enclosure in 3D, refine it in chat, and export an assembly STEP and an STL for each part.

![Enclosure design workflow in EasyEDA Pro](images/gif-3d88.gif)

## Generated enclosures

### DeepSeek

| Assembled view | Exploded view |
| --- | --- |
| ![Enclosure designed with DeepSeek](images/image2.png) | ![Exploded view of the DeepSeek design](images/image1.png) |

### GPT

| Assembled view | Exploded view |
| --- | --- |
| ![Enclosure designed with GPT](images/image4.png) | ![Exploded view of the GPT design](images/image3.png) |

## Preview and revise in chat

![Revising the fastening method in chat](images/image5.png)

Describe the change you want in chat. For example, ask the AI to replace a screw-fastened assembly with snap-fit clips.

## Usage

1. Select **读取当前 PCB** (Read current PCB) or **打开 STEP** (Open STEP). Check the board and component positions in the preview.
2. To use AI, open **模型设置** (Model settings), enter your provider details, and select a protocol as described under **API configuration** below.
3. Set a maximum output token count if needed, or leave it blank for automatic selection.
4. Select **AI 构建** (Build with AI). For offline generation, expand **手动调整与生成** (Manual adjustments and generation), choose **生成方式 → 本地参数** (Generation mode → Local parameters), adjust the dimensions and openings, then select **生成外壳** (Generate enclosure).
5. Inspect the exploded and assembled views. If parts interfere, use the red highlights and the details in chat to locate the overlap. You can ask for changes to openings, the enclosure shape, or the fastening method.
6. Select **导出 ZIP** (Export ZIP) to save the files.

### API configuration

![Model settings showing the API URL, model ID, API key, protocol, and maximum output tokens](images/guide-api-settings.png)

The defaults are OpenRouter, `qwen/qwen4-max`, and Chat Completions. The screenshot uses `https://api.example.com/v1` and `example-vision-model` as placeholders. Replace both with values from your provider.

- **OpenAI-compatible API URL** — Enter the provider’s base URL or a full endpoint matching the selected protocol. Use `/chat/completions` for Chat Completions or `/responses` for Responses. The service must allow cross-origin requests from the browser.
- **Vision model ID** — Enter the exact ID listed by your provider. With Chat Completions, the model must accept assembly images through `image_url`. With Responses, it must support `input_image`.
- **API key (optional)** — Paste the key into **API Key** if your provider requires authentication. Leave it blank for a service that allows unauthenticated requests.
- **Maximum output tokens** — Leave this blank to use the OpenRouter model limit when available or the service default otherwise. Enter a positive integer to set a manual limit. Clear the field to restore automatic selection.

## Acknowledgments

- Three.js renders the 3D preview. [Three.js](https://github.com/mrdoob/three.js)
- occt-import-js reads the STEP assembly. [occt-import-js](https://github.com/kovacsv/occt-import-js)
- Replicad and Open CASCADE handle solid modeling, interference checks, and CAD export. [Replicad](https://github.com/sgenoud/replicad)
- The extension entry point and packaging process use pro-api-sdk 1.6.31. [pro-api-sdk](https://github.com/easyeda/pro-api-sdk/tree/53b8e442452a064418e84ed0abf91f789e3160e2)
