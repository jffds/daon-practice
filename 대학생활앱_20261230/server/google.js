// Google 로그인과 드라이브·캘린더 권한 받기.
// 비밀값 GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET이 없으면 이 기능은 꺼져 있어요.
// Google 토큰은 오래 보관하지 않아요. 브라우저에 건넬 때까지만 잠깐 두고 건네면서 지워요(못 건넨 것은 다음 연결 때 지워요).
const SCOPES = {
  login: '',
  link: '',
  drive: 'https://www.googleapis.com/auth/drive.file', // 이 앱이 만든 파일만
  'calendar-write': 'https://www.googleapis.com/auth/calendar.app.created', // 이 앱이 만든 캘린더만
  'calendar-read': 'https://www.googleapis.com/auth/calendar.events.readonly', // 일정 읽기만
};
const FLOW_LIFE = 10 * 60 * 1000;
const TICKET_LIFE = 2 * 60 * 1000;
const HEX64 = /^[0-9a-f]{64}$/;

const enabled = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const cookie = (value, age) => `gstate=${value}; Path=/api/google; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;

// 로그인 결과를 앱 화면으로 돌려보내요. 토큰은 주소에 싣지 않고 한 번만 쓰는 표(ticket)를 써요.
const back = (url, hash) => new Response(null, {
  status: 302,
  headers: { location: `${url.origin}/#${hash}`, 'set-cookie': cookie('', 0), 'cache-control': 'no-store' },
});

const claimsOf = (idToken) => {
  const part = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
};

async function start(request, env, body, url, tools) {
  const { json, sha256, random, tooMany, slowDown, authorized } = tools;
  const { purpose, nonce, hint } = body;
  if (!Object.hasOwn(SCOPES, purpose) || typeof nonce !== 'string' || !HEX64.test(nonce)) return json({ error: '보낸 내용이 잘못됐어요.' }, 400);
  if (await tooMany(request, env, 'google')) return slowDown();
  let userId = null;
  if (purpose === 'link') {
    const user = await authorized(request, env);
    if (!user) return json({ error: '다시 로그인해 주세요.' }, 401);
    userId = user.id;
  }
  const state = random();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM google_flows WHERE expires < ?').bind(now),
    env.DB.prepare('INSERT INTO google_flows (id, nonce, purpose, user_id, expires) VALUES (?, ?, ?, ?, ?)')
      .bind(await sha256(`state:${state}`), await sha256(nonce), purpose, userId, now + FLOW_LIFE),
  ]);
  const target = new URL(env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth');
  target.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/api/google/callback`,
    response_type: 'code',
    scope: `openid email ${SCOPES[purpose]}`.trim(),
    state,
    include_granted_scopes: 'true',
    ...(purpose === 'login' || purpose === 'link' ? { prompt: 'select_account' } : {}),
    ...(typeof hint === 'string' && hint && hint.length < 200 && purpose !== 'login' && purpose !== 'link' ? { login_hint: hint } : {}),
  }).toString();
  const response = json({ url: target.toString() });
  response.headers.append('set-cookie', cookie(state, FLOW_LIFE / 1000));
  return response;
}

async function callback(request, env, url, tools) {
  const { sha256, random } = tools;
  const state = url.searchParams.get('state') || '';
  const saved = (request.headers.get('cookie') || '').match(/(?:^|;\s*)gstate=([0-9a-f]{64})/);
  // 시작한 브라우저에서 돌아온 것만 받아요.
  if (!saved || saved[1] !== state) return back(url, 'google-error=state');
  const flow = await env.DB.prepare('DELETE FROM google_flows WHERE id = ? AND expires > ? RETURNING nonce, purpose, user_id')
    .bind(await sha256(`state:${state}`), Date.now()).first();
  if (!flow) return back(url, 'google-error=state');
  const code = url.searchParams.get('code');
  if (url.searchParams.get('error') || !code) return back(url, 'google-error=denied');

  const reply = await fetch(env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/api/google/callback`,
      grant_type: 'authorization_code',
    }).toString(),
  });
  if (!reply.ok) { console.error('google token', reply.status); return back(url, 'google-error=token'); }
  const data = await reply.json();
  // id_token은 Google 서버에서 HTTPS로 직접 받은 것이라, 내용(발급자·대상·만료)만 확인해요.
  const claims = claimsOf(String(data.id_token || '..'));
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) || claims.aud !== env.GOOGLE_CLIENT_ID
    || !(claims.exp * 1000 > Date.now()) || !claims.sub || !claims.email) return back(url, 'google-error=token');

  const wantsAccess = Boolean(SCOPES[flow.purpose]);
  const payload = {
    sub: String(claims.sub),
    email: String(claims.email),
    ...(wantsAccess && { accessToken: data.access_token, expiresIn: data.expires_in, scope: data.scope }),
  };
  const ticket = random();
  await env.DB.prepare('INSERT INTO google_flows (id, nonce, purpose, user_id, payload, expires) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256(`ticket:${ticket}`), flow.nonce, flow.purpose, flow.user_id, JSON.stringify(payload), Date.now() + TICKET_LIFE).run();
  return back(url, `google=${ticket}`);
}

