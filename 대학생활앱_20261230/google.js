'use strict';

// Google 로그인·드라이브·캘린더.
// 드라이브와 캘린더는 이 기기에서 Google과 직접 주고받아요. Google 권한(토큰)은 이 탭에만 잠깐 두고 서버에 저장하지 않아요.
const GCAL_NAME = '대학생활';
const CLASS_WEEKS = 16; // 수업은 한 학기(16주)만큼 반복해서 보내요.
let googleConfig = null; // { enabled, api }
let driveFiles = null;

const googleReady = () => Boolean(googleConfig && googleConfig.enabled);
const randomHex = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
const gcalKey = () => `gcal:${dbName()}`;

/* ---------- Google에 다녀오기 ---------- */
async function startGoogle(purpose, pending) {
  const nonce = randomHex();
  localStorage.setItem('gnonce', nonce);
  if (pending) sessionStorage.setItem('gpending', pending);
  else sessionStorage.removeItem('gpending');
  const { url } = await api('/api/google/start', { purpose, nonce, hint: localStorage.getItem('ghint') || localStorage.getItem('gmail') || '' }, purpose === 'link' ? token() : null);
  location.assign(url);
}

// 로그인·연결처럼 버튼에서 바로 떠나는 일은 실패하면 알려만 줘요.
const goGoogle = (purpose) => startGoogle(purpose).catch((error) => {
  console.error(error);
  toast(error.status ? error.message : '서버에 연결하지 못했어요.');
});

function savedToken(purpose) {
  const saved = JSON.parse(sessionStorage.getItem(`gtoken:${purpose}`) || 'null');
  return saved && saved.db === dbName() && saved.expires > Date.now() + 60000 ? saved.token : null;
}

const forgetGoogleTokens = () => Object.keys(sessionStorage).filter((k) => k.startsWith('gtoken:')).forEach((k) => sessionStorage.removeItem(k));

// 권한이 있으면 바로 하고, 없으면 Google에서 허락을 받고 돌아와 이어서 해요.
async function withGoogle(purpose, action) {
  try {
    const access = savedToken(purpose);
    if (!access) await startGoogle(purpose, action);
    else await GOOGLE_ACTIONS[action](access);
  } catch (error) {
    console.error(error);
    toast(error.status ? error.message : 'Google에 연결하지 못했어요.');
  }
}

