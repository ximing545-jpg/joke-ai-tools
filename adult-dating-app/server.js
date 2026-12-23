// 成人约会软件 - 零依赖 Node.js 后端（仅标准库）
// 存储: JSON 文件 (data/db.json)，适合小规模部署/二次开发。规模上来后换 SQLite/Postgres。
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- 存储 ----------
function loadDb() {
  try { return JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); }
  catch { return { users: [], sessions: [], swipes: [], matches: [], messages: [], blocks: [], reports: [], appeals: [], auditLog: [], notifications: [], tripShares: [] }; }
}
let db = loadDb();
for (const k of ['users','sessions','swipes','matches','messages','blocks','reports','appeals','auditLog','notifications','tripShares']) if (!Array.isArray(db[k])) db[k] = [];
let saveTimer = null;
function saveDb() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const tmp = DB_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_PATH);
  }, 50);
}

// ---------- 工具 ----------
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return { salt, hash };
}
function verifyPassword(pw, salt, hash) {
  const h = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
}
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');
const defaultPrivacy = () => ({ visibility: 'public', distanceGranularity: 'fuzzy', hideOnline: false, hideRead: false });
const defaultPreferences = () => ({ ageMin: 18, ageMax: 99, maxDistanceKm: null, gender: '' });
function ensureUserShape(u) {
  u.privacy = { ...defaultPrivacy(), ...(u.privacy || {}) };
  u.preferences = { ...defaultPreferences(), ...(u.preferences || {}) };
  u.emergencyContact = u.emergencyContact || null;
  u.location = u.location || null;
  return u;
}
function distanceKm(a, b) {
  if (!a || !b || ![a.lat,a.lng,b.lat,b.lng].every(Number.isFinite)) return null;
  const R=6371, dLat=(b.lat-a.lat)*Math.PI/180, dLng=(b.lng-a.lng)*Math.PI/180;
  const h=Math.sin(dLat/2)**2+Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(h));
}
function shownDistance(viewer, u) {
  const d = distanceKm(viewer && viewer.location, u.location);
  if (d === null) return null;
  const g = ensureUserShape(u).privacy.distanceGranularity;
  if (g === 'hidden') return null;
  if (g === 'exact') return Math.round(d*10)/10;
  return d < 1 ? '<1' : d < 5 ? '1-5' : d < 10 ? '5-10' : d < 25 ? '10-25' : d < 50 ? '25-50' : '50+';
}
function publicUser(u, viewer) {
  ensureUserShape(u);
  const out = { id: u.id, nickname: u.nickname, gender: u.gender, city: u.city, bio: u.bio, age: ageOf(u.birthdate), createdAt: u.createdAt, distanceKm: shownDistance(viewer, u) };
  if (!u.privacy.hideOnline) out.online = !!(u.lastSeenAt && Date.now() - Date.parse(u.lastSeenAt) < 5*60e3);
  return out;
}
function audit(action, detail) { db.auditLog.push({ id: uid(), action, detail, at: now() }); }
function notify(userId, type, text, refId) { db.notifications.push({ id: uid(), userId, type, text, refId: refId || null, read: false, at: now() }); }
function ageOf(birthdate) {
  const b = new Date(birthdate), n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--;
  return a;
}
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}
function authUser(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!t) return null;
  const s = db.sessions.find(s => s.tokenHash === tokenHash(t) && s.expiresAt > Date.now());
  if (!s) return null;
  const u = db.users.find(u => u.id === s.userId);
  if (!u || u.banned) return null;
  ensureUserShape(u); u.lastSeenAt = now();
  return u;
}
const isBlockedEither = (a, b) => db.blocks.some(x => (x.from === a && x.to === b) || (x.from === b && x.to === a));

function validLocation(loc) {
  if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return null;
  if (Math.abs(loc.lat) > 90 || Math.abs(loc.lng) > 180) return null;
  return { lat: loc.lat, lng: loc.lng };
}
// ---------- 路由 ----------
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, parts: pattern.split('/').filter(Boolean), handler });

route('GET', '/api/health', (req, res) => send(res, 200, { ok: true, users: db.users.length }));

