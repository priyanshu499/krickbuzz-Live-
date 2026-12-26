import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE_HTTP = process.env.TEST_BASE_URL || 'http://localhost:3000';
const BASE_WS = BASE_HTTP.replace(/^http/, 'ws');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@krikbuzz.live';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'krikbuzz-admin-2026';

async function loginAdmin(): Promise<string> {
  const res = await fetch(`${BASE_HTTP}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert.equal(res.status, 200, `Admin login failed (${res.status})`);
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function simulateOne(token: string): Promise<{ seq: number }> {
  const res = await fetch(`${BASE_HTTP}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ runsBatter: 1, extraType: 'none', isWicket: false }),
  });
  assert.equal(res.status, 201, `Simulate failed (${res.status})`);
  const data = (await res.json()) as { ball: { seq: number } };
  return { seq: data.ball.seq };
}

function connectClient(since?: number): Promise<{
  ws: WebSocket;
  receivedSeqs: number[];
  events: Array<{ type: string; seq?: number; emittedAt?: number; receivedAt: number }>;
}> {
  return new Promise((resolve, reject) => {
    const query = since !== undefined ? `matchId=demo&since=${since}` : 'matchId=demo';
    const ws = new WebSocket(`${BASE_WS}/ws?${query}`);
    const receivedSeqs: number[] = [];
    const events: Array<{ type: string; seq?: number; emittedAt?: number; receivedAt: number }> = [];
    let opened = false;

    ws.on('open', () => {
      opened = true;
      resolve({ ws, receivedSeqs, events });
    });

    ws.on('message', (raw) => {
      const receivedAt = Date.now();
      const parsed = JSON.parse(String(raw)) as { type: string; seq?: number; emittedAt?: number };
      events.push({ ...parsed, receivedAt });
      if (parsed.type === 'ball' && typeof parsed.seq === 'number') {
        receivedSeqs.push(parsed.seq);
      }
    });

    ws.on('error', (err) => {
      if (!opened) reject(err);
    });
  });
}

async function run(): Promise<void> {
  console.log('1. Authenticating admin...');
  const token = await loginAdmin();

  console.log('2. Connecting 50 concurrent WebSocket clients...');
  const clients = await Promise.all(Array.from({ length: 50 }, () => connectClient()));
  await new Promise((r) => setTimeout(r, 250));

  console.log('3. Triggering live ball and measuring fan-out latency...');
  const { seq: targetSeq } = await simulateOne(token);

  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const allGot = clients.every((c) => c.receivedSeqs.includes(targetSeq));
    if (allGot) break;
    await new Promise((r) => setTimeout(r, 20));
  }

  let maxLatencyMs = 0;
  for (const c of clients) {
    const ev = c.events.find((e) => e.type === 'ball' && e.seq === targetSeq);
    assert.ok(ev, 'A client missed targetSeq broadcast');
    if (ev.emittedAt) {
      maxLatencyMs = Math.max(maxLatencyMs, ev.receivedAt - ev.emittedAt);
    }
  }
  console.log(`   50/50 clients received seq #${targetSeq}. Max fan-out latency: ${maxLatencyMs}ms`);
  assert.ok(maxLatencyMs < 1000, `Latency exceeded 1000ms (${maxLatencyMs}ms)`);

  console.log('4. Testing lossless reconnect replay (zero gaps, zero duplicates, strict order)...');
  const disconnecting = clients.slice(0, 5);
  for (const c of disconnecting) c.ws.close();
  await new Promise((r) => setTimeout(r, 150));

  const firedSeqs: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const { seq } = await simulateOne(token);
    firedSeqs.push(seq);
  }

  const reconnected = await Promise.all(
    disconnecting.map(() => connectClient(targetSeq))
  );
  // Fire one more live ball right during/after reconnect
  const { seq: liveSeq } = await simulateOne(token);
  firedSeqs.push(liveSeq);

  await new Promise((r) => setTimeout(r, 400));

  for (const c of reconnected) {
    const unique = new Set(c.receivedSeqs);
    assert.equal(unique.size, c.receivedSeqs.length, `Duplicate seq detected: ${c.receivedSeqs}`);
    for (let i = 1; i < c.receivedSeqs.length; i += 1) {
      assert.ok(
        c.receivedSeqs[i] > c.receivedSeqs[i - 1],
        `Out-of-order seq: ${c.receivedSeqs}`
      );
    }
    for (const expected of firedSeqs) {
      assert.ok(
        unique.has(expected),
        `Missing replayed seq ${expected} in ${c.receivedSeqs}`
      );
    }
  }

  for (const c of [...clients.slice(5), ...reconnected]) {
    c.ws.close();
  }

  console.log('PASS: 50-client fan-out and lossless reconnect replay verified.');
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
