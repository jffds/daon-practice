'use strict';

// 계정과 동기화: 바뀐 항목을 'outbox'에 적어 두고 서버와 주고받아요. 첨부 파일(blob)은 보내지 않아요.
let syncTimer;
let syncBusy = false;
let syncAgain = false;
let syncMessage = '';
let authMode = 'login';

const token = () => localStorage.getItem('token');
const account = () => localStorage.getItem('account'); // 로그인한 계정 번호
// 계정이 생기기 전의 로그인 표시는 더 쓸 수 없어요.
if (token() && !account()) {
  localStorage.removeItem('token');
  localStorage.setItem('oldLogin', '1');
}
const pageAccount = account(); // 이 화면을 열 때의 계정
const canSync = () => location.protocol.startsWith('http') && Boolean(token() && account());

// 계정마다 이 기기의 저장 공간을 따로 써요. guestDb는 로그인하지 않았을 때 쓰는 공간이에요.
const guestDb = () => localStorage.getItem('guestDb') || 'campus-life';
function dbName() {
  const id = account();
  return id ? localStorage.getItem(`db:${id}`) || `campus-life-${id}` : guestDb();
}
// 다른 탭에서 계정이 바뀌었으면 새로 열어요. 한 계정의 내용이 다른 계정으로 올라가면 안 돼요.
function accountChanged() {
  if (account() === pageAccount) return false;
  location.reload();
  return true;
}

// write()가 쓰는 저장 도구. 데이터와 '바뀜 표시'를 같은 트랜잭션에 저장해요.
function tracked(tx, time) {
  const box = tx.objectStore('outbox');
  const written = new Set();
  const note = (store, key, deleted) => box.put({ id: `${store}/${key}`, store, key, time, deleted });
  return {
    objectStore(store) {
      const target = tx.objectStore(store);
      return {
        put(value) {
          target.put(value);
          written.add(`${store}/${value.id}`);
          if (!value.blob) note(store, value.id, false);
        },
        delete(id) { target.delete(id); note(store, id, true); },
        clear() {
          const keys = target.getAllKeys();
          keys.onsuccess = () => keys.result.filter((k) => !written.has(`${store}/${k}`)).forEach((k) => note(store, k, true));
          target.clear();
        },
      };
    },
  };
}

const result = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function api(path, body, session = token()) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(session && { authorization: `Bearer ${session}` }) },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || `서버 오류 (${response.status})`), { status: response.status });
  return data;
}

// 비밀번호는 서버로 보내지 않고, 비밀번호로 만든 열쇠만 보내요.
async function deriveKey(username, password) {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(`campus-life:${username}`), iterations: 600000 }, material, 256,
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function collect() {
  const tx = db.transaction([...STORES, 'outbox']);
  const entries = await result(tx.objectStore('outbox').getAll());
  const since = entries.find((e) => e.id === '_seq')?.seq || 0;
  const pending = entries.filter((e) => e.id !== '_seq');
  const batch = pending.slice(0, 40);
  const values = await Promise.all(batch.map((e) => result(tx.objectStore(e.store).get(e.key))));
  const changes = batch.map((e, i) => (e.deleted || !values[i]
    ? { store: e.store, id: e.key, time: e.time, deleted: true }
    : { store: e.store, id: e.key, time: e.time, deleted: false, data: JSON.stringify(values[i]) }));
  return { since, batch, changes, left: pending.length - batch.length };
}