route('POST', '/api/register', async (req, res) => {
  const { username, password, birthdate, ageConfirmed, nickname, gender, city, bio, location } = await readBody(req);
  if (!username || !password || password.length < 8) return send(res, 400, { error: '用户名必填，密码至少8位' });
  if (!ageConfirmed) return send(res, 400, { error: '必须确认已满18岁' });
  if (!birthdate || isNaN(Date.parse(birthdate)) || ageOf(birthdate) < 18) return send(res, 403, { error: '未满18岁不能注册' });
  if (db.users.some(u => u.username === username)) return send(res, 409, { error: '用户名已被占用' });
  const { salt, hash } = hashPassword(password);
  const user = { id: uid(), username, salt, passwordHash: hash, birthdate, nickname: nickname || username, gender: gender || '', city: city || '', bio: bio || '', banned: false, createdAt: now(), privacy: defaultPrivacy(), preferences: defaultPreferences(), emergencyContact: null, location: validLocation(location), lastSeenAt: null };
  db.users.push(user); saveDb();
  send(res, 201, { user: publicUser(user) });
});

route('POST', '/api/login', async (req, res) => {
  const { username, password } = await readBody(req);
  const u = db.users.find(u => u.username === username);
  if (!u || !verifyPassword(password || '', u.salt, u.passwordHash)) return send(res, 401, { error: '用户名或密码错误' });
  if (u.banned) return send(res, 403, { error: '账号已被封禁' });
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions.push({ tokenHash: tokenHash(token), userId: u.id, expiresAt: Date.now() + 30 * 864e5 });
  saveDb();
  send(res, 200, { token, user: publicUser(u) });
});

route('GET', '/api/me', (req, res, me) => send(res, 200, { user: { ...publicUser(me, me), username: me.username, privacy: me.privacy, preferences: me.preferences, emergencyContact: me.emergencyContact, location: me.location } }));
route('PUT', '/api/me', async (req, res, me) => {
  const { nickname, gender, city, bio, location } = await readBody(req);
  Object.assign(me, { nickname: nickname ?? me.nickname, gender: gender ?? me.gender, city: city ?? me.city, bio: bio ?? me.bio });
  if (location !== undefined) me.location = validLocation(location);
  saveDb(); send(res, 200, { user: publicUser(me, me) });
});
route('PUT', '/api/me/privacy', async (req, res, me) => {
  const b = await readBody(req);
  if (b.visibility !== undefined && !['public','matchesOnly','hidden'].includes(b.visibility)) return send(res, 400, { error: 'visibility 必须是 public/matchesOnly/hidden' });
  if (b.distanceGranularity !== undefined && !['exact','fuzzy','hidden'].includes(b.distanceGranularity)) return send(res, 400, { error: 'distanceGranularity 必须是 exact/fuzzy/hidden' });
  for (const k of ['visibility','distanceGranularity']) if (b[k] !== undefined) me.privacy[k] = b[k];
  for (const k of ['hideOnline','hideRead']) if (b[k] !== undefined) me.privacy[k] = !!b[k];
  saveDb(); send(res, 200, { privacy: me.privacy });
});
route('PUT', '/api/me/preferences', async (req, res, me) => {
  const b = await readBody(req);
  const ageMin = b.ageMin === undefined ? me.preferences.ageMin : Number(b.ageMin);
  const ageMax = b.ageMax === undefined ? me.preferences.ageMax : Number(b.ageMax);
  if (!(ageMin >= 18 && ageMax >= ageMin && ageMax <= 120)) return send(res, 400, { error: '年龄范围不合法（最小18）' });
  me.preferences = { ageMin, ageMax,
    maxDistanceKm: b.maxDistanceKm === undefined ? me.preferences.maxDistanceKm : (b.maxDistanceKm === null ? null : Number(b.maxDistanceKm)),
    gender: b.gender === undefined ? me.preferences.gender : String(b.gender || '') };
  if (me.preferences.maxDistanceKm !== null && !(me.preferences.maxDistanceKm > 0)) return send(res, 400, { error: 'maxDistanceKm 必须为正数或 null' });
  saveDb(); send(res, 200, { preferences: me.preferences });
});
route('GET', '/api/me/export', (req, res, me) => {
  const data = { exportedAt: now(),
    profile: { id: me.id, username: me.username, nickname: me.nickname, gender: me.gender, city: me.city, bio: me.bio, birthdate: me.birthdate, createdAt: me.createdAt, privacy: me.privacy, preferences: me.preferences, emergencyContact: me.emergencyContact, location: me.location },
    swipes: db.swipes.filter(x => x.from === me.id),
    matches: db.matches.filter(m => m.users.includes(me.id)),
    messages: db.messages.filter(m => m.from === me.id),
    blocks: db.blocks.filter(x => x.from === me.id),
    reportsFiled: db.reports.filter(r => r.from === me.id),
    notifications: db.notifications.filter(n => n.userId === me.id) };
  send(res, 200, data);
});
route('DELETE', '/api/me', async (req, res, me) => {
  const { password } = await readBody(req);
  if (!verifyPassword(password || '', me.salt, me.passwordHash)) return send(res, 403, { error: '密码错误，不能注销' });
  const id = me.id;
  const myMatchIds = new Set(db.matches.filter(m => m.users.includes(id)).map(m => m.id));
  db.users = db.users.filter(u => u.id !== id);
  db.sessions = db.sessions.filter(x => x.userId !== id);
  db.swipes = db.swipes.filter(x => x.from !== id && x.to !== id);
  db.matches = db.matches.filter(m => !m.users.includes(id));
  db.messages = db.messages.filter(m => !myMatchIds.has(m.matchId));
  db.blocks = db.blocks.filter(x => x.from !== id && x.to !== id);
  db.reports = db.reports.filter(r => r.from !== id);
  for (const r of db.reports) if (r.targetId === id) { r.targetId = 'deleted'; r.evidence = []; }
  db.notifications = db.notifications.filter(n => n.userId !== id);
  db.tripShares = db.tripShares.filter(t => t.userId !== id);
  db.appeals = db.appeals.filter(a => a.userId !== id);
  audit('account_deleted', { userId: id });
  saveDb(); send(res, 200, { ok: true, deleted: true });
});

