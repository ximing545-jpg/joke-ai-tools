
const AI_WORDS = ["8k","masterpiece","perfect","flawless","ultra detailed","ultra-detailed",
  "best quality","studio lighting","airbrushed","beauty filter","doll face","hyperrealistic render"];
const REAL_WORDS = ["real skin","pores","film grain","candid","imperfection","flyaway","unedited","natural skin"];
const CINE_WORDS = ["cinematic","film still","35mm","shallow depth","golden","neon","window light","side light","bokeh","dusk","lamp light"];
const BEAUTY_WORDS = ["beautiful","pretty","big eyes","doe eyes","idol","v-shaped","eyelashes","glossy lips","stunning","breathtaking"];
const SUMMON_WORDS = ["oral","blowjob","penis near face","man in front","third person","extra person",
  "kissing","hugging","holding hands","looking away","closed eyes","smiling teeth"];
const POSITION_WORDS = ["left","right","behind","in front","foreground","background","only two","only one"];
const CONTRADICTIONS = [["daytime","night"],["sunny","rainy"],["indoor","beach"],["smiling","crying"],
  ["eyes closed","looking at camera"],["back view","looking at camera"],["close-up","full body"],
  ["short hair","long hair"],["blonde","black hair"],["standing","sitting"],["dry skin","wet skin"]];
const GAZE_WORDS = ["looking at camera","looking away","eyes closed","side profile","back view"];
const SCENE_WORDS = ["alley","beach","bedroom","cafe","street","hotel","forest","rooftop","bathroom","garden","city","room"];

function has(text, words){ return words.filter(w => text.includes(w)); }
function pct(found, total){ return Math.min(100, Math.round(found / total * 100)); }

function analyze(prompt, negative){
  const p = prompt.toLowerCase(), n = negative.toLowerCase();
  const warnings = [], oks = [];

  const ai = has(p, AI_WORDS);
  if (ai.length) warnings.push(`AI味词 ${ai.length} 个：${ai.join(", ")}。这些词越写越像AI，删掉。`);
  else oks.push("没有AI味词，干净。");

  const real = has(p, REAL_WORDS);
  if (real.length < 2) warnings.push("真人要素太少：加 real skin texture / film grain / flyaway hair，不然皮肤像塑料。");
  else oks.push(`真人要素 ${real.length} 个，皮肤质感有着落。`);

  const cine = has(p, CINE_WORDS);
  if (cine.length < 2) warnings.push("电影感不够：加 cinematic film still + 一个具体光源（window light / neon / golden side light）。");
  else oks.push(`电影要素 ${cine.length} 个，光影氛围有了。`);

  const beauty = has(p, BEAUTY_WORDS);
  if (beauty.length < 3) warnings.push("⚠️ 丑脸预警：漂亮词太少，模型容易出普通脸。加 breathtakingly beautiful + big sparkling doe eyes + tiny V-shaped face。");
  else oks.push(`漂亮词 ${beauty.length} 个，脸有保障。`);

  const twoPeople = (/\b(man|boy|he|him)\b/.test(p) && /\b(woman|girl|she|her)\b/.test(p)) || p.includes("two people") || p.includes("couple");
  const pos = has(p, POSITION_WORDS);
  if (twoPeople && pos.length < 2)
    warnings.push("⚠️ 方位翻车预警：两个人但没锁位置，模型会把人放错边。写清谁在左、谁在右/后面，再加 only two people。");
  else if (twoPeople) oks.push("两个人方位锁了，不容易站错边。");

  const summon = has(n, SUMMON_WORDS);
  if (summon.length)
    warnings.push(`⚠️ 召唤风险：负面词里点名了「${summon.join(", ")}」，有些模型一提反而画出来。删掉点名，改在正向写你要的状态（如 mouth closed, only two people）。`);
  else if (n.trim()) oks.push("负面词没有点名召唤风险。");

  const contra = CONTRADICTIONS.filter(([a,b]) => p.includes(a) && p.includes(b));
  if (contra.length) warnings.push(`⚠️ 自相矛盾：${contra.map(([a,b])=>a+" + "+b).join("；")}，模型只能乱猜，删掉一边。`);

  if (!has(p, GAZE_WORDS).length) warnings.push("没写眼神/朝向：加 looking at camera 或 side profile，不然脸容易飘。");
  if (!has(p, SCENE_WORDS).length) warnings.push("没写具体场景：给一个地点（alley / cafe / rooftop），画面才有电影感。");

  const words = prompt.trim().split(/\s+/).filter(Boolean).length;
  if (words > 110) warnings.push(`提示词 ${words} 个词，太长了。越长越像AI，砍到80词以内。`);
  else oks.push(`长度 ${words} 词，合适。`);

  const scores = {
    "真人感": pct(real.length, 3),
    "电影感": pct(cine.length, 3),
    "漂亮脸": pct(beauty.length, 4),
    "干净度": Math.max(0, 100 - ai.length * 25 - summon.length * 25),
    "方位锁": twoPeople ? pct(pos.length, 3) : 100
  };
  const total = Math.round(Object.values(scores).reduce((a,b)=>a+b,0) / Object.keys(scores).length);
  return { scores, total, warnings, oks, ai, summon, twoPeople };
}

function fix(prompt, negative, r){
  let p = prompt.trim();
  r.ai.forEach(w => { p = p.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"), "gi"), ""); });
  p = p.replace(/\s*,\s*,/g, ",").replace(/\s+/g, " ").trim().replace(/^,\s*/, "").replace(/,$/, "");
  const add = [];
  const low = p.toLowerCase();
  if (!low.includes("cinematic")) add.push("cinematic 35mm film still, film grain");
  if (!BEAUTY_WORDS.some(w => low.includes(w))) add.push("breathtakingly beautiful, big sparkling doe eyes, tiny V-shaped face");
  if (!REAL_WORDS.some(w => low.includes(w))) add.push("real skin texture, flyaway hair strands, unedited");
  if (r.twoPeople && !low.includes("only two")) add.push("only two people, clear left and right positions");
  if (add.length) p = add.join(", ") + ", " + p;
  let n = negative.trim();
  r.summon.forEach(w => { n = n.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"), "gi"), ""); });
  n = n.split(",").map(s => s.trim()).filter(Boolean).join(", ");
  return p + (n ? "\n\nNegative: " + n : "");
}


module.exports = { analyze, fix };