// 서버에서 받은 내용을 저장해요. 그사이 이 기기에서 더 나중에 고친 항목은 건드리지 않아요.
function apply(sent, records, seq) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...STORES, 'outbox'], 'readwrite');
    let changed = false;
    tx.oncomplete = () => resolve(changed);
    tx.onabort = tx.onerror = () => reject(tx.error);
    const box = tx.objectStore('outbox');
    const read = box.getAll();
    read.onsuccess = () => {
      const pending = new Map(read.result.map((e) => [e.id, e]));
      sent.forEach((e) => {
        const now = pending.get(e.id);
        if (now && now.time === e.time && now.deleted === e.deleted) { box.delete(e.id); pending.delete(e.id); }
      });
      records.forEach((r) => {
        if (!STORES.includes(r.store)) return;
        const key = `${r.store}/${r.id}`;
        const local = pending.get(key);
        if (local && local.time > r.time) return;
        if (local) box.delete(key);
        const target = tx.objectStore(r.store);
        const old = target.get(r.id);
        old.onsuccess = () => {
          if (r.deleted) {
            if (old.result) { changed = true; target.delete(r.id); }
          } else if (JSON.stringify(old.result) !== r.data) {
            changed = true;
            target.put(JSON.parse(r.data));
          }
        };
      });
      box.put({ id: '_seq', seq });
    };
  });
}

// 이 저장 공간을 계정에 처음 연결할 때는 이미 있던 항목도 올려요.
// 시각을 1로 적어서, 서버에 같은 항목이 있으면 서버 내용이 남아요.
function queueAll() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...STORES, 'outbox'], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
    const box = tx.objectStore('outbox');
    box.delete('_seq');
    STORES.forEach((store) => {
      const read = tx.objectStore(store).getAll();
      read.onsuccess = () => read.result.filter((value) => !value.blob).forEach((value) => {
        const id = `${store}/${value.id}`;
        const pending = box.get(id);
        pending.onsuccess = () => { if (!pending.result) box.put({ id, store, key: value.id, time: 1, deleted: false }); };
      });
    });
  });
}

async function linkAccount() {
  const mark = `linked:${dbName()}`;
  if (localStorage.getItem(mark) === account()) return;
  await queueAll();
  localStorage.setItem(mark, account());
}

async function syncNow() {
  if (accountChanged() || !canSync()) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true;
  const session = token();
  let changed = false;
  try {
    await linkAccount();
    let more = true;
    while (more) {
      const { since, batch, changes, left } = await collect();
      const reply = await api('/api/sync', { since, changes }, session);
      changed = (await apply(batch, reply.records, reply.seq)) || changed;
      more = reply.more || left > 0;
    }
    setSyncMessage(`마지막 동기화 ${new Date().toLocaleTimeString('ko-KR')}`);
  } catch (error) {
    console.error(error);
    if (error.status === 401) {
      if (token() === session) localStorage.removeItem('token');
      setSyncMessage('다시 로그인해 주세요.');
      changed = true;
    } else setSyncMessage(error.status ? error.message : '인터넷 연결이 없어요. 연결되면 다시 맞춰요.');
  } finally {
    syncBusy = false;
  }
  if (changed && !dialog.open) await render();
  if (syncAgain) { syncAgain = false; scheduleSync(); }
}

function scheduleSync() {
  if (!canSync()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow().catch(console.error), 500);
}

function setSyncMessage(message) {
  syncMessage = message;
  const node = document.getElementById('sync-status');
  if (node) node.textContent = message;
}

// 그 이름의 저장 공간에 적어 둔 내용이 있는지 봐요.
function hasData(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const found = req.result;
      const stores = STORES.filter((s) => found.objectStoreNames.contains(s));
      if (!stores.length) { found.close(); resolve(false); return; }
      const tx = found.transaction(stores);
      const counts = stores.map((s) => tx.objectStore(s).count());
      tx.oncomplete = () => { found.close(); resolve(counts.some((c) => c.result > 0)); };
    };
  });
}

