# AI 生图元数据 / Prompt 提取与去隐痕清理器

本地单文件网页工具。双击 `index.html`，浏览器打开就能用。不用安装、不用注册、不用联网，图片不上传。

把 AI 生图得到的 PNG / WebP / JPEG 拖进去，直接从文件二进制里读出隐藏 Prompt、ComfyUI Workflow、EXIF / XMP。发到 X 或其它社交平台前，可以一键去掉这些隐痕，导出干净图。

## 怎么打开

1. 下载本文件夹里的 `index.html`
2. 双击，用 Chrome / Edge / Safari / Firefox 打开
3. 拖放图片，或点「示例 1 / 示例 2」立刻试

也可以直接打开仓库里的这个文件：`ai-image-prompt-inspector/index.html`

## 能做什么

- **读隐藏元数据**：PNG `tEXt` / `iTXt`（含 zlib 压缩）/ `zTXt`，WebP `EXIF` / `XMP `，JPEG `COM` / `APP1`。
- **识别常见生图格式**：
  - Stable Diffusion / A1111 / Forge / Civitai 的 `parameters`：拆出正向 Prompt、负向 Prompt、Steps、Sampler、CFG、Seed、Size、Model 等。
  - ComfyUI 的 `prompt` / `workflow` JSON：提取 CLIP 文本、模型名、KSampler 参数、节点数，可查看 JSON，并导出 Workflow。
  - NovelAI 的 `Comment` / `Description` / `Software`：提取 prompt、uc、steps、scale、seed、sampler。
  - 普通图片：仍显示分辨率、大小、格式；没有隐藏信息时提示「未检测到隐藏 Prompt / EXIF 元数据（图很干净）」。
- **一键去隐痕导出干净图**：本地去掉 PNG 文本块、EXIF、XMP、ComfyUI Workflow、GPS 等，下载干净文件，并显示清理前后字节数和去掉的字段数。
- **内置示例**：页面会现场生成带真实 PNG `tEXt` 块和 CRC32 的样图，走同一套解析器，方便马上试提取和清理。

## 建议用法

1. 先点示例，确认能读出 Prompt。
2. 再拖自己的原图。有些网站上传后会清掉元数据，检查时尽量用生成器直接保存的原图。
3. 复制需要的 Prompt 或参数。
4. 准备公开发图时，点「一键去隐痕导出干净图」，确认字段已清空再发。

## 文件

- `index.html`：全部功能都在这一个文件里，无外部 CDN。
- `README.md`：本说明。

## 边界

- 只能读文件里还在的元数据。被平台或聊天软件重编码过的图，Prompt 可能已经没了。
- 去隐痕会重写容器，画面内容保持原样；请保留一份原图备份。
- 免费开源，可下载、修改、转发。
