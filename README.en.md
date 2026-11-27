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
2. To use AI, open **模型设置** (Model settings). Enter the API URL, a model ID that supports images, and your API key. Select the corresponding protocol. The defaults are OpenRouter, `qwen/qwen4-max`, and Chat Completions. You can also configure a compatible Responses endpoint. The service must allow cross-origin requests from the browser.
3. Set **最大输出（tokens）** (Maximum output tokens) if needed. Leave it blank to use the OpenRouter model limit when available or the service default otherwise. Clear the field to restore automatic selection.
4. Select **AI 构建** (Build with AI). For offline generation, expand **手动调整与生成** (Manual adjustments and generation), choose **生成方式 → 本地参数** (Generation mode → Local parameters), adjust the dimensions and openings, then select **生成外壳** (Generate enclosure).
5. Inspect the exploded and assembled views. If parts interfere, use the red highlights and the details in chat to locate the overlap. You can ask for changes to openings, the enclosure shape, or the fastening method.
6. Select **导出 ZIP** (Export ZIP) to save the files.

## Acknowledgments

- Three.js renders the 3D preview. [Three.js](https://github.com/mrdoob/three.js)
- occt-import-js reads the STEP assembly. [occt-import-js](https://github.com/kovacsv/occt-import-js)
- Replicad and Open CASCADE handle solid modeling, interference checks, and CAD export. [Replicad](https://github.com/sgenoud/replicad)
- The extension entry point and packaging process use pro-api-sdk 1.6.31. [pro-api-sdk](https://github.com/easyeda/pro-api-sdk/tree/53b8e442452a064418e84ed0abf91f789e3160e2)