async function redeem(request, env, body, tools) {
  const { json, sha256, random, authorized, openSession, maxUsers } = tools;
  const { ticket, nonce } = body;
  const expired = () => json({ error: 'Google 연결 시간이 지났어요. 다시 눌러 주세요.' }, 400);
  if (typeof ticket !== 'string' || !HEX64.test(ticket) || typeof nonce !== 'string' || !HEX64.test(nonce)) return expired();
  const row = await env.DB.prepare('DELETE FROM google_flows WHERE id = ? AND expires > ? RETURNING nonce, purpose, user_id, payload')
    .bind(await sha256(`ticket:${ticket}`), Date.now()).first();
  // 다른 사람이 만든 링크를 눌러 남의 계정에 들어가지 않게, 시작한 기기의 표시(nonce)까지 맞아야 해요.
  if (!row || row.nonce !== await sha256(nonce)) return expired();
  const { sub, email, accessToken, expiresIn, scope } = JSON.parse(row.payload);

  if (row.purpose === 'login') {
    const found = await env.DB.prepare('SELECT users.id, users.hash FROM google_accounts JOIN users ON users.id = google_accounts.user_id WHERE sub = ?')
      .bind(sub).first();
    let id = found && found.id;
    if (found) {
      await env.DB.prepare('UPDATE google_accounts SET email = ? WHERE sub = ?').bind(email, sub).run();
    } else {
      const { total } = await env.DB.prepare('SELECT COUNT(*) AS total FROM users').first();
      if (total >= maxUsers) return json({ error: '지금은 가입 인원이 다 찼어요.' }, 403);
      id = crypto.randomUUID();
      // 아이디에 ':'을 넣어 직접 입력할 수 없게 하고, 비밀번호 로그인은 막아 둬요(hash '-').
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users (id, username, salt, hash, claimed, created) VALUES (?, ?, ?, ?, 0, ?)')
          .bind(id, `google:${random().slice(0, 24)}`, random(), '-', Date.now()),
        env.DB.prepare('INSERT INTO google_accounts (sub, user_id, email) VALUES (?, ?, ?)').bind(sub, id, email),
      ]);
    }
    return openSession(env, id, email, { password: Boolean(found) && found.hash !== '-', google: email });
  }

  if (row.purpose === 'link') {
    const user = await authorized(request, env);
    if (!user || user.id !== row.user_id) return json({ error: '다시 로그인해 주세요.' }, 401);
    const other = await env.DB.prepare('SELECT user_id FROM google_accounts WHERE sub = ?').bind(sub).first();
    if (other && other.user_id !== user.id) return json({ error: '이 Google 계정은 다른 계정에 이미 연결돼 있어요.' }, 409);
    await env.DB.prepare('INSERT OR REPLACE INTO google_accounts (sub, user_id, email) VALUES (?, ?, ?)').bind(sub, user.id, email).run();
    return json({ purpose: 'link', google: email });
  }

  return json({ purpose: row.purpose, accessToken, expiresIn, scope, email, needs: SCOPES[row.purpose] });
}

async function unlink(request, env, tools) {
  const { json, authorized } = tools;
  const user = await authorized(request, env);
  if (!user) return json({ error: '다시 로그인해 주세요.' }, 401);
  if (user.hash === '-') return json({ error: 'Google로만 가입한 계정은 연결을 끊을 수 없어요.' }, 400);
  await env.DB.prepare('DELETE FROM google_accounts WHERE user_id = ?').bind(user.id).run();
  return json({ ok: true });
}

export async function google(request, env, body, url, tools) {
  const { json } = tools;
  if (url.pathname === '/api/google/config') return json({ enabled: enabled(env), api: env.GOOGLE_API_URL || 'https://www.googleapis.com' });
  if (!enabled(env)) return json({ error: 'Google 연동이 아직 설정되지 않았어요.' }, 503);
  if (url.pathname === '/api/google/callback') return callback(request, env, url, tools);
  if (url.pathname === '/api/google/start') return start(request, env, body, url, tools);
  if (url.pathname === '/api/google/redeem') return redeem(request, env, body, tools);
  if (url.pathname === '/api/google/unlink') return unlink(request, env, tools);
  return json({ error: '없는 주소예요.' }, 404);
}
