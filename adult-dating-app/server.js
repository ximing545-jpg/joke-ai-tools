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
  catch { return { users: [], sessions: [], swipes: [], matches: [], messages: [], blocks: [], reports: [] }; }
}
let db = loadDb();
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
function publicUser(u) {
  return { id: u.id, nickname: u.nickname, gender: u.gender, city: u.city, bio: u.bio, age: ageOf(u.birthdate), createdAt: u.createdAt };
}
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
  return u && !u.banned ? u : null;
}
const isBlockedEither = (a, b) => db.blocks.some(x => (x.from === a && x.to === b) || (x.from === b && x.to === a));

// ---------- 路由 ----------
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, parts: pattern.split('/').filter(Boolean), handler });

route('GET', '/api/health', (req, res) => send(res, 200, { ok: true, users: db.users.length }));

route('POST', '/api/register', async (req, res) => {
  const { username, password, birthdate, ageConfirmed, nickname, gender, city, bio } = await readBody(req);
  if (!username || !password || password.length < 8) return send(res, 400, { error: '用户名必填，密码至少8位' });
  if (!ageConfirmed) return send(res, 400, { error: '必须确认已满18岁' });
  if (!birthdate || isNaN(Date.parse(birthdate)) || ageOf(birthdate) < 18) return send(res, 403, { error: '未满18岁不能注册' });
  if (db.users.some(u => u.username === username)) return send(res, 409, { error: '用户名已被占用' });
  const { salt, hash } = hashPassword(password);
  const user = { id: uid(), username, salt, passwordHash: hash, birthdate, nickname: nickname || username, gender: gender || '', city: city || '', bio: bio || '', banned: false, createdAt: now() };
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

route('GET', '/api/me', (req, res, me) => send(res, 200, { user: publicUser(me) }));
route('PUT', '/api/me', async (req, res, me) => {
  const { nickname, gender, city, bio } = await readBody(req);
  Object.assign(me, { nickname: nickname ?? me.nickname, gender: gender ?? me.gender, city: city ?? me.city, bio: bio ?? me.bio });
  saveDb(); send(res, 200, { user: publicUser(me) });
});

route('GET', '/api/cards', (req, res, me) => {
  const swiped = new Set(db.swipes.filter(s => s.from === me.id).map(s => s.to));
  const cards = db.users.filter(u => u.id !== me.id && !u.banned && !swiped.has(u.id) && !isBlockedEither(me.id, u.id)).map(publicUser);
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
    return { matchId: m.id, user: other ? publicUser(other) : null, lastMessage: last ? last.text : null, createdAt: m.createdAt };
  }).filter(x => x.user && !isBlockedEither(me.id, x.user.id));
  send(res, 200, { matches: list });
});

function myMatch(me, matchId) {
  return db.matches.find(m => m.id === matchId && m.users.includes(me.id));
}
route('GET', '/api/messages', (req, res, me, params, query) => {
  const m = myMatch(me, query.get('matchId'));
  if (!m) return send(res, 404, { error: '匹配不存在' });
  send(res, 200, { messages: db.messages.filter(x => x.matchId === m.id) });
});
route('POST', '/api/messages', async (req, res, me) => {
  const { matchId, text } = await readBody(req);
  const m = myMatch(me, matchId);
  if (!m) return send(res, 404, { error: '匹配不存在' });
  const otherId = m.users.find(id => id !== me.id);
  if (isBlockedEither(me.id, otherId)) return send(res, 403, { error: '已被拉黑，不能发消息' });
  if (!text || !String(text).trim()) return send(res, 400, { error: '消息不能为空' });
  const msg = { id: uid(), matchId, from: me.id, text: String(text).slice(0, 2000), at: now() };
  db.messages.push(msg); saveDb();
  send(res, 201, { message: msg });
});

route('POST', '/api/block', async (req, res, me) => {
  const { targetId } = await readBody(req);
  if (!db.users.some(u => u.id === targetId)) return send(res, 404, { error: '用户不存在' });
  if (!db.blocks.some(b => b.from === me.id && b.to === targetId)) db.blocks.push({ from: me.id, to: targetId, at: now() });
  saveDb(); send(res, 200, { ok: true });
});
route('POST', '/api/report', async (req, res, me) => {
  const { targetId, reason } = await readBody(req);
  if (!db.users.some(u => u.id === targetId)) return send(res, 404, { error: '用户不存在' });
  const report = { id: uid(), from: me.id, targetId, reason: String(reason || '').slice(0, 500), status: 'open', at: now() };
  db.reports.push(report); saveDb();
  send(res, 201, { report });
});

// 管理员：请求头 x-admin-token 必须等于环境变量 ADMIN_TOKEN
function isAdmin(req) { return ADMIN_TOKEN && req.headers['x-admin-token'] === ADMIN_TOKEN; }
route('GET', '/api/admin/reports', (req, res) => {
  if (!isAdmin(req)) return send(res, 403, { error: '需要管理员token' });
  send(res, 200, { reports: db.reports });
});
route('POST', '/api/admin/reports/:id/resolve', (req, res, me, params) => {
  if (!isAdmin(req)) return send(res, 403, { error: '需要管理员token' });
  const r = db.reports.find(r => r.id === params.id);
  if (!r) return send(res, 404, { error: '举报不存在' });
  r.status = 'resolved'; saveDb(); send(res, 200, { report: r });
});
route('POST', '/api/admin/ban', async (req, res) => {
  if (!isAdmin(req)) return send(res, 403, { error: '需要管理员token' });
  const { userId } = await readBody(req);
  const u = db.users.find(u => u.id === userId);
  if (!u) return send(res, 404, { error: '用户不存在' });
  u.banned = true; db.sessions = db.sessions.filter(s => s.userId !== userId); saveDb();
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
      const isPublic = ['/api/health', '/api/register', '/api/login'].includes(url.pathname) || url.pathname.startsWith('/api/admin/');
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