async function handleGoogleReturn() {
  const match = location.hash.match(/^#google(-error)?=([\w-]+)$/);
  if (!match) return;
  history.replaceState(null, '', location.pathname);
  tab = 'me';
  const pending = sessionStorage.getItem('gpending');
  sessionStorage.removeItem('gpending');
  const nonce = localStorage.getItem('gnonce');
  localStorage.removeItem('gnonce');
  if (match[1]) {
    await render();
    toast(match[2] === 'denied' ? 'Google 권한을 허용하지 않았어요.' : 'Google 연결에 실패했어요. 다시 시도해 주세요.');
    return;
  }
  try {
    const reply = await api('/api/google/redeem', { ticket: match[2], nonce: nonce || '' });
    if (reply.token) { await enter(reply, reply.username); return; }
    if (reply.accessToken) {
      if (!String(reply.scope || '').split(' ').includes(reply.needs)) {
        await render();
        toast('Google 화면에서 권한에 체크해야 해요. 다시 눌러 주세요.');
        return;
      }
      localStorage.setItem('ghint', reply.email);
      sessionStorage.setItem(`gtoken:${reply.purpose}`, JSON.stringify({ token: reply.accessToken, expires: Date.now() + reply.expiresIn * 1000, db: dbName() }));
      await render();
      if (GOOGLE_ACTIONS[pending]) await GOOGLE_ACTIONS[pending](reply.accessToken);
      return;
    }
    localStorage.setItem('gmail', reply.google);
    await render();
    toast('Google 계정을 연결했어요.');
  } catch (error) {
    console.error(error);
    await render();
    toast(error.status ? error.message : 'Google에 연결하지 못했어요.');
  }
}

async function initGoogle() {
  if (!location.protocol.startsWith('http')) return;
  try { googleConfig = await api('/api/google/config', {}, null); } catch { return; }
  if (location.hash.startsWith('#google')) await handleGoogleReturn();
  else if (tab === 'me' && !dialog.open) await render();
}

async function googleFetch(access, path, options = {}) {
  const response = await fetch(path.startsWith('http') ? path : googleConfig.api + path, {
    ...options,
    headers: { authorization: `Bearer ${access}`, ...options.headers },
  });
  if (response.status === 401) {
    forgetGoogleTokens();
    throw Object.assign(new Error('Google 권한 시간이 끝났어요. 버튼을 다시 눌러 주세요.'), { status: 401 });
  }
  if (!response.ok) throw Object.assign(new Error(`Google 요청이 실패했어요 (${response.status}).`), { status: response.status });
  return response;
}

const sendJSON = (access, method, path, body) => googleFetch(access, path, {
  method, headers: { 'content-type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body),
});

/* ---------- 드라이브 ---------- */
// 백업은 덮어쓰지 않고 새 파일로 저장해요.
async function driveBackup(access) {
  const text = await makeBackup();
  const now = new Date();
  const name = `대학생활_백업_${today()}_${pad(now.getHours())}${pad(now.getMinutes())}.json`;
  const opened = await sendJSON(access, 'POST', '/upload/drive/v3/files?uploadType=resumable',
    { name, mimeType: 'application/json', appProperties: { app: 'campus-life' } });
  await googleFetch(access, opened.headers.get('location'), {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: new Blob([text], { type: 'application/json' }),
  });
  driveFiles = null;
  await render();
  toast(`드라이브에 저장했어요: ${name}`);
}

async function driveList(access) {
  const query = "appProperties has { key='app' and value='campus-life' } and trashed = false";
  const params = new URLSearchParams({ q: query, orderBy: 'createdTime desc', pageSize: '10', fields: 'files(id,name,size,createdTime)' });
  driveFiles = (await (await googleFetch(access, `/drive/v3/files?${params}`)).json()).files || [];
  await render();
  if (!driveFiles.length) toast('드라이브에 저장한 백업이 아직 없어요.');
}

async function driveRestore(file) {
  const access = savedToken('drive');
  if (!access) { await withGoogle('drive', 'drive-list'); return; }
  try {
    // 바꾸기 전에 importBackup이 한 번 더 물어봐요.
    await importBackup(await (await googleFetch(access, `/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`)).blob());
  } catch (error) {
    console.error(error);
    toast(error.status ? error.message : '드라이브에서 불러오지 못했어요.');
  }
}

/* ---------- 캘린더: 앱 일정 보내기 ---------- */
const isoDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (day, count) => {
  const [y, m, d] = day.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d + count));
};
const oneHourLater = (time) => {
  const [h, min] = time.split(':').map(Number);
  return h >= 23 ? '23:59' : `${pad(h + 1)}:${pad(min)}`;
};
const eventId = async (key) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');

// anchor: 수업 반복을 시작하는 주의 월요일
async function calendarEvents(anchor) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const when = (date, start, end) => (start
    ? { start: { dateTime: `${date}T${start}:00`, timeZone }, end: { dateTime: `${date}T${end && end > start ? end : oneHourLater(start)}:00`, timeZone } }
    : { start: { date }, end: { date: addDays(date, 1) } });
  const [classes, tasks, exams, meetings, teams] = await Promise.all(['classes', 'tasks', 'exams', 'meetings', 'teams'].map((s) => all(s)));
  const items = [
    ...classes.filter((c) => DAYS.includes(c.day)).map((c) => ({
      key: `classes/${c.id}`, summary: `[수업] ${c.name}`, location: c.room || '',
      ...when(addDays(anchor, DAYS.indexOf(c.day)), c.start, c.end), recurrence: [`RRULE:FREQ=WEEKLY;COUNT=${CLASS_WEEKS}`],
    })),
    ...tasks.filter((t) => !t.done && t.due).map((t) => ({ key: `tasks/${t.id}`, summary: `[${t.kind}] ${t.title}`, ...when(t.due) })),
    ...exams.filter((e) => e.date).map((e) => ({ key: `exams/${e.id}`, summary: `[시험] ${e.subject} ${e.title}`, location: e.place || '', ...when(e.date, e.time) })),
    ...meetings.filter((m) => m.date).map((m) => ({ key: `meetings/${m.id}`, summary: `[약속] ${m.title}`, location: m.place || '', ...when(m.date, m.start, m.end) })),
    ...teams.filter((t) => t.due).map((t) => ({ key: `teams/${t.id}`, summary: `[팀플] ${t.name}`, ...when(t.due) })),
  ];
  return Promise.all(items.map(async ({ key, ...item }) => ({
    ...item, id: await eventId(key), status: 'confirmed', extendedProperties: { private: { app: 'campus-life' } },
  })));
}

