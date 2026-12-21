# YouTube 视频免费提取工具

免费、本地运行、单文件 Python 程序。粘贴 YouTube 公开视频链接，就能提取：

- 🎬 视频 mp4（最高画质 / 720p / 480p）
- 🎵 音频 m4a / mp3
- 💬 字幕 srt（中文/英文，含自动生成字幕）

不用注册、不用付费、不上传你的链接到任何第三方网站，全部在你自己电脑上跑。
只提取公开视频，不绕过会员、付费、DRM 或地区限制。

## 小白步骤（Mac）

### 第 1 步：装 Python
Mac 一般自带。打开「终端」，输入：

```bash
python3 --version
```

能看到版本号就行。没有就去 https://www.python.org/downloads/ 下载安装。

### 第 2 步：装 yt-dlp（真正干活的下载引擎，开源免费）

```bash
pip3 install yt-dlp
```

如果报错 `externally-managed-environment`，改用：

```bash
python3 -m venv .venv
.venv/bin/pip install yt-dlp
```

后面启动就用 `.venv/bin/python app.py`。

### 第 3 步：（可选）装 ffmpeg
提取 mp3、合并高清视频要用。Mac：

```bash
brew install ffmpeg
```

没装 brew 就去 https://brew.sh 按它首页命令装。只下 720p 以下或 m4a 音频，不装也能用。

### 第 4 步：启动

把 `app.py` 放到一个文件夹里，在终端进到那个文件夹：

```bash
cd 你放app.py的文件夹
python3 app.py
```

看到「YouTube提取工具已启动：http://127.0.0.1:7870」就成功了。

### 第 5 步：用

1. 浏览器打开 http://127.0.0.1:7870
2. 粘贴 YouTube 链接（watch?v=... 或 youtu.be/... 都行）
3. 先点「先解析」，确认标题封面没错
4. 选类型：视频 / 音频 / 字幕，点「开始提取」
5. 等它完成，点页面上的文件名下载；文件同时存在 `app.py` 旁边的 `downloads` 文件夹里

### 第 6 步：停止
回到终端按 `Ctrl + C`。

## Windows 步骤

1. 去 https://www.python.org/downloads/ 装 Python，安装时勾选 **Add Python to PATH**
2. 打开命令提示符：`pip install yt-dlp`
3. mp3/高清合并需要 ffmpeg：https://www.gyan.dev/ffmpeg/builds/ 下载，解压后把 `bin` 文件夹加进系统 PATH
4. 进 app.py 所在文件夹：`python app.py`
5. 浏览器打开 http://127.0.0.1:7870，后面一样

## 常见问题

**Q：提示缺少 yt-dlp？**
A：没装成功。重新跑第 2 步；用了虚拟环境的话，启动要用 `.venv/bin/python app.py`。

**Q：下载失败，提示 Sign in / members-only / Private？**
A：那是需要登录、会员专享或私密视频，本工具不绕过，换公开视频。

**Q：字幕提取没文件？**
A：这个视频没有中/英文字幕，也没有自动字幕，换个视频试。

**Q：画质没有 4K？**
A：最高画质模式会拿能拿到的最高 mp4；有些视频高清是 webm 格式会被跳过求兼容。想要原画质可改 app.py 里的 format。

**Q：端口 7870 被占用？**
A：换个端口启动：`PORT=7871 python3 app.py`，浏览器开 http://127.0.0.1:7871

**Q：能下播放列表吗？**
A：默认只下单个视频（防误下几百个）。要下列表，把 app.py 里 `noplaylist: True` 改成 `False`。

**Q：合法吗？**
A：工具本身是开源 yt-dlp 的本地界面。下载内容请自己收藏学习，尊重版权，不要商用或二次发布侵权内容，不要下载你没有权利保存的内容。

## 文件说明

- `app.py` — 全部程序，就这一个文件
- `downloads/` — 提取出来的文件都放这里（自动创建）
- `README.md` — 本说明

## 技术说明

- 界面：Python 标准库 http.server，无需 Flask 等框架
- 下载：yt-dlp（https://github.com/yt-dlp/yt-dlp）
- 只允许 youtube.com / youtu.be 域名链接
- 只监听 127.0.0.1，本机以外访问不了
