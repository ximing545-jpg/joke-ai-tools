#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
YouTube 视频免费提取工具（本地单文件版）
- 只用 Python 标准库做网页界面，下载靠 yt-dlp
- 支持：视频(mp4) / 音频(m4a/mp3) / 字幕(srt)
- 只处理公开视频，不绕过付费、会员、DRM 或地区限制
用法:
    pip install yt-dlp
    python3 app.py
然后浏览器打开 http://127.0.0.1:7870
"""
import json, os, re, sys, threading, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE = Path(__file__).resolve().parent
DOWNLOADS = BASE / "downloads"
DOWNLOADS.mkdir(exist_ok=True)
PORT = int(os.environ.get("PORT", "7870"))
ALLOWED_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com",
                 "music.youtube.com", "youtu.be", "www.youtu.be"}

try:
    import yt_dlp
except ImportError:
    print("缺少 yt-dlp，先安装： pip install yt-dlp")
    print("Mac 上如果提示 externally-managed-environment，用： pip install --user yt-dlp")
    print("或建虚拟环境： python3 -m venv .venv && .venv/bin/pip install yt-dlp && .venv/bin/python app.py")
    sys.exit(1)

PAGE = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>YouTube 视频免费提取</title>
<style>
body{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#111;color:#eee;margin:0;padding:20px}
.wrap{max-width:760px;margin:0 auto}h1{font-size:26px}.card{background:#1c1c1e;border:1px solid #333;border-radius:14px;padding:18px;margin:14px 0}
input[type=text]{width:100%;box-sizing:border-box;padding:13px;border-radius:10px;border:1px solid #444;background:#000;color:#fff;font-size:16px}
select,button{padding:11px 14px;border-radius:10px;border:1px solid #444;background:#2a2a2c;color:#fff;font-size:15px}
button{background:#e62117;border-color:#e62117;font-weight:700;cursor:pointer}button:disabled{opacity:.5}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}.tip{color:#aaa;font-size:13px;line-height:1.7}
#out{white-space:pre-wrap;word-break:break-all;line-height:1.7}img{max-width:320px;border-radius:10px}
a{color:#6ab0ff}
</style></head><body><div class="wrap">
<h1>🎬 YouTube 视频免费提取</h1>
<div class="card">
<div class="tip">粘贴 YouTube 公开视频链接，选要提取什么，点开始。文件会存到本工具旁边的 <b>downloads</b> 文件夹，也能在这里点链接下载。</div>
<p><input id="url" type="text" placeholder="https://www.youtube.com/watch?v=... 或 https://youtu.be/..."></p>
<div class="row">
<select id="mode">
<option value="video_best">视频 · 最高画质 mp4</option>
<option value="video_720">视频 · 720p mp4（省流量）</option>
<option value="video_480">视频 · 480p mp4</option>
<option value="audio_m4a">音频 · m4a</option>
<option value="audio_mp3">音频 · mp3（需要 ffmpeg）</option>
<option value="subtitle">字幕 · srt（中/英文，含自动字幕）</option>
</select>
<button id="infoBtn" onclick="info()">先解析</button>
<button id="goBtn" onclick="go()">开始提取</button>
</div></div>
<div class="card"><div id="out">还没开始。先粘链接。</div></div>
<div class="card tip">说明：只提取公开视频；会员/付费/DRM/地区限制的视频提不了，这是正常的。下载的视频请自己收藏学习，尊重版权，不要拿去商用或二次发布侵权内容。</div>
</div><script>
const out=document.getElementById('out');
async function post(path){
 const url=document.getElementById('url').value.trim(),mode=document.getElementById('mode').value;
 if(!url){out.textContent='先粘贴链接';return}
 out.textContent='处理中，大视频要等一会儿，别关页面…';
 document.querySelectorAll('button').forEach(b=>b.disabled=true);
 try{
  const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url,mode})});
  const d=await r.json();
  if(!d.ok){out.textContent='失败：'+d.error}
  else if(d.files){out.innerHTML='✅ 完成！\\n'+d.files.map(f=>'<a href="/files/'+encodeURIComponent(f)+'">'+f+'</a>').join('\\n')+'\\n\\n文件也在 downloads 文件夹里。'}
  else{out.innerHTML=(d.thumbnail?'<img src="'+d.thumbnail+'">\\n':'')+'标题：'+d.title+'\\n频道：'+d.channel+'\\n时长：'+d.duration+' 秒\\n\\n解析成功，选好类型点「开始提取」。'}
 }catch(e){out.textContent='出错：'+e}
 document.querySelectorAll('button').forEach(b=>b.disabled=false);
}
function info(){post('/api/info')} function go(){post('/api/download')}
</script></body></html>"""