async function enter(reply, username) {
  const { id, token: session } = reply;
  // 로그인 없이 적어 둔 내용이 있으면, 이 계정 것인지 먼저 물어봐요.
  if (!account() && !localStorage.getItem(`db:${id}`)) {
    const mine = await hasData(guestDb())
      && confirm(`지금 이 기기에 적혀 있는 내용을 '${username}' 계정에 합칠까요?\n\n다른 사람이 적은 내용이라면 '취소'를 누르세요.`);
    localStorage.setItem(`db:${id}`, mine ? guestDb() : `campus-life-${id}`);
    if (mine) localStorage.setItem('guestDb', `campus-life-after-${id}`);
  }
  localStorage.setItem('token', session);
  localStorage.setItem('username', username);
  localStorage.setItem('account', id);
  localStorage.setItem('password', reply.password === false ? '0' : '1');
  if (reply.google) localStorage.setItem('gmail', reply.google);
  else localStorage.removeItem('gmail');
  localStorage.removeItem('oldLogin');
  location.reload();
}

function forgetLogin() {
  ['token', 'account', 'username', 'password', 'gmail', 'ghint'].forEach((key) => localStorage.removeItem(key));
  forgetGoogleTokens();
}

async function signOut() {
  await syncNow().catch(console.error); // 남은 변경을 먼저 올려요.
  if (token()) await api('/api/logout', {}).catch(console.error);
  forgetLogin();
  location.reload();
}

// answer: 비밀번호. Google로만 가입한 계정은 '탈퇴'라고 적은 글자예요.
async function deleteAccount(answer) {
  if (!confirm('탈퇴하면 서버에 있는 이 계정의 자료가 지워지고 되돌릴 수 없어요.\n이 기기에 저장된 내용은 남아요. 탈퇴할까요?')) return;
  await api('/api/delete-account', localStorage.getItem('password') === '0'
    ? { confirm: answer.trim() }
    : { key: await deriveKey(localStorage.getItem('username'), answer) });
  localStorage.removeItem(`gcal:${dbName()}`);
  const id = account();
  const name = dbName();
  // 이 기기의 내용은 지우지 않고, 로그인 없이 쓰는 내용으로 돌려놓아요.
  if (!(await hasData(guestDb()))) localStorage.setItem('guestDb', name);
  localStorage.removeItem(`db:${id}`);
  localStorage.removeItem(`linked:${name}`);
  forgetLogin();
  location.reload();
}

// 서버에 다녀오는 동안 버튼을 잠그고, 실패하면 이유를 알려 줘요.
function serverForm(label, fields, action, className = 'primary') {
  const submit = el('button', { type: 'submit', className }, label);
  return el('form', {
    className: 'auth',
    onsubmit: async (event) => {
      event.preventDefault();
      submit.disabled = true;
      submit.textContent = '확인 중이에요…';
      try {
        await action();
      } catch (error) {
        console.error(error);
        toast(error.status ? error.message : '서버에 연결하지 못했어요.');
      }
      submit.disabled = false;
      submit.textContent = label;
    },
  }, fields, submit);
}