route('GET', '/api/cards', (req, res, me) => {
  const swiped = new Set(db.swipes.filter(s => s.from === me.id).map(s => s.to));
  const pref = ensureUserShape(me).preferences;
  const cards = db.users.filter(u => {
    if (u.id === me.id || u.banned || swiped.has(u.id) || isBlockedEither(me.id, u.id)) return false;
    if (ensureUserShape(u).privacy.visibility !== 'public') return false;
    const age = ageOf(u.birthdate);
    if (age < pref.ageMin || age > pref.ageMax) return false;
    if (pref.gender && u.gender !== pref.gender) return false;
    if (pref.maxDistanceKm !== null) { const d = distanceKm(me.location, u.location); if (d === null || d > pref.maxDistanceKm) return false; }
    return true;
  }).map(u => publicUser(u, me));
  send(res, 200, { cards });
});

route('POST', '/api/swipe', async (req, res, me) => {
  const { targetId, action } = await readBody(req);
  if (!['like', 'pass'].includes(action)) return send(res, 400, { error: 'action 必须是 like/pass' });
  const target = db.users.find(u => u.id === targetId && !u.banned);
  if (!target || target.id === me.id) return send(res, 404, { error: '用户不存在' });
  if (isBlockedEither(me.id, targetId)) return send(res, 403, { error: '已被拉黑关系' });
  db.swipes = db.swipes.filter(s => !(s.from === me.id && s.to === targetId));
  db.swipes.push({ from: me.id, to: targetId, action, at: now() });
  let match = null;
  if (action === 'like' && db.swipes.some(s => s.from === targetId && s.to === me.id && s.action === 'like')) {
    match = db.matches.find(m => m.users.includes(me.id) && m.users.includes(targetId));
    if (!match) { match = { id: uid(), users: [me.id, targetId], createdAt: now() }; db.matches.push(match); }
  }
  saveDb();
  send(res, 200, { matched: !!match, matchId: match ? match.id : null });
});

route('GET', '/api/matches', (req, res, me) => {
  const list = db.matches.filter(m => m.users.includes(me.id)).map(m => {
    const other = db.users.find(u => u.id === m.users.find(id => id !== me.id));
    const last = [...db.messages].reverse().find(x => x.matchId === m.id);
    return { matchId: m.id, user: other ? publicUser(other, me) : null, lastMessage: last ? last.text : null, createdAt: m.createdAt };
  }).filter(x => x.user && !isBlockedEither(me.id, x.user.id));
  send(res, 200, { matches: list });
});