def check_url(url):
    u = urllib.parse.urlparse(url.strip())
    if u.scheme not in ("http", "https") or (u.hostname or "").lower() not in ALLOWED_HOSTS:
        raise ValueError("只支持 youtube.com / youtu.be 的链接")
    return url.strip()

def base_opts():
    return {"quiet": True, "no_warnings": True, "noplaylist": True,
            "outtmpl": str(DOWNLOADS / "%(title).80s [%(id)s].%(ext)s"),
            "restrictfilenames": False}

def do_info(url):
    with yt_dlp.YoutubeDL({**base_opts(), "skip_download": True}) as ydl:
        d = ydl.extract_info(url, download=False)
    return {"title": d.get("title"), "channel": d.get("channel") or d.get("uploader"),
            "duration": d.get("duration"), "thumbnail": d.get("thumbnail")}

def do_download(url, mode):
    opts = base_opts()
    before = set(DOWNLOADS.iterdir())
    if mode == "video_best":
        opts.update(format="bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
                    merge_output_format="mp4")
    elif mode == "video_720":
        opts.update(format="bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720]/best",
                    merge_output_format="mp4")
    elif mode == "video_480":
        opts.update(format="bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/best[height<=480]/best",
                    merge_output_format="mp4")
    elif mode == "audio_m4a":
        opts.update(format="bestaudio[ext=m4a]/bestaudio")
    elif mode == "audio_mp3":
        opts.update(format="bestaudio/best",
                    postprocessors=[{"key": "FFmpegExtractAudio",
                                     "preferredcodec": "mp3", "preferredquality": "192"}])
    elif mode == "subtitle":
        opts.update(skip_download=True, writesubtitles=True, writeautomaticsub=True,
                    subtitleslangs=["zh-Hans", "zh-Hant", "zh", "en", "en-US"],
                    subtitlesformat="srt/best",
                    postprocessors=[{"key": "FFmpegSubtitlesConvertor", "format": "srt"}])
    else:
        raise ValueError("未知模式")
    with yt_dlp.YoutubeDL(opts) as ydl:
        ydl.download([url])
    new = sorted(p.name for p in DOWNLOADS.iterdir() if p not in before and p.is_file())
    if not new:  # 文件已存在时 yt-dlp 会跳过，返回同名文件
        new = sorted(p.name for p in DOWNLOADS.iterdir() if p.is_file())[-3:]
    if not new:
        raise RuntimeError("没有生成文件，这个视频可能没有对应字幕/格式")
    return new

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send_json(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path == "/":
            b = PAGE.encode(); self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
        elif self.path.startswith("/files/"):
            name = Path(urllib.parse.unquote(self.path[7:])).name
            f = DOWNLOADS / name
            if not f.is_file(): self.send_error(404); return
            b = f.read_bytes(); self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{urllib.parse.quote(name)}")
            self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
        else:
            self.send_error(404)
    def do_POST(self):
        try:
            n = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(n) or b"{}")
            url = check_url(data.get("url", ""))
            if self.path == "/api/info":
                self.send_json({"ok": True, **do_info(url)})
            elif self.path == "/api/download":
                self.send_json({"ok": True, "files": do_download(url, data.get("mode", "video_best"))})
            else:
                self.send_json({"ok": False, "error": "未知接口"}, 404)
        except Exception as e:
            msg = str(e)
            if "not a bot" in msg or "429" in msg:
                msg = "YouTube 暂时限流了（机器人检查/请求太频繁）。等几分钟再试，或换个网络；本地电脑上一般比服务器 IP 稳定。原始错误：" + msg[:200]
            elif "Sign in" in msg or "members-only" in msg or "Private" in msg:
                msg += "（需要登录/会员/私密视频，本工具不绕过）"
            self.send_json({"ok": False, "error": msg[:500]})

if __name__ == "__main__":
    print(f"YouTube提取工具已启动： http://127.0.0.1:{PORT}")
    print(f"文件保存到： {DOWNLOADS}")
    print("按 Ctrl+C 停止")
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
