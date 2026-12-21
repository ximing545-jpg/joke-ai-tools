const { analyze, fix } = require("./logic.js");

Page({
  data: { prompt: "", negative: "", result: null, bars: [], verdict: "", fixed: "" },
  onPrompt(e) { this.setData({ prompt: e.detail.value }); },
  onNegative(e) { this.setData({ negative: e.detail.value }); },
  check() {
    const { prompt, negative } = this.data;
    if (!prompt.trim()) { wx.showToast({ title: "先粘贴提示词", icon: "none" }); return; }
    const r = analyze(prompt, negative);
    this.setData({
      result: r,
      bars: Object.entries(r.scores).map(([name, value]) => ({ name, value })),
      verdict: r.total >= 80 ? "可以出图，翻车概率低 ✅" :
        r.total >= 55 ? "能出，但有翻车点，先看下面 ⚠️" : "先别出，改完下面再出 🚨",
      fixed: fix(prompt, negative, r)
    });
  },
  demo() {
    this.setData({
      prompt: "masterpiece, 8k, perfect flawless woman and man dancing in a studio, studio lighting, ultra detailed",
      negative: "oral, man in front, kissing, cartoon, deformed hands"
    }, () => this.check());
  },
  demoGood() {
    this.setData({
      prompt: "cinematic 35mm film still, film grain, breathtakingly beautiful Korean idol woman, tiny V-shaped face, huge sparkling doe eyes, long curled eyelashes, glossy cherry lips, emerald velvet dress, rainy neon alley at night, transparent umbrella, wet skin with rain droplets, real skin texture, looking at camera",
      negative: "AI look, cartoon, plastic skin, deformed hands, watermark, text"
    }, () => this.check());
  },
  copyFixed() {
    wx.setClipboardData({ data: this.data.fixed });
  },
  onShareAppMessage() {
    return { title: "提示词翻车预警：出图前先体检，免费", path: "/pages/index/index" };
  }
});