function myMatch(me, matchId) {
  return db.matches.find(m => m.id === matchId && m.users.includes(me.id));
}
route('GET', '/api/messages', (req, res, me, params, query) => {
  const m = myMatch(me, query.get('matchId'));
  if (!m) return send(res, 404, { error: '匹配不存在' });
  const msgs = db.messages.filter(x => x.matchId === m.id);
  if (!ensureUserShape(me).privacy.hideRead) {
    let changed = false;
    for (const x of msgs) if (x.from !== me.id && !(x.readBy || []).includes(me.id)) { x.readBy = [...(x.readBy || []), me.id]; changed = true; }
    if (changed) saveDb();
  }
  const other = db.users.find(u => u.id === m.users.find(id => id !== me.id));
  const hideOtherRead = other && ensureUserShape(other).privacy.hideRead;
  send(res, 200, { messages: msgs.map(x => hideOtherRead && x.from === me.id ? { ...x, readBy: [] } : x),
    antiScamTip: '防骗提醒：不要转账、不要点陌生链接、不要去对方指定的私密场所；见面选公共场所并告知朋友。' });
});
route('POST', '/api/messages', async (req, res, me) => {
  const { matchId, text } = await readBody(req);
  const m = myMatch(me, matchId);
  if (!m) return send(res, 404, { error: '匹配不存在' });
  const otherId = m.users.find(id => id !== me.id);
  if (isBlockedEither(me.id, otherId)) return send(res, 403, { error: '已被拉黑，不能发消息' });
  if (!text || !String(text).trim()) return send(res, 400, { error: '消息不能为空' });
  const msg = { id: uid(), matchId, from: me.id, text: String(text).slice(0, 2000), at: now(), readBy: [] };
  db.messages.push(msg); saveDb();
  send(res, 201, { message: msg });
});

