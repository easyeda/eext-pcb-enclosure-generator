# AI-PCB外壳生成器

[English](./README.en.md)

**本项目依赖于支持视觉能力的AI模型API，需准备好API地址，模型名称及密钥（获取方式请查询API供应商文档）**

嘉立创EDA专业版扩展。从当前 PCB 或 STEP 装配读取板形、安装孔和器件位置，生成可预览、可对话调整的三维外壳，并导出装配 STEP 和各零件的 STL。

![alt text](images/gif-3d88.gif)

## 生成效果

### DeepSeek

| 装配图 | 分解图 |
| --- | --- |
| ![alt text](images/image2.png) | ![alt text](images/image1.png) |

### GPT

| 装配图 | 分解图 |
| --- | --- |
| ![alt text](images/image4.png) | ![alt text](images/image3.png) |


## 生成预览及对话调整


![alt text](images/image5.png)

可按个性化需求自由与AI对话修改方案。你可以通过对话将螺丝装配方案重新构建了卡扣方案。

## 使用方法

1. 点击「读取当前 PCB」或「打开 STEP」，确认预览中的基板和器件位置。
2. 使用 AI 时，展开「模型设置」，按下方「API 配置」填写服务商信息并选择协议。
3. 按需设置最大输出 tokens，或留空使用自动设置。
4. 点击「AI 构建」。需要离线生成时，在「手动调整与生成」中选「生成方式 → 本地参数」，调整尺寸和孔位后点击「生成外壳」。
5. 查看分解装配和装配外观。有干涉时，结合红色标记和对话中的详情调整。也可通过对话修改开孔、外形或固定结构。
6. 确认结果后点击「导出 ZIP」。

### API 配置

![模型设置中的 API 地址、模型 ID、API Key、协议和最大输出 tokens](images/guide-api-settings.png)

默认配置为 OpenRouter、`qwen/qwen4-max` 和 Chat Completions。图中的 `https://api.example.com/v1` 和 `example-vision-model` 是占位示例，请替换为服务商提供的地址和模型 ID。

- **OpenAI 兼容 API 地址**　填写服务商的 Base URL，或填写与所选协议匹配的完整端点。Chat Completions 对应 `/chat/completions`，Responses 对应 `/responses`。服务端须允许浏览器跨域请求。
- **视觉模型 ID**　填写服务商列出的准确 ID。Chat Completions 模型须支持通过 `image_url` 接收装配视图；选择 Responses 时，模型须支持 `input_image`。
- **API 密钥（可选）**　服务商要求鉴权时，在「API Key」中粘贴密钥。免鉴权服务可留空。
- **最大输出 tokens**　留空时，插件会使用能读取到的 OpenRouter 模型限额，否则使用服务端默认值。需要手动限制输出时填正整数，清空即可恢复自动。

## 致谢

- 3D 预览由 Three.js 提供。[Three.js](https://github.com/mrdoob/three.js)
- STEP 装配读取由 occt-import-js 提供。[occt-import-js](https://github.com/kovacsv/occt-import-js)
- 实体建模、干涉检查与 CAD 导出使用 Replicad 和 Open CASCADE。[Replicad](https://github.com/sgenoud/replicad)
- 扩展入口编译和打包基于 pro-api-sdk 1.6.31。[pro-api-sdk](https://github.com/easyeda/pro-api-sdk/tree/53b8e442452a064418e84ed0abf91f789e3160e2)