// 이 앱이 만든 '대학생활' 캘린더를 찾아요. 없으면 만들어요.
async function appCalendar(access) {
  const key = `gcal:${(await eventId(localStorage.getItem('ghint') || 'me')).slice(0, 32)}`;
  const saved = (await all('settings')).find((s) => s.id === key);
  const monday = addDays(today(), -((new Date().getDay() + 6) % 7));
  const anchor = saved && saved.anchor && saved.anchor > addDays(monday, -7 * CLASS_WEEKS) ? saved.anchor : monday;
  let calendarId = saved && saved.calendarId;
  if (calendarId) {
    try { await googleFetch(access, `/calendar/v3/calendars/${encodeURIComponent(calendarId)}`); }
    catch (error) {
      if (error.status !== 404 && error.status !== 410) throw error;
      calendarId = null;
    }
  }
  if (!calendarId) {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    calendarId = (await (await sendJSON(access, 'POST', '/calendar/v3/calendars', { summary: GCAL_NAME, timeZone })).json()).id;
  }
  await put('settings', { id: key, calendarId, anchor });
  return { base: `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`, anchor };
}

async function listEvents(access, base, params) {
  const items = [];
  let pageToken = '';
  for (let page = 0; page < 10; page++) {
    const query = new URLSearchParams({ maxResults: '2500', ...params, ...(pageToken && { pageToken }) });
    const data = await (await googleFetch(access, `${base}?${query}`)).json();
    items.push(...(data.items || []));
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  return items;
}

// '대학생활' 캘린더 안을 앱 일정과 똑같이 맞춰요. 직접 넣은 일정은 건드리지 않아요.
async function calendarSend(access) {
  toast('캘린더에 보내는 중이에요.');
  const { base, anchor } = await appCalendar(access);
  const events = await calendarEvents(anchor);
  const existing = await listEvents(access, base, { showDeleted: 'true' });
  const known = new Set(existing.map((e) => e.id));
  for (const event of events) {
    if (known.has(event.id)) await sendJSON(access, 'PUT', `${base}/${event.id}`, event);
    else await sendJSON(access, 'POST', base, event);
  }
  const current = new Set(events.map((e) => e.id));
  const gone = existing.filter((e) => e.status !== 'cancelled' && !e.recurringEventId && !current.has(e.id) && e.extendedProperties?.private?.app === 'campus-life');
  for (const event of gone) await googleFetch(access, `${base}/${event.id}`, { method: 'DELETE' });
  toast(`Google '${GCAL_NAME}' 캘린더에 ${events.length}건을 맞췄어요.`);
}

/* ---------- 캘린더: Google 일정 가져오기 ---------- */
const googleEvents = () => {
  try { return JSON.parse(localStorage.getItem(gcalKey()) || 'null')?.events || []; } catch { return []; }
};

async function calendarRead(access) {
  const from = addDays(today(), -31);
  const to = addDays(today(), 92);
  const items = await listEvents(access, '/calendar/v3/calendars/primary/events', {
    singleEvents: 'true', orderBy: 'startTime', timeMin: new Date(`${from}T00:00:00`).toISOString(), timeMax: new Date(`${to}T00:00:00`).toISOString(),
  });
  const events = [];
  items.filter((e) => e.status !== 'cancelled' && e.start).forEach((e) => {
    const title = e.summary || '(제목 없음)';
    if (e.start.date) {
      // 여러 날 종일 일정은 날마다 보여 줘요 (최대 31일).
      for (let day = e.start.date, n = 0; n < 31 && (n === 0 || day < e.end.date); day = addDays(day, 1), n++) events.push({ date: day, time: '', title });
    } else {
      const clock = (value) => { const d = new Date(value); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
      events.push({ date: isoDay(new Date(e.start.dateTime)), time: clock(e.start.dateTime), end: e.end?.dateTime ? clock(e.end.dateTime) : '', title });
    }
  });
  localStorage.setItem(gcalKey(), JSON.stringify({ at: Date.now(), events }));
  tab = 'home';
  await render();
  toast(`Google 일정 ${events.length}건을 가져왔어요.`);
}

const GOOGLE_ACTIONS = { 'drive-backup': driveBackup, 'drive-list': driveList, 'cal-send': calendarSend, 'cal-read': calendarRead };

/* ---------- 화면 ---------- */
const GOOGLE_NOTE = '처음이면 Google 계정으로 가입돼요. 적은 내용과 Google 계정 번호·이메일이 서버에 저장되고, 이 앱 운영자는 서버에서 볼 수 있어요.';

function googleLoginButton() {
  if (!googleReady()) return null;
  return [
    el('button', { type: 'button', className: 'wide google', onclick: () => goGoogle('login') }, 'Google로 로그인'),
    el('p', { className: 'sub' }, GOOGLE_NOTE),
  ];
}

async function unlinkGoogle() {
  if (!confirm('Google 계정 연결을 끊을까요? 아이디와 비밀번호로는 계속 로그인할 수 있어요.')) return;
  await api('/api/google/unlink', {});
  localStorage.removeItem('gmail');
  await render();
}

function googleCard() {
  if (!location.protocol.startsWith('http') || !googleReady()) return null;
  const email = localStorage.getItem('gmail');
  const hasPassword = localStorage.getItem('password') !== '0';
  const cached = googleEvents().length;
  return card('Google 연동',
    canSync() && (email
      ? [el('p', {}, `연결된 Google: ${email}`), hasPassword && button('연결 끊기', () => unlinkGoogle().catch(fail))]
      : [el('p', { className: 'sub' }, '연결하면 이 계정에 Google로도 로그인할 수 있어요.'), button('Google 계정 연결', () => goGoogle('link'), 'soft')]),
    el('h3', {}, '드라이브'),
    el('div', { className: 'row' },
      button('드라이브에 백업', () => withGoogle('drive', 'drive-backup'), 'soft'),
      button('백업 불러오기', () => withGoogle('drive', 'drive-list'))),
    driveFiles && driveFiles.map((file) => el('div', { className: 'item' },
      el('div', { className: 'grow' }, file.name),
      button('불러오기', () => driveRestore(file).catch(fail), 'small'))),
    empty('첨부 파일까지 담은 백업을 내 드라이브에 새 파일로 저장해요. 이 앱이 만든 파일만 보여요.'),
    el('h3', {}, '캘린더'),
    el('div', { className: 'row' },
      button('앱 일정 보내기', () => withGoogle('calendar-write', 'cal-send'), 'soft'),
      button('Google 일정 가져오기', () => withGoogle('calendar-read', 'cal-read')),
      cached ? button('가져온 일정 지우기', () => { localStorage.removeItem(gcalKey()); render().catch(fail); }) : null),
    empty(`보내기: 내 Google에 '${GCAL_NAME}' 캘린더를 만들어 수업(16주)·마감·시험·약속을 맞춰요. 앱에서 지운 일정은 그 캘린더에서도 지워져요.`),
    empty('가져오기: 기본 캘린더 일정을 홈 달력에 보여 줘요. 이 기기에만 저장하고 서버에는 올리지 않아요.'));
}