const SAFETY = {
  title: '见面安全提醒',
  tips: ['第一次见面选公共场所，白天或人多的时段','提前把时间、地点、对方昵称告诉朋友或紧急联系人','自己安排交通，不坐对方的车去偏僻地方','不转账、不垫付、不点陌生链接、不扫陌生二维码','酒水不离视线，感觉不对立刻离开并求助','任何亲密行为都必须双方明确自愿，任何一方说停就停'],
  consent: '自愿与边界：匹配和聊天不等于同意见面或亲密行为；尊重对方拒绝，不纠缠、不威胁、不曝光隐私。',
  antiScam: '防骗：索要钱财、投资带单、刷单返利、冒充客服退款，基本都是诈骗，先拉黑举报。'
};
route('GET', '/api/safety', (req, res) => send(res, 200, SAFETY));
route('PUT', '/api/me/emergency-contact', async (req, res, me) => {
  const { name, phone, relation } = await readBody(req);
  if (!name || !phone) return send(res, 400, { error: '紧急联系人姓名和电话必填' });
  me.emergencyContact = { name: String(name).slice(0,50), phone: String(phone).slice(0,30), relation: String(relation || '').slice(0,30) };
  saveDb(); send(res, 200, { emergencyContact: me.emergencyContact });
});
route('POST', '/api/safety/share-trip', async (req, res, me) => {
  const { place, time, matchId, note } = await readBody(req);
  if (!place || !time) return send(res, 400, { error: '行程地点和时间必填' });
  let withNickname = '';
  if (matchId) { const m = myMatch(me, matchId); if (!m) return send(res, 404, { error: '匹配不存在' });
    const other = db.users.find(u => u.id === m.users.find(id => id !== me.id)); withNickname = other ? other.nickname : ''; }
  const share = { id: uid(), token: crypto.randomBytes(16).toString('hex'), userId: me.id,
    nickname: me.nickname, place: String(place).slice(0,200), time: String(time).slice(0,100),
    withNickname, note: String(note || '').slice(0,200), createdAt: now(), expiresAt: Date.now() + 7*864e5 };
  db.tripShares.push(share); saveDb();
  const contact = me.emergencyContact ? `紧急联系人：${me.emergencyContact.name} ${me.emergencyContact.phone}` : '（未设置紧急联系人）';
  const text = `【行程分享】${me.nickname} 将于 ${share.time} 在 ${share.place} 见面${withNickname ? '，对方昵称：' + withNickname : ''}。${share.note} ${contact}。如超时未联系请确认安全。`;
  send(res, 201, { shareId: share.id, sharePath: '/api/safety/share/' + share.token, text });
});
route('GET', '/api/safety/share/:token', (req, res, me, params) => {
  const t = db.tripShares.find(x => x.token === params.token && x.expiresAt > Date.now());
  if (!t) return send(res, 404, { error: '分享不存在或已过期' });
  send(res, 200, { nickname: t.nickname, place: t.place, time: t.time, withNickname: t.withNickname, note: t.note, createdAt: t.createdAt });
});
route('GET', '/api/notifications', (req, res, me) => {
  send(res, 200, { notifications: db.notifications.filter(n => n.userId === me.id).slice().reverse() });
});
route('GET', '/api/my/reports', (req, res, me) => {
  send(res, 200, { reports: db.reports.filter(r => r.from === me.id).map(r => ({ id: r.id, targetId: r.targetId, category: r.category, status: r.status, resolutionNote: r.resolutionNote || null, at: r.at, resolvedAt: r.resolvedAt || null })) });
});
route('POST', '/api/block', async (req, res, me) => {
  const { targetId } = await readBody(req);
  if (!db.users.some(u => u.id === targetId)) return send(res, 404, { error: '用户不存在' });
  if (!db.blocks.some(b => b.from === me.id && b.to === targetId)) db.blocks.push({ from: me.id, to: targetId, at: now() });
  saveDb(); send(res, 200, { ok: true });
});
const REPORT_CATEGORIES = ['骚扰','诈骗','未成年嫌疑','冒充','其他'];
route('POST', '/api/report', async (req, res, me) => {
  const { targetId, reason, category, messageIds } = await readBody(req);
  if (!db.users.some(u => u.id === targetId)) return send(res, 404, { error: '用户不存在' });
  const cat = category || '其他';
  if (!REPORT_CATEGORIES.includes(cat)) return send(res, 400, { error: '举报分类必须是：' + REPORT_CATEGORIES.join('/') });
  const dayAgo = Date.now() - 864e5;
  const recentSame = db.reports.filter(r => r.from === me.id && r.targetId === targetId && Date.parse(r.at) > dayAgo).length;
  const recentAll = db.reports.filter(r => r.from === me.id && Date.parse(r.at) > dayAgo).length;
  if (recentSame >= 3 || recentAll >= 10) return send(res, 429, { error: '举报太频繁，请稍后再试' });
  // 证据留存：保存与被举报人最近消息的快照（或指定 messageIds 中属于双方对话的）
  const matchIds = new Set(db.matches.filter(m => m.users.includes(me.id) && m.users.includes(targetId)).map(m => m.id));
  let evidence = db.messages.filter(x => matchIds.has(x.matchId));
  if (Array.isArray(messageIds) && messageIds.length) evidence = evidence.filter(x => messageIds.includes(x.id));
  evidence = evidence.slice(-20).map(x => ({ messageId: x.id, from: x.from, text: x.text, at: x.at }));
  const report = { id: uid(), from: me.id, targetId, category: cat, reason: String(reason || '').slice(0, 500), evidence, status: 'open', at: now(), resolvedAt: null, resolutionNote: null };
  db.reports.push(report); saveDb();
  send(res, 201, { report });
});
// 申诉：被封用户凭账号密码提交（公开接口，限流每天1次）
route('POST', '/api/appeal', async (req, res) => {
  const { username, password, text } = await readBody(req);
  const u = db.users.find(x => x.username === username);
  if (!u || !verifyPassword(password || '', u.salt, u.passwordHash)) return send(res, 401, { error: '用户名或密码错误' });
  if (!u.banned) return send(res, 400, { error: '账号未被封禁，无需申诉' });
  if (!text || !String(text).trim()) return send(res, 400, { error: '申诉内容不能为空' });
  const dayAgo = Date.now() - 864e5;
  if (db.appeals.some(a => a.userId === u.id && a.status === 'open' && Date.parse(a.at) > dayAgo))
    return send(res, 429, { error: '已有待处理申诉，请等待处理' });
  const appeal = { id: uid(), userId: u.id, text: String(text).slice(0, 1000), status: 'open', at: now(), resolvedAt: null, resolutionNote: null };
  db.appeals.push(appeal); saveDb();
  send(res, 201, { appeal: { id: appeal.id, status: appeal.status, at: appeal.at } });
});

