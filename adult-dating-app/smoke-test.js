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
  r = await call('/api/register', { method: 'POST', body: JSON.stringify({ username: a, password: 'password123', birthdate: '2000-01-01', ageConfirmed: true, nickname: 'Alice', gender: '女', city: '上海', bio: 'hi', location: { lat: 31.23, lng: 121.47 } }) });
  assert(r.status === 201, 'register A');
  r = await call('/api/register', { method: 'POST', body: JSON.stringify({ username: b, password: 'password123', birthdate: '1999-05-05', ageConfirmed: true, nickname: 'Bob', gender: '男', city: '上海', bio: 'yo', location: { lat: 31.24, lng: 121.48 } }) });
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
  r = await call('/api/report', { method: 'POST', body: JSON.stringify({ targetId: bobId, category: '骚扰', reason: '测试举报' }) }, la.d.token);
  assert(r.status === 201, 'report created'); const reportId = r.d.report.id; const firstReport = r.d.report;
  r = await call('/api/admin/reports', { headers: { 'x-admin-token': ADMIN } });
  assert(r.d.reports.some(x => x.id === reportId), 'admin sees report');
  r = await call(`/api/admin/reports/${reportId}/resolve`, { method: 'POST' }, null);
  assert(r.status === 403, 'admin without token rejected');
  // --- 安全缺口新增功能 ---
  assert(firstReport.category === '骚扰' && firstReport.evidence.length >= 1, 'report category + evidence snapshot');
  r = await call('/api/report', { method: 'POST', body: JSON.stringify({ targetId: bobId, category: '不存在的分类' }) }, la.d.token);
  assert(r.status === 400, 'bad report category rejected');
  r = await call('/api/safety'); assert(r.d.tips.length >= 3 && r.d.consent, 'safety page');
  r = await call('/api/me/emergency-contact', { method: 'PUT', body: JSON.stringify({ name: '妈妈', phone: '13800000000', relation: '家人' }) }, la.d.token);
  assert(r.d.emergencyContact.name === '妈妈', 'set emergency contact');
  r = await call('/api/safety/share-trip', { method: 'POST', body: JSON.stringify({ place: '静安寺咖啡馆', time: '周六15:00', matchId }) }, la.d.token);
  assert(r.status === 201 && r.d.text.includes('静安寺') && r.d.text.includes('13800000000'), 'share trip text');
  const sharePath = r.d.sharePath;
  r = await call(sharePath); assert(r.d.place === '静安寺咖啡馆', 'public trip share readable');
  // 隐私：Bob 隐藏距离+在线，Alice 看卡片距离为 null（Bob 已被 swipe，用新用户 Carol 验证可见范围/偏好过滤）
  r = await call('/api/me/privacy', { method: 'PUT', body: JSON.stringify({ distanceGranularity: 'hidden', hideOnline: true, hideRead: true }) }, lb.d.token);
  assert(r.d.privacy.distanceGranularity === 'hidden', 'privacy switches saved');
  r = await call('/api/messages?matchId=' + matchId, {}, la.d.token);
  assert(r.d.antiScamTip, 'chat anti-scam tip');
  // 管理员处理举报 -> 举报人查结果+通知
  r = await call(`/api/admin/reports/${reportId}/resolve`, { method: 'POST', headers: { 'x-admin-token': ADMIN }, body: JSON.stringify({ note: '已警告对方' }) });
  assert(r.d.report.status === 'resolved', 'admin resolves report');
  r = await call('/api/my/reports', {}, la.d.token);
  assert(r.d.reports.some(x => x.id === reportId && x.status === 'resolved' && x.resolutionNote === '已警告对方'), 'reporter sees result');
  r = await call('/api/notifications', {}, la.d.token);
  assert(r.d.notifications.some(n => n.type === 'report_result'), 'reporter notified');
  // 重复举报限流：同目标 24h 内第 4 次 429（已报 1 次，再报 2 次成功，第 4 次拦）
  await call('/api/report', { method: 'POST', body: JSON.stringify({ targetId: bobId, category: '诈骗', reason: 'x' }) }, la.d.token);
  await call('/api/report', { method: 'POST', body: JSON.stringify({ targetId: bobId, category: '诈骗', reason: 'x' }) }, la.d.token);
  r = await call('/api/report', { method: 'POST', body: JSON.stringify({ targetId: bobId, category: '诈骗', reason: 'x' }) }, la.d.token);
  assert(r.status === 429, 'repeat report rate limited');
  // 偏好过滤 + 可见范围：Carol 注册，Alice 设偏好只看女，Carol 应可见；Carol 设隐藏后不可见
  const c = 'carol_' + suffix;
  r = await call('/api/register', { method: 'POST', body: JSON.stringify({ username: c, password: 'password123', birthdate: '2001-03-03', ageConfirmed: true, nickname: 'Carol', gender: '女', city: '上海', location: { lat: 31.25, lng: 121.49 } }) });
  assert(r.status === 201, 'register C'); const carolId = r.d.user.id;
  const lc = await call('/api/login', { method: 'POST', body: JSON.stringify({ username: c, password: 'password123' }) });
  r = await call('/api/me/preferences', { method: 'PUT', body: JSON.stringify({ ageMin: 18, ageMax: 30, gender: '女', maxDistanceKm: 50 }) }, la.d.token);
  assert(r.d.preferences.gender === '女', 'preferences saved');
  r = await call('/api/cards', {}, la.d.token);
  assert(r.d.cards.some(x => x.id === carolId), 'preference filter shows Carol');
  r = await call('/api/me/preferences', { method: 'PUT', body: JSON.stringify({ gender: '男' }) }, la.d.token);
  r = await call('/api/cards', {}, la.d.token);
  assert(!r.d.cards.some(x => x.id === carolId), 'preference filter hides Carol');
  await call('/api/me/preferences', { method: 'PUT', body: JSON.stringify({ gender: '' }) }, la.d.token);
  await call('/api/me/privacy', { method: 'PUT', body: JSON.stringify({ visibility: 'hidden' }) }, lc.d.token);
  r = await call('/api/cards', {}, la.d.token);
  assert(!r.d.cards.some(x => x.id === carolId), 'hidden visibility not in cards');
  // 数据导出 + 注销删数据（Carol）
  r = await call('/api/me/export', {}, lc.d.token);
  assert(r.d.profile.username === c && !JSON.stringify(r.d).includes('passwordHash'), 'export JSON without password hash');
  r = await call('/api/me', { method: 'DELETE', body: JSON.stringify({ password: 'wrong-password' }) }, lc.d.token);
  assert(r.status === 403, 'delete with wrong password rejected');
  r = await call('/api/me', { method: 'DELETE', body: JSON.stringify({ password: 'password123' }) }, lc.d.token);
  assert(r.d.deleted, 'account deleted');
  r = await call('/api/login', { method: 'POST', body: JSON.stringify({ username: c, password: 'password123' }) });
  assert(r.status === 401, 'deleted user cannot login');
  // 封禁 -> 申诉 -> 管理员批准解封 -> 审计日志
  r = await call('/api/admin/ban', { method: 'POST', headers: { 'x-admin-token': ADMIN }, body: JSON.stringify({ userId: bobId }) });
  assert(r.d.ok, 'admin bans B');
  r = await call('/api/login', { method: 'POST', body: JSON.stringify({ username: b, password: 'password123' }) });
  assert(r.status === 403, 'banned cannot login');
  r = await call('/api/appeal', { method: 'POST', body: JSON.stringify({ username: b, password: 'password123', text: '误封申诉' }) });
  assert(r.status === 201, 'appeal submitted'); const appealId = r.d.appeal.id;
  r = await call('/api/appeal', { method: 'POST', body: JSON.stringify({ username: b, password: 'password123', text: '再申诉' }) });
  assert(r.status === 429, 'duplicate appeal rate limited');
  r = await call(`/api/admin/appeals/${appealId}/resolve`, { method: 'POST', headers: { 'x-admin-token': ADMIN }, body: JSON.stringify({ approve: true, note: '核查误封' }) });
  assert(r.d.appeal.status === 'approved', 'appeal approved');
  r = await call('/api/login', { method: 'POST', body: JSON.stringify({ username: b, password: 'password123' }) });
  assert(r.d.token, 'unbanned can login again'); lb.d.token = r.d.token;
  r = await call('/api/admin/audit', { headers: { 'x-admin-token': ADMIN } });
  assert(r.d.auditLog.some(x => x.action === 'user_banned') && r.d.auditLog.some(x => x.action === 'appeal_resolved') && r.d.auditLog.some(x => x.action === 'report_resolved'), 'audit log recorded');
  r = await call('/api/block', { method: 'POST', body: JSON.stringify({ targetId: bobId }) }, la.d.token);
  assert(r.d.ok, 'A blocks B');
  r = await call('/api/messages', { method: 'POST', body: JSON.stringify({ matchId, text: '还能发吗' }) }, lb.d.token);
  assert(r.status === 403, 'blocked user cannot message');
  console.log('\nALL TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
