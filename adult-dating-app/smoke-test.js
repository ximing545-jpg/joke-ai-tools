// 冒烟测试：需要服务已启动（BASE 默认 http://localhost:3100，ADMIN_TOKEN 与服务一致）
const BASE = process.env.BASE || 'http://localhost:3100';
const ADMIN = process.env.ADMIN_TOKEN || 'test-admin-token';
async function call(path, opts = {}, token) {
  const r = await fetch(BASE + path, { ...opts, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  console.log(opts.method || 'GET', path, r.status, JSON.stringify(d).slice(0, 160));
  return { status: r.status, d };
}
const assert = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); process.exit(1); } console.log('OK:', msg); };
(async () => {
  const suffix = Date.now().toString(36);
  const a = 'alice_' + suffix, b = 'bob_' + suffix;
  let r = await call('/api/health'); assert(r.d.ok, 'health');
  r = await call('/api/register', { method: 'POST', body: JSON.stringify({ username: a, password: 'password123', birthdate: '2000-01-01', ageConfirmed: true, nickname: 'Alice', gender: '女', city: '上海', bio: 'hi' }) });
  assert(r.status === 201, 'register A');
  r = await call('/api/register', { method: 'POST', body: JSON.stringify({ username: b, password: 'password123', birthdate: '1999-05-05', ageConfirmed: true, nickname: 'Bob', gender: '男', city: '上海', bio: 'yo' }) });
  assert(r.status === 201, 'register B'); const bobId = r.d.user.id;
  r = await call('/api/register', { method: 'POST', body: JSON.stringify({ username: 'kid_' + suffix, password: 'password123', birthdate: '2015-01-01', ageConfirmed: true }) });
  assert(r.status === 403, 'under-18 rejected');
  const la = await call('/api/login', { method: 'POST', body: JSON.stringify({ username: a, password: 'password123' }) });
  const lb = await call('/api/login', { method: 'POST', body: JSON.stringify({ username: b, password: 'password123' }) });
  assert(la.d.token && lb.d.token, 'login both');
  const aliceId = la.d.user.id;
  r = await call('/api/cards', {}, la.d.token); assert(r.d.cards.some(c => c.id === bobId), 'A sees B card');
  r = await call('/api/swipe', { method: 'POST', body: JSON.stringify({ targetId: bobId, action: 'like' }) }, la.d.token);
  assert(r.d.matched === false, 'A like B, not yet matched');
  r = await call('/api/swipe', { method: 'POST', body: JSON.stringify({ targetId: aliceId, action: 'like' }) }, lb.d.token);
  assert(r.d.matched === true && r.d.matchId, 'B like A, matched'); const matchId = r.d.matchId;
  r = await call('/api/messages', { method: 'POST', body: JSON.stringify({ matchId, text: '你好，匹配成功！' }) }, la.d.token);
  assert(r.status === 201, 'A sends message');
  r = await call('/api/messages?matchId=' + matchId, {}, lb.d.token);
  assert(r.d.messages.length === 1, 'B reads message');
  r = await call('/api/report', { method: 'POST', body: JSON.stringify({ targetId: bobId, reason: '测试举报' }) }, la.d.token);
  assert(r.status === 201, 'report created'); const reportId = r.d.report.id;
  r = await call('/api/admin/reports', { headers: { 'x-admin-token': ADMIN } });
  assert(r.d.reports.some(x => x.id === reportId), 'admin sees report');
  r = await call(`/api/admin/reports/${reportId}/resolve`, { method: 'POST' }, null);
  assert(r.status === 403, 'admin without token rejected');
  r = await call('/api/block', { method: 'POST', body: JSON.stringify({ targetId: bobId }) }, la.d.token);
  assert(r.d.ok, 'A blocks B');
  r = await call('/api/messages', { method: 'POST', body: JSON.stringify({ matchId, text: '还能发吗' }) }, lb.d.token);
  assert(r.status === 403, 'blocked user cannot message');
  console.log('\nALL TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