function authForms() {
  const signup = authMode === 'signup';
  const username = el('input', { name: 'username', autocomplete: 'username', autocapitalize: 'none', required: true, maxLength: 20 });
  const password = el('input', { type: 'password', name: 'password', autocomplete: signup ? 'new-password' : 'current-password', required: true });
  const again = el('input', { type: 'password', name: 'again', autocomplete: 'new-password' });
  const agree = el('input', { type: 'checkbox', name: 'agree' });
  const old = el('input', { type: 'password', name: 'oldPassword', autocomplete: 'off' });
  const wasOld = localStorage.getItem('oldLogin') === '1';
  const tab_ = (mode, text) => el('button', {
    type: 'button',
    className: authMode === mode ? 'on' : '',
    'aria-pressed': String(authMode === mode),
    onclick: () => { authMode = mode; render().catch(fail); },
  }, text);

  const form = serverForm(signup ? '가입하기' : '로그인', [
    el('label', {}, signup ? '아이디 (영어 소문자·숫자·_ 4~20자)' : '아이디', username),
    el('label', {}, signup ? '비밀번호 (8자 이상)' : '비밀번호', password),
    signup && [
      el('label', {}, '비밀번호 한 번 더', again),
      el('p', { className: 'sub' }, '가입하면 적은 일정·과제·용돈·사람 기록 등이 서버에 저장돼요(첨부 파일 제외). 다른 사용자는 볼 수 없지만 이 앱 운영자는 서버에서 볼 수 있어요. 비밀번호는 찾을 수 없고, 탈퇴하면 서버 자료가 지워져요.'),
      el('label', { className: 'check' }, agree, '위 내용을 확인했어요'),
      el('details', { open: wasOld },
        el('summary', {}, '예전에 동기화 비밀번호를 쓰던 분'),
        el('label', {}, '예전 동기화 비밀번호 (서버의 예전 자료를 이 계정으로 가져와요)', old)),
    ],
  ], async () => {
    const name = username.value.trim().toLowerCase();
    if (!/^[a-z0-9_]{4,20}$/.test(name)) { toast('아이디는 영어 소문자·숫자·_ 4~20자예요.'); return; }
    if (signup) {
      if (password.value.length < 8) { toast('비밀번호는 8자 이상이어야 해요.'); return; }
      if (password.value !== again.value) { toast('비밀번호 두 칸이 서로 달라요.'); return; }
      if (!agree.checked) { toast('안내를 확인하고 체크해 주세요.'); return; }
    }
    const key = await deriveKey(name, password.value);
    const reply = await api(signup ? '/api/signup' : '/api/login',
      { username: name, key, ...(signup && old.value && { oldPassword: old.value }) }, null);
    await enter(reply, name);
  });
  return [el('div', { className: 'segmented' }, tab_('login', '로그인'), tab_('signup', '회원가입')), form, googleLoginButton()];
}

function syncCard() {
  if (!location.protocol.startsWith('http')) {
    return card('계정', empty('파일로 연 화면은 이 기기에만 저장돼요. 로그인과 동기화는 인터넷 주소로 열었을 때 돼요.'));
  }
  if (canSync()) {
    const hasPassword = localStorage.getItem('password') !== '0';
    const password = el('input', hasPassword
      ? { type: 'password', name: 'password', autocomplete: 'current-password', required: true }
      : { name: 'confirm', autocomplete: 'off', required: true, placeholder: '탈퇴' });
    return card('계정',
      el('p', {}, `${localStorage.getItem('username')} 님으로 로그인했어요.`),
      el('p', { id: 'sync-status', className: 'sub' }, syncMessage || '동기화를 기다리는 중이에요.'),
      el('div', { className: 'row' },
        button('지금 동기화', () => syncNow().catch(fail)),
        button('로그아웃', () => signOut().catch(fail))),
      empty('첨부 파일은 동기화하지 않아요. 로그아웃하면 이 계정의 내용은 화면에서 숨겨지고, 다시 로그인하면 보여요.'),
      el('details', {},
        el('summary', {}, '탈퇴'),
        serverForm('탈퇴하기', el('label', {}, hasPassword ? '확인을 위해 비밀번호를 넣어 주세요' : "확인을 위해 '탈퇴'라고 적어 주세요", password), () => deleteAccount(password.value), 'danger')));
  }
  if (account()) {
    return card('계정', empty('로그인 시간이 끝났어요. 다시 로그인해 주세요.'), authForms(),
      button('로그아웃', () => signOut().catch(fail)));
  }
  return card('계정',
    empty(localStorage.getItem('oldLogin') === '1'
      ? '로그인 방식이 바뀌었어요. 회원가입에서 예전 동기화 비밀번호를 넣으면 예전 자료를 가져올 수 있어요.'
      : '로그인 없이도 쓸 수 있어요. 가입하면 컴퓨터와 휴대폰의 내용이 같아져요.'),
    authForms());
}

function startSync() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(console.error);
  }
  window.addEventListener('online', scheduleSync);
  window.addEventListener('storage', (event) => { if (event.key === 'account') accountChanged(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(); });
  setInterval(() => { if (!document.hidden) scheduleSync(); }, 30 * 1000);
  scheduleSync();
}
