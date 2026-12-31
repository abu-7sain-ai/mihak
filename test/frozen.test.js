const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

// المشروع موقوف: السيرفر الحقيقي يشتغل قراءة بس، وdb.json يبقى نفسه بالبايت حتى بعد الإطفاء
test('frozen start: read-only, no alerts, no trades, db.json untouched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mihak-frozen-'));
  const db = path.join(dir, 'db.json');
  const trade = { id: 't1', bot: 'code-bollinger', symbol: 'BTCUSDT', amount: 100, qty: 1, entryPrice: 100, stopLoss: 1, maxTimeMs: 1, status: 'active', startTime: 1, currentPrice: 100, pnlUSD: 0, pnlPercent: 0, feesUSD: 0, priceHistory: [] };
  const raw = JSON.stringify({ version: 3, competition: { startedAt: 123, locked: true }, bots: { 'code-bollinger': { balance: 900, trades: [trade] } } });
  fs.writeFileSync(db, raw);
  const port = await new Promise(r => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
  const env = { ...process.env, PORT: String(port), DB_FILE: db, DASHBOARD_PASSWORD: 'pw-test', MCP_SECRET: 'mcp-test-secret', WEBHOOK_SECRET: 'hook-test', TELEGRAM_BOT_TOKEN: '1:x', TELEGRAM_CHAT_ID: '1' };
  delete env.MIHAK_ACTIVE; delete env.DEMO;
  // أي طلب للخارج (تيليجرام / Binance / OpenRouter) ينكتب في ملف
  const calls = path.join(dir, 'calls.txt'), hook = path.join(dir, 'hook.js');
  fs.writeFileSync(hook, `globalThis.fetch = async u => { require('fs').appendFileSync(${JSON.stringify(calls)}, String(u) + '\\n'); throw new Error('blocked'); };`);
  const p = spawn(process.execPath, ['--require', hook, 'server.js'], { cwd: path.join(__dirname, '..'), env });
  try {
    const base = `http://127.0.0.1:${port}`;
    let h; for (let i = 0; i < 50 && !h; i++) { h = await fetch(`${base}/api/health`).then(r => r.json()).catch(() => null); if (!h) await new Promise(r => setTimeout(r, 100)); }
    assert.strictEqual(h.frozen, true);
    await new Promise(r => setTimeout(r, 7000));   // أول جولة قرار كانت بعد 5 ثواني
    const auth = { authorization: 'Basic ' + Buffer.from('x:pw-test').toString('base64'), 'content-type': 'application/json' };
    for (const u of ['/api/rules', '/api/competition/start', '/api/competition/reset', '/api/webhook/strategy', '/api/bots/code-bollinger/trades/t1/close', '/mcp/mcp-test-secret', '/api/fable/decision'])
      assert.strictEqual((await fetch(base + u, { method: 'POST', headers: auth, body: '{}' })).status, 503, u);
    const o = await (await fetch(`${base}/api/public/overview`)).json();
    assert.strictEqual(o.competition.startedAt, 123);
    assert.strictEqual(o.bots['code-bollinger'].trades[0].status, 'active');
    assert.strictEqual((await fetch(`${base}/api/export`)).status, 401);
    assert.strictEqual((await fetch(`${base}/api/export`, { headers: auth })).status, 200);
  } finally { p.kill('SIGTERM'); await new Promise(r => p.exitCode !== null || p.signalCode ? r() : p.once('exit', r)); }
  assert.strictEqual(fs.readFileSync(db, 'utf8'), raw);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['db.json', 'hook.js'], 'no outside calls, no temp db');
});