// 管理员：请求头 x-admin-token 必须等于环境变量 ADMIN_TOKEN
function isAdmin(req) { return ADMIN_TOKEN && req.headers['x-admin-token'] === ADMIN_TOKEN; }
route('GET', '/api/admin/reports', (req, res) => {
  if (!isAdmin(req)) return send(res, 403, { error: '需要管理员token' });
  send(res, 200, { reports: db.reports });
});
route('POST', '/api/admin/reports/:id/resolve', async (req, res, me, params) => {
  if (!isAdmin(req)) return send(res, 403, { error: '需要管理员token' });
  const r = db.reports.find(r => r.id === params.id);
  if (!r) return send(res, 404, { error: '举报不存在' });
  const { note, dismiss } = await readBody(req).catch(() => ({}));
  r.status = dismiss ? 'dismissed' : 'resolved';
  r.resolvedAt = now(); r.resolutionNote = String(note || (dismiss ? '经核查不成立' : '已处理')).slice(0, 500);
  audit('report_resolved', { reportId: r.id, status: r.status, targetId: r.targetId });
  notify(r.from, 'report_result', `你的举报（${r.category || '其他'}）已处理：${r.resolutionNote}`, r.id);
  saveDb(); send(res, 200, { report: r });
});
route('GET', '/api/admin/appeals', (req, res) => {
  if (!isAdmin(req)) return send(res, 403, { error: '需要管理员token' });
  send(res, 200, { appeals: db.appeals });
});
route('POST', '/api/admin/appeals/:id/resolve', async (req, res, me, params) => {
  if (!isAdmin(req)) return send(res, 403, { error: '需要管理员token' });
  const a = db.appeals.find(x => x.id === params.id);
  if (!a) return send(res, 404, { error: '申诉不存在' });
  const { approve, note } = await readBody(req).catch(() => ({}));
  a.status = approve ? 'approved' : 'rejected'; a.resolvedAt = now();
  a.resolutionNote = String(note || '').slice(0, 500);
  if (approve) { const u = db.users.find(u => u.id === a.userId); if (u) u.banned = false; }
  audit('appeal_resolved', { appealId: a.id, status: a.status, userId: a.userId });
  saveDb(); send(res, 200, { appeal: a });
});
route('GET', '/api/admin/audit', (req, res) => {
  if (!isAdmin(req)) return send(res, 403, { error: '需要管理员token' });
  send(res, 200, { auditLog: db.auditLog.slice().reverse() });
});
route('POST', '/api/admin/ban', async (req, res) => {
  if (!isAdmin(req)) return send(res, 403, { error: '需要管理员token' });
  const { userId } = await readBody(req);
  const u = db.users.find(u => u.id === userId);
  if (!u) return send(res, 404, { error: '用户不存在' });
  u.banned = true; db.sessions = db.sessions.filter(s => s.userId !== userId); audit('user_banned', { userId }); saveDb();
  send(res, 200, { ok: true });
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    for (const r of routes) {
      if (r.method !== req.method || r.parts.length !== parts.length) continue;
      const params = {}; let ok = true;
      r.parts.forEach((p, i) => { if (p.startsWith(':')) params[p.slice(1)] = parts[i]; else if (p !== parts[i]) ok = false; });
      if (!ok) continue;
      const isPublic = ['/api/health', '/api/register', '/api/login', '/api/safety', '/api/appeal'].includes(url.pathname) || url.pathname.startsWith('/api/admin/') || url.pathname.startsWith('/api/safety/share/');
      const me = isPublic ? null : authUser(req);
      if (!isPublic && !me) return send(res, 401, { error: '请先登录' });
      return await r.handler(req, res, me, params, url.searchParams);
    }
    // 静态前端
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const fp = path.join(PUBLIC_DIR, file);
    if (fp.startsWith(PUBLIC_DIR) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8' });
      return res.end(fs.readFileSync(fp));
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 500, { error: String(e.message || e) }); }
});

server.listen(PORT, () => console.log(`adult-dating-app listening on http://localhost:${PORT}`));
