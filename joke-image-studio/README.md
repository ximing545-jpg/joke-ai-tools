# Joke Image Studio

免费、开源、本地运行的 AI 作图软件。不用账号，不用 API Key，不把提示词发到云端。

它是一个简单网页界面，调用你自己电脑上的 [ComfyUI](https://github.com/comfyanonymous/ComfyUI) 和本地模型出图。

## 能做什么

- 真人写真
- 时尚写真
- 泳装时尚
- 成人艺术裸体（只限虚构成年人）
- 选择本地模型、尺寸、步数、CFG、种子
- 生成后直接预览和下载

能不能出裸体、画质好不好，取决于你安装的模型。软件本身不内置模型，也不联网审查普通提示词；成人模式只允许虚构成年人，禁止未成年人、真人/名人裸体和非自愿内容。

## 快速开始

1. 安装并启动 ComfyUI，默认地址 `http://127.0.0.1:8188`
2. 把 checkpoint 模型放进 ComfyUI 的 `models/checkpoints/`
3. 启动本软件：

```bash
python3 app.py
```

4. 打开浏览器：

```text
http://127.0.0.1:7865
```

不需要安装第三方 Python 包，只用 Python 标准库。

## 配置

ComfyUI 不在默认地址时：

```bash
COMFYUI_URL=http://127.0.0.1:8188 PORT=7865 python3 app.py
```

## 推荐参数

- SD1.5 写实模型：512×768，25 步，CFG 7
- 电脑较慢：512×512 或 512×768，15–20 步
- 想要更稳：提示词写英文，人物年龄明确写 `adult fictional woman/man`

## 开源协议

MIT License。免费使用、修改和分发。

## 提醒

请遵守当地法律和模型许可证。只生成虚构成年人；不要用它制作真人、名人或未成年人的裸体图片。
