import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import WebSocket from 'ws';

const BASE_HTTP = process.env.TEST_BASE_URL || 'http://localhost:3000';
const BASE_WS = BASE_HTTP.replace(/^http/, 'ws');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@krikbuzz.live';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'krikbuzz-admin-2026';

test('end-to-end API contract, permissions, moderation, rate limit, and WS recovery', async () => {
  // 1. Health check
  const healthRes = await fetch(`${BASE_HTTP}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = (await healthRes.json()) as { status: string };
  assert.equal(health.status, 'ok');

  // 2. Signup always assigns role "fan" (ignores injected role: "admin")
  const fanEmail = `test_${crypto.randomBytes(4).toString('hex')}@krikbuzz.live`;
  const signupRes = await fetch(`${BASE_HTTP}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: fanEmail,
      password: 'strong-password-123',
      name: 'Test Fan',
      role: 'admin',
    }),
  });
  assert.equal(signupRes.status, 201);
  const fanData = (await signupRes.json()) as { token: string; user: { role: string } };
  assert.equal(fanData.user.role, 'fan');

  // Duplicate email -> 409
  const dupSignup = await fetch(`${BASE_HTTP}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: fanEmail, password: 'strong-password-123', name: 'Test Fan 2' }),
  });
  assert.equal(dupSignup.status, 409);

  // 3. Admin simulate authorization: 401 unauth, 403 fan, 201 admin
  const simUnauth = await fetch(`${BASE_HTTP}/api/matches/demo/simulate`, { method: 'POST' });
  assert.equal(simUnauth.status, 401);

  const simFan = await fetch(`${BASE_HTTP}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanData.token}` },
  });
  assert.equal(simFan.status, 403);

  const adminLogin = await fetch(`${BASE_HTTP}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert.equal(adminLogin.status, 200);
  const adminData = (await adminLogin.json()) as { token: string };

  const simAdmin = await fetch(`${BASE_HTTP}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminData.token}` },
    body: JSON.stringify({ runsBatter: 4, extraType: 'none', isWicket: false }),
  });
  assert.equal(simAdmin.status, 201);
  const simBody = (await simAdmin.json()) as { ball: { seq: number }; match: { innings: number; currentOver: number; nextPredictableOver: number; maxOvers: number } };

  // 4. Balls replay strictly ordered seq > since, rejects negative since with 400
  const badSince = await fetch(`${BASE_HTTP}/api/matches/demo/balls?since=-1`);
  assert.equal(badSince.status, 400);

  const replayRes = await fetch(`${BASE_HTTP}/api/matches/demo/balls?since=${Math.max(0, simBody.ball.seq - 2)}`);
  assert.equal(replayRes.status, 200);
  const replayData = (await replayRes.json()) as { balls: Array<{ seq: number }> };
  assert.ok(replayData.balls.length >= 1);
  for (let i = 1; i < replayData.balls.length; i += 1) {
    assert.ok(replayData.balls[i].seq > replayData.balls[i - 1].seq);
  }

  // 5. Predictions: locked over -> 409; valid future over -> 201; duplicate -> 409
  const lockedPred = await fetch(`${BASE_HTTP}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanData.token}` },
    body: JSON.stringify({
      innings: simBody.match.innings,
      over: simBody.match.currentOver,
      bucket: '6-10',
    }),
  });
  assert.equal(lockedPred.status, 409);

  const futureInnings = simBody.match.nextPredictableOver <= simBody.match.maxOvers && simBody.match.currentOver < simBody.match.maxOvers
    ? simBody.match.innings
    : 2;
  const futureOver = futureInnings === simBody.match.innings ? Math.min(simBody.match.maxOvers, simBody.match.currentOver + 2) : 1;

  const okPred = await fetch(`${BASE_HTTP}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanData.token}` },
    body: JSON.stringify({ innings: futureInnings, over: futureOver, bucket: '6-10' }),
  });
  assert.equal(okPred.status, 201);

  const dupPred = await fetch(`${BASE_HTTP}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanData.token}` },
    body: JSON.stringify({ innings: futureInnings, over: futureOver, bucket: '11+' }),
  });
  assert.equal(dupPred.status, 409);

  // 6. Chat moderation -> 422 (not persisted), then rate limit -> 429 on 6th request in 10s
  const abusiveChat = await fetch(`${BASE_HTTP}/api/matches/demo/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanData.token}` },
    body: JSON.stringify({ text: 'fuck this match' }),
  });
  assert.equal(abusiveChat.status, 422);

  // Use a separate fresh fan to verify 5 allowed + 6th rate-limited cleanly
  const rlEmail = `rl_${crypto.randomBytes(4).toString('hex')}@krikbuzz.live`;
  const rlSignup = await fetch(`${BASE_HTTP}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: rlEmail, password: 'strong-password-123', name: 'RL Fan' }),
  });
  const rlData = (await rlSignup.json()) as { token: string };

  for (let i = 0; i < 5; i += 1) {
    const okMsg = await fetch(`${BASE_HTTP}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rlData.token}` },
      body: JSON.stringify({ text: `Great shot #${i + 1}!` }),
    });
    assert.equal(okMsg.status, 201);
  }
  const rateLimited = await fetch(`${BASE_HTTP}/api/matches/demo/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rlData.token}` },
    body: JSON.stringify({ text: 'Message six should be limited' }),
  });
  assert.equal(rateLimited.status, 429);
  assert.ok(rateLimited.headers.get('retry-after'));

  // 7. Ask the match returns grounded data & refuses out-of-scope
  const askOut = await fetch(`${BASE_HTTP}/api/matches/demo/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'What is the pitch weather report?' }),
  });
  assert.equal(askOut.status, 200);
  const askOutBody = (await askOut.json()) as { answer: string };
  assert.match(askOutBody.answer, /does not contain/i);

  // 8. WebSocket flat ball payload contract check
  const wsBall = await new Promise<Record<string, unknown>>((resolve, reject) => {
    const ws = new WebSocket(`${BASE_WS}/ws?matchId=demo&since=${Math.max(0, simBody.ball.seq - 1)}`);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('Timed out waiting for WS ball event'));
    }, 3000);
    ws.on('message', (raw) => {
      const ev = JSON.parse(String(raw)) as Record<string, unknown>;
      if (ev.type === 'ball') {
        clearTimeout(timer);
        ws.close();
        resolve(ev);
      }
    });
    ws.on('error', reject);
  });

  assert.equal(typeof wsBall.seq, 'number');
  assert.equal(typeof wsBall.innings, 'number');
  assert.equal(typeof wsBall.over, 'number');
  assert.equal(typeof wsBall.ballNumber, 'number');
  assert.equal(typeof wsBall.totalRuns, 'number');
  assert.equal(typeof wsBall.isLegal, 'boolean');
  assert.equal(typeof wsBall.wicket, 'boolean');
  assert.ok(wsBall.score && typeof (wsBall.score as { overs?: unknown }).overs === 'string');
});
