// 대학생활 앱 서버: 로그인과 동기화. 비밀번호는 Cloudflare 비밀값(APP_PASSWORD)에만 있어요.
const STORES = new Set(['profile', 'classes', 'tasks', 'materials', 'money', 'fixed', 'settings', 'people',
  'meetings', 'exams', 'absences', 'grades', 'teams', 'lectures']);
const WINDOW = 15 * 60 * 1000; // 로그인 실패를 세는 시간
const MAX_TRIES = 10;
const TOKEN_LIFE = 180 * 24 * 60 * 60 * 1000;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

async function hmac(key, text) {
  const encoder = new TextEncoder();
  const imported = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', imported, encoder.encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// 길이가 같은 두 문자열을 일정한 시간에 비교해요.
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function login(request, env, body) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const now = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO attempts (ip, count, start) VALUES (?1, 1, ?2)
     ON CONFLICT(ip) DO UPDATE SET
       count = CASE WHEN start < ?3 THEN 1 ELSE count + 1 END,
       start = CASE WHEN start < ?3 THEN ?2 ELSE start END
     RETURNING count`,
  ).bind(ip, now, now - WINDOW).first();
  if (row.count > MAX_TRIES) return json({ error: '여러 번 틀렸어요. 15분 뒤에 다시 해 주세요.' }, 429);

  const password = typeof body.password === 'string' ? body.password : '';
  if (!password || !same(await hmac(password, 'password'), await hmac(env.APP_PASSWORD, 'password'))) {
    return json({ error: '비밀번호가 달라요.' }, 401);
  }
  await env.DB.prepare('DELETE FROM attempts WHERE ip = ?').bind(ip).run();
  const expires = now + TOKEN_LIFE;
  return json({ token: `${expires}.${await hmac(env.APP_PASSWORD, `token:${expires}`)}` });
}

async function authorized(request, env) {
  const [expires, signature] = (request.headers.get('authorization') || '').replace(/^Bearer /, '').split('.');
  if (!signature || !(Number(expires) > Date.now())) return false;
  return same(signature, await hmac(env.APP_PASSWORD, `token:${expires}`));
}

function valid(change) {
  if (!change || !STORES.has(change.store) || typeof change.id !== 'string' || change.id.length > 2000) return false;
  if (!Number.isSafeInteger(change.time) || change.time < 1) return false;
  if (change.deleted) return true;
  if (typeof change.data !== 'string' || change.data.length > 600000) return false;
  try { return JSON.parse(change.data).id === change.id; } catch { return false; }
}

async function sync(env, body) {
  const { since, changes } = body;
  // 무료 요금제의 요청당 쿼리 수를 넘지 않게 40개씩 받아요.
  if (!Number.isSafeInteger(since) || since < 0 || !Array.isArray(changes) || changes.length > 40 || !changes.every(valid)) {
    return json({ error: '보낸 내용이 잘못됐어요.' }, 400);
  }
  const latest = Date.now() + 5 * 60 * 1000; // 시계가 빠른 기기가 계속 이기지 않게
  // 같은 항목은 나중에 고친 쪽이 남아요. 진 쪽도 seq를 올려서 최신 값을 돌려받게 해요.
  const upsert = env.DB.prepare(
    `INSERT INTO records (store, id, data, time, deleted, seq)
     VALUES (?1, ?2, ?3, ?4, ?5, (SELECT COALESCE(MAX(seq), 0) + 1 FROM records))
     ON CONFLICT(store, id) DO UPDATE SET
       data = CASE WHEN excluded.time >= records.time THEN excluded.data ELSE records.data END,
       deleted = CASE WHEN excluded.time >= records.time THEN excluded.deleted ELSE records.deleted END,
       time = MAX(records.time, excluded.time),
       seq = excluded.seq`,
  );
  if (changes.length) {
    await env.DB.batch(changes.map((c) => upsert.bind(
      c.store, c.id, c.deleted ? null : c.data, Math.min(c.time, latest), c.deleted ? 1 : 0,
    )));
  }
  const { results } = await env.DB.prepare(
    'SELECT store, id, data, time, deleted, seq FROM records WHERE seq > ? ORDER BY seq LIMIT 200',
  ).bind(since).all();
  return json({ records: results, seq: results.length ? results[results.length - 1].seq : since, more: results.length === 200 });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method !== 'POST') return json({ error: '지원하지 않는 요청이에요.' }, 405);
    if (!env.APP_PASSWORD || env.APP_PASSWORD.length < 8) {
      return json({ error: '서버 비밀번호(8자 이상)가 아직 설정되지 않았어요.' }, 503);
    }
    let body;
    try { body = await request.json(); } catch { return json({ error: '보낸 내용이 잘못됐어요.' }, 400); }
    if (!body || typeof body !== 'object') return json({ error: '보낸 내용이 잘못됐어요.' }, 400);
    if (pathname === '/api/login') return login(request, env, body);
    if (pathname === '/api/sync') {
      return (await authorized(request, env)) ? sync(env, body) : json({ error: '다시 로그인해 주세요.' }, 401);
    }
    return json({ error: '없는 주소예요.' }, 404);
  },
};
