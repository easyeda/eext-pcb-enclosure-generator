# AI-PCB外壳生成器

[English](./README.en.md)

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
2. 使用 AI 时，展开「模型设置」，填写 API 地址、支持图像输入的模型 ID 和 API Key，并选择对应协议。初始配置为 OpenRouter、`qwen/qwen4-max` 和 Chat Completions，也可配置兼容的 Responses 服务。服务需允许浏览器跨域请求。
3. 按需填写「最大输出（tokens）」。留空时，若能读取 OpenRouter 模型限额，就使用自动配置，否则使用服务端默认值。清空手动设置即可恢复自动。
4. 点击「AI 构建」。需要离线生成时，在「手动调整与生成」中选「生成方式 → 本地参数」，调整尺寸和孔位后点击「生成外壳」。
5. 查看分解装配和装配外观。有干涉时，结合红色标记和对话中的详情调整。也可通过对话修改开孔、外形或固定结构。
6. 确认结果后点击「导出 ZIP」。


## 致谢

- 3D 预览由 Three.js 提供。[Three.js](https://github.com/mrdoob/three.js)
- STEP 装配读取由 occt-import-js 提供。[occt-import-js](https://github.com/kovacsv/occt-import-js)
- 实体建模、干涉检查与 CAD 导出使用 Replicad 和 Open CASCADE。[Replicad](https://github.com/sgenoud/replicad)
- 扩展入口编译和打包基于 pro-api-sdk 1.6.31。[pro-api-sdk](https://github.com/easyeda/pro-api-sdk/tree/53b8e442452a064418e84ed0abf91f789e3160e2)
