#!/usr/bin/env python3
"""Joke Image Studio - a free, local, open-source image generation UI.

It talks to a local ComfyUI instance. No cloud account, no API key,
no prompt is sent anywhere except your own ComfyUI server.
"""
import json, os, random, time, urllib.parse, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

COMFY = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188").rstrip("/")
PORT = int(os.environ.get("PORT", "7865"))

# Adult-art mode is for fictional adults only. These terms are always blocked.
BLOCKED = ["child", "children", "minor", "underage", "teen", "schoolgirl",
           "schoolboy", "loli", "shota", "儿童", "未成年", "幼女", "萝莉",
           "non-consensual", "rape", "forced", "强奸", "偷拍"]

PRESETS = {
    "photo": "photorealistic portrait, natural skin texture, soft natural light, detailed, 85mm lens",
    "fashion": "photorealistic fashion photography, adult fictional model, elegant styling, natural skin texture, cinematic light",
    "swimwear": "photorealistic swimwear fashion photography, adult fictional woman, beach light, natural skin texture, tasteful magazine style",
    "art_nude": "fine-art nude photography, adult fictional woman, tasteful artistic pose, museum lighting, natural skin texture, photorealistic, elegant composition",
}

HTML = r"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Joke Image Studio · 免费开源本地作图</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,"PingFang SC",sans-serif;background:#101014;color:#f2f2f5}
.wrap{max-width:980px;margin:auto;padding:24px}h1{font-size:28px;margin:8px 0}
.sub{color:#aaa;margin-bottom:20px}.card{background:#1a1a21;border:1px solid #2b2b35;border-radius:16px;padding:18px;margin:14px 0}
label{display:block;margin:12px 0 6px;color:#cfcfd8}textarea,input,select{width:100%;box-sizing:border-box;background:#111116;color:#fff;border:1px solid #383844;border-radius:10px;padding:11px;font-size:16px}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
button{background:#7c5cff;color:white;border:0;border-radius:12px;padding:14px 22px;font-size:17px;cursor:pointer;width:100%}
button:disabled{opacity:.5}img{max-width:100%;border-radius:14px;margin-top:14px}
.note{color:#999;font-size:14px;line-height:1.6}.err{color:#ff7b7b;white-space:pre-wrap}
</style></head><body><div class="wrap">
<h1>Joke Image Studio</h1><div class="sub">免费 · 开源 · 本地运行 · 不用账号 · 不用 API Key</div>
<div class="card">
<label>模式</label><select id="mode">
<option value="photo">真人写真</option><option value="fashion">时尚写真</option>
<option value="swimwear">泳装时尚</option><option value="art_nude">成人艺术裸体（虚构成年人）</option></select>
<label>提示词（中文或英文都可以，英文效果通常更稳）</label>
<textarea id="prompt" rows="4">a beautiful adult fictional East Asian woman, long black hair, standing in soft window light, looking at camera</textarea>
<label>负面提示词</label><textarea id="negative" rows="2">blurry, deformed, extra fingers, bad anatomy, plastic skin, cartoon, watermark, text</textarea>
<div class="row">
<div><label>模型</label><select id="model"></select></div>
<div><label>尺寸</label><select id="size"><option>512x768</option><option>768x512</option><option>512x512</option><option>640x960</option><option>768x1152</option></select></div>
<div><label>步数</label><input id="steps" type="number" value="25" min="5" max="60"></div>
<div><label>CFG</label><input id="cfg" type="number" value="7" step="0.5" min="1" max="15"></div>
<div><label>种子（-1 随机）</label><input id="seed" type="number" value="-1"></div>
</div>
<label><input id="adult" type="checkbox" style="width:auto"> 我确认：成人模式只生成虚构成年人，不生成真人、名人或未成年人</label>
<button id="go">开始作图</button><div id="status" class="note"></div><div id="out"></div>
</div>
<div class="card note">原理：这个软件调用你电脑上的 ComfyUI 和本地模型。能不能出裸体、效果好不好，取决于你装的模型本身；软件不联网、不审查普通提示词。成人模式只允许虚构成年人。</div>
</div><script>
async function loadModels(){const r=await fetch('/api/models');const d=await r.json();
 const s=document.getElementById('model');s.innerHTML='';
 (d.models||[]).forEach(m=>{const o=document.createElement('option');o.value=o.textContent=m;s.appendChild(o)});
 if(!d.models||!d.models.length)document.getElementById('status').textContent='没连上 ComfyUI，或 ComfyUI 里还没有模型。先启动 ComfyUI 并放入 checkpoint 模型。';}
loadModels();
document.getElementById('go').onclick=async()=>{
 const btn=document.getElementById('go'),st=document.getElementById('status'),out=document.getElementById('out');
 btn.disabled=true;st.textContent='生成中，本地显卡/CPU 速度不同，请等一下…';out.innerHTML='';
 const [w,h]=document.getElementById('size').value.split('x').map(Number);
 const body={mode:mode.value,prompt:prompt.value,negative:negative.value,model:model.value,width:w,height:h,
 steps:+steps.value,cfg:+cfg.value,seed:+seed.value,adult_confirm:adult.checked};
 try{const r=await fetch('/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const d=await r.json();if(!r.ok)throw new Error(d.error||'生成失败');
 st.textContent='完成，种子 '+d.seed;out.innerHTML='<img src="'+d.image+'"><p><a style="color:#b7a6ff" download href="'+d.image+'">下载图片</a></p>';
 }catch(e){st.innerHTML='<span class="err">'+e.message+'</span>'}btn.disabled=false;};
</script></body></html>"""

def comfy_json(path, data=None, timeout=30):
    req = urllib.request.Request(COMFY + path,
        data=json.dumps(data).encode() if data is not None else None,
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())

def list_models():
    info = comfy_json("/object_info/CheckpointLoaderSimple")
    return info["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0]

def generate(body):
    prompt = (body.get("prompt") or "").strip()
    mode = body.get("mode", "photo")
    if not prompt:
        raise ValueError("提示词不能为空")
    low = prompt.lower()
    if any(x in low for x in BLOCKED):
        raise ValueError("已拦截：只允许虚构成年人，不允许未成年、非自愿等内容")
    if mode in ("swimwear", "art_nude") and not body.get("adult_confirm"):
        raise ValueError("请先勾选确认：只生成虚构成年人")
    full = PRESETS.get(mode, PRESETS["photo"]) + ", " + prompt
    seed = int(body.get("seed", -1))
    if seed < 0:
        seed = random.randint(0, 2**31 - 1)
    workflow = {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": body["model"]}},
        "2": {"class_type": "CLIPTextEncode", "inputs": {"text": full, "clip": ["1", 1]}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": body.get("negative", ""), "clip": ["1", 1]}},
        "4": {"class_type": "EmptyLatentImage", "inputs": {"width": int(body["width"]), "height": int(body["height"]), "batch_size": 1}},
        "5": {"class_type": "KSampler", "inputs": {"seed": seed, "steps": int(body["steps"]), "cfg": float(body["cfg"]),
              "sampler_name": "euler_ancestral", "scheduler": "normal", "denoise": 1.0,
              "model": ["1", 0], "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0]}},
        "6": {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
        "7": {"class_type": "SaveImage", "inputs": {"filename_prefix": "joke-image-studio", "images": ["6", 0]}},
    }
    queued = comfy_json("/prompt", {"prompt": workflow})
    pid = queued["prompt_id"]
    for _ in range(600):
        time.sleep(2)
        hist = comfy_json(f"/history/{pid}")
        if pid in hist:
            for node in hist[pid].get("outputs", {}).values():
                for img in node.get("images", []):
                    q = urllib.parse.urlencode({"filename": img["filename"],
                        "subfolder": img.get("subfolder", ""), "type": img.get("type", "output")})
                    return {"image": "/api/image?" + q, "seed": seed}
            raise RuntimeError("ComfyUI 已结束，但没有返回图片，请查看 ComfyUI 日志")
    raise TimeoutError("生成超时，请降低尺寸或步数后重试")

class Handler(BaseHTTPRequestHandler):
    def send_json(self, obj, code=200):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_GET(self):
        if self.path == "/":
            data = HTML.encode(); self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
        elif self.path == "/api/models":
            try: self.send_json({"models": list_models()})
            except Exception as e: self.send_json({"models": [], "error": str(e)})
        elif self.path.startswith("/api/image?"):
            q = self.path.split("?", 1)[1]
            try:
                with urllib.request.urlopen(COMFY + "/view?" + q, timeout=30) as r:
                    data = r.read(); self.send_response(200)
                    self.send_header("Content-Type", r.headers.get("Content-Type", "image/png"))
                    self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
            except Exception as e: self.send_json({"error": str(e)}, 502)
        else: self.send_json({"error": "not found"}, 404)
    def do_POST(self):
        if self.path != "/api/generate": return self.send_json({"error": "not found"}, 404)
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            self.send_json(generate(body))
        except Exception as e:
            self.send_json({"error": str(e)}, 400)
    def log_message(self, *args): pass

if __name__ == "__main__":
    print(f"Joke Image Studio: http://127.0.0.1:{PORT}  (ComfyUI: {COMFY})")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
