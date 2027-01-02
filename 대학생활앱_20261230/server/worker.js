// 대학생활 앱 서버: 회원가입·로그인과 동기화. 계정마다 자료를 따로 보관해요.
// 서버는 비밀번호를 받지 않아요. 브라우저가 비밀번호로 만든 64자리 열쇠(key)만 받고, 그것도 다시 해시해서 저장해요.
import { google } from './google.js';

const STORES = new Set(['profile', 'classes', 'tasks', 'materials', 'money', 'fixed', 'settings', 'people',
  'meetings', 'exams', 'absences', 'grades', 'teams', 'lectures']);
const MINUTE = 60 * 1000;
const SESSION_LIFE = 180 * 24 * 60 * MINUTE;
// 누구나 가입할 수 있어서 한도를 둬요.
const MAX_USERS = 200; // 전체 계정 수
const MAX_ITEMS = 5000; // 계정당 항목 수
const MAX_SIZE = 5000000; // 계정당 글자 수
const LIMITS = { signup: [10, 60 * MINUTE], login: [30, 15 * MINUTE], claim: [10, 15 * MINUTE], remove: [10, 15 * MINUTE], google: [40, 15 * MINUTE] };

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
// 길이가 같은 두 문자열을 일정한 시간에 비교해요.
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// 같은 곳(IP)에서 너무 자주 시도하면 막아요. 성공해도 횟수는 지우지 않아요.
async function tooMany(request, env, kind) {
  const [max, window] = LIMITS[kind];
  const who = `${kind}:${request.headers.get('cf-connecting-ip') || 'local'}`;
  const now = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO attempts (ip, count, start) VALUES (?1, 1, ?2)
     ON CONFLICT(ip) DO UPDATE SET
       count = CASE WHEN start < ?3 THEN 1 ELSE count + 1 END,
       start = CASE WHEN start < ?3 THEN ?2 ELSE start END
     RETURNING count`,
  ).bind(who, now, now - window).first();
  return row.count > max;
}
const slowDown = () => json({ error: '너무 여러 번 시도했어요. 잠시 뒤에 다시 해 주세요.' }, 429);

const credentials = (body) => typeof body.username === 'string' && /^[a-z0-9_]{4,20}$/.test(body.username)
  && typeof body.key === 'string' && /^[0-9a-f]{64}$/.test(body.key);
const OLD_APP = '앱을 완전히 닫았다가 다시 열어 주세요.';

async function openSession(env, id, username, extra = {}) {
  const token = random();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires < ?').bind(id, now),
    env.DB.prepare('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)').bind(await sha256(token), id, now + SESSION_LIFE),
  ]);
  return json({ token, id, username, ...extra });
}

async function signup(request, env, body) {
  if (!credentials(body)) return json({ error: body.username ? '아이디는 영어 소문자·숫자·_ 4~20자예요.' : OLD_APP }, 400);
  if (await tooMany(request, env, 'signup')) return slowDown();

  // 예전 동기화 비밀번호(APP_PASSWORD)를 아는 사람 한 명만 예전 자료를 가져가요.
  let claim = 0;
  if (body.oldPassword) {
    if (await tooMany(request, env, 'claim')) return slowDown();
    if (!env.APP_PASSWORD || typeof body.oldPassword !== 'string'
      || !same(await sha256(body.oldPassword), await sha256(env.APP_PASSWORD))) {
      return json({ error: '예전 동기화 비밀번호가 달라요.' }, 403);
    }
    if (await env.DB.prepare('SELECT 1 FROM users WHERE claimed = 1').first()) {
      return json({ error: '예전 자료는 이미 다른 계정으로 옮겼어요. 그 칸을 비우고 가입해 주세요.' }, 409);
    }
    claim = 1;
  }

  const taken = () => env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(body.username).first();
  if (await taken()) return json({ error: '이미 있는 아이디예요.' }, 409);
  const { total } = await env.DB.prepare('SELECT COUNT(*) AS total FROM users').first();
  if (total >= MAX_USERS) return json({ error: '지금은 가입 인원이 다 찼어요.' }, 403);

  const id = crypto.randomUUID();
  const salt = random();
  const work = [env.DB.prepare('INSERT INTO users (id, username, salt, hash, claimed, created) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, body.username, salt, await sha256(salt + body.key), claim, Date.now())];
  // 예전 자료는 복사만 해요. 원래 표(records)는 그대로 남아요.
  if (claim) {
    work.push(env.DB.prepare(
      `INSERT INTO user_records (user_id, store, id, data, time, deleted, seq)
       SELECT ?, store, id, data, time, deleted, seq FROM records`,
    ).bind(id));
  }
  try {
    await env.DB.batch(work);
  } catch (error) {
    if (await taken()) return json({ error: '이미 있는 아이디예요.' }, 409);
    throw error;
  }
  return openSession(env, id, body.username, { password: true, google: null });
}

const matches = async (user, key) => Boolean(user) && same(await sha256(user.salt + key), user.hash);

async function login(request, env, body) {
  if (!credentials(body)) return json({ error: body.username ? '아이디나 비밀번호가 달라요.' : OLD_APP }, 400);
  if (await tooMany(request, env, 'login')) return slowDown();
  const user = await env.DB.prepare('SELECT id, salt, hash FROM users WHERE username = ?').bind(body.username).first();
  if (!(await matches(user, body.key))) return json({ error: '아이디나 비밀번호가 달라요.' }, 401);
  const linked = await env.DB.prepare('SELECT email FROM google_accounts WHERE user_id = ?').bind(user.id).first();
  return openSession(env, user.id, body.username, { password: true, google: linked ? linked.email : null });
}

async function authorized(request, env) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const session = await sha256(token);
  const user = await env.DB.prepare(
    'SELECT users.id, users.salt, users.hash FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token = ? AND sessions.expires > ?',
  ).bind(session, Date.now()).first();
  return user && { ...user, session };
}

async function logout(env, user) {
  await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(user.session).run();
  return json({ ok: true });
}

// 탈퇴: 이 계정의 서버 자료를 지워요.
async function removeAccount(request, env, user, body) {
  if (await tooMany(request, env, 'remove')) return slowDown();
  // Google로만 가입한 계정은 비밀번호가 없어서 '탈퇴'라고 적어 확인해요.
  if (user.hash === '-') {
    if (body.confirm !== '탈퇴') return json({ error: "확인 칸에 '탈퇴'라고 적어 주세요." }, 403);
  } else if (typeof body.key !== 'string' || !(await matches(user, body.key))) return json({ error: '비밀번호가 달라요.' }, 403);
  await env.DB.batch(['DELETE FROM user_records WHERE user_id = ?', 'DELETE FROM sessions WHERE user_id = ?',
    'DELETE FROM google_accounts WHERE user_id = ?', 'DELETE FROM users WHERE id = ?']
    .map((query) => env.DB.prepare(query).bind(user.id)));
  return json({ ok: true });
}

function valid(change) {
  if (!change || !STORES.has(change.store) || typeof change.id !== 'string' || change.id.length > 2000) return false;
  if (!Number.isSafeInteger(change.time) || change.time < 1) return false;
  if (change.deleted) return true;
  if (typeof change.data !== 'string' || change.data.length > 600000) return false;
  try { return JSON.parse(change.data).id === change.id; } catch { return false; }
}

async function sync(env, user, body) {
  const { since, changes } = body;
  // 무료 요금제의 요청당 쿼리 수를 넘지 않게 40개씩 받아요.
  if (!Number.isSafeInteger(since) || since < 0 || !Array.isArray(changes) || changes.length > 40 || !changes.every(valid)) {
    return json({ error: '보낸 내용이 잘못됐어요.' }, 400);
  }
  const incoming = changes.reduce((sum, c) => sum + (c.deleted ? 0 : c.data.length), 0);
  if (changes.length) {
    const used = await env.DB.prepare(
      'SELECT COUNT(*) AS items, COALESCE(SUM(LENGTH(data)), 0) AS size FROM user_records WHERE user_id = ?',
    ).bind(user.id).first();
    // 지우기 표시만 보낼 때는 두 배까지 받아요.
    const full = used.items >= MAX_ITEMS * 2 || (incoming > 0 && (used.items >= MAX_ITEMS || used.size + incoming > MAX_SIZE));
    if (full) return json({ error: '서버 저장 공간이 다 찼어요.' }, 413);
  }
  const latest = Date.now() + 5 * MINUTE; // 시계가 빠른 기기가 계속 이기지 않게
  // 같은 항목은 나중에 고친 쪽이 남아요. 진 쪽도 seq를 올려서 최신 값을 돌려받게 해요.
  const upsert = env.DB.prepare(
    `INSERT INTO user_records (user_id, store, id, data, time, deleted, seq)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, (SELECT COALESCE(MAX(seq), 0) + 1 FROM user_records WHERE user_id = ?1))
     ON CONFLICT(user_id, store, id) DO UPDATE SET
       data = CASE WHEN excluded.time >= user_records.time THEN excluded.data ELSE user_records.data END,
       deleted = CASE WHEN excluded.time >= user_records.time THEN excluded.deleted ELSE user_records.deleted END,
       time = MAX(user_records.time, excluded.time),
       seq = excluded.seq`,
  );
  if (changes.length) {
    await env.DB.batch(changes.map((c) => upsert.bind(
      user.id, c.store, c.id, c.deleted ? null : c.data, Math.min(c.time, latest), c.deleted ? 1 : 0,
    )));
  }
  const { results } = await env.DB.prepare(
    'SELECT store, id, data, time, deleted, seq FROM user_records WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT 200',
  ).bind(user.id, since).all();
  return json({ records: results, seq: results.length ? results[results.length - 1].seq : since, more: results.length === 200 });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const tools = { json, sha256, random, tooMany, slowDown, authorized, openSession, maxUsers: MAX_USERS };
    // Google에서 돌아올 때만 GET을 받아요.
    if (request.method === 'GET' && pathname === '/api/google/callback') return google(request, env, {}, url, tools);
    if (request.method !== 'POST') return json({ error: '지원하지 않는 요청이에요.' }, 405);
    let body;
    try { body = await request.json(); } catch { return json({ error: '보낸 내용이 잘못됐어요.' }, 400); }
    if (!body || typeof body !== 'object') return json({ error: '보낸 내용이 잘못됐어요.' }, 400);
    if (pathname.startsWith('/api/google/') && pathname !== '/api/google/callback') return google(request, env, body, url, tools);
    if (pathname === '/api/signup') return signup(request, env, body);
    if (pathname === '/api/login') return login(request, env, body);
    const user = await authorized(request, env);
    if (!user) return json({ error: '다시 로그인해 주세요.' }, 401);
    if (pathname === '/api/sync') return sync(env, user, body);
    if (pathname === '/api/logout') return logout(env, user);
    if (pathname === '/api/delete-account') return removeAccount(request, env, user, body);
    return json({ error: '없는 주소예요.' }, 404);
  },
};
