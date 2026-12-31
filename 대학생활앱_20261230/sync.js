'use strict';

// 동기화: 바뀐 항목을 'outbox'에 적어 두고 서버와 주고받아요. 첨부 파일(blob)은 보내지 않아요.
let syncTimer;
let syncBusy = false;
let syncAgain = false;
let syncMessage = '';

const token = () => localStorage.getItem('token');
const canSync = () => location.protocol.startsWith('http') && Boolean(token());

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

async function api(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token() && { authorization: `Bearer ${token()}` }) },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || `서버 오류 (${response.status})`), { status: response.status });
  return data;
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

async function syncNow() {
  if (!canSync()) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true;
  let changed = false;
  try {
    let more = true;
    while (more) {
      const { since, batch, changes, left } = await collect();
      const reply = await api('/api/sync', { since, changes });
      changed = (await apply(batch, reply.records, reply.seq)) || changed;
      more = reply.more || left > 0;
    }
    setSyncMessage(`마지막 동기화 ${new Date().toLocaleTimeString('ko-KR')}`);
  } catch (error) {
    console.error(error);
    if (error.status === 401) { localStorage.removeItem('token'); setSyncMessage('다시 로그인해 주세요.'); changed = true; }
    else setSyncMessage(error.status ? error.message : '인터넷 연결이 없어요. 연결되면 다시 맞춰요.');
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

function syncCard() {
  if (!location.protocol.startsWith('http')) {
    return card('동기화', empty('파일로 연 화면은 이 기기에만 저장돼요. 동기화는 인터넷 주소로 열었을 때 돼요.'));
  }
  if (token()) {
    return card('동기화',
      el('p', { id: 'sync-status', className: 'sub' }, syncMessage || '로그인됨'),
      el('div', { className: 'row' },
        button('지금 동기화', () => syncNow().catch(fail)),
        button('로그아웃', () => { localStorage.removeItem('token'); setSyncMessage(''); render().catch(fail); })),
      empty('첨부 파일은 동기화하지 않아요. 로그아웃해도 이 기기에 저장된 내용은 남아요.'));
  }
  const input = el('input', { type: 'password', autocomplete: 'current-password', name: 'password' });
  const form = el('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      try {
        localStorage.setItem('token', (await api('/api/login', { password: input.value })).token);
        toast('로그인했어요.');
        await render();
        await syncNow();
      } catch (error) { toast(error.status ? error.message : '서버에 연결하지 못했어요.'); }
    },
  }, el('label', {}, '동기화 비밀번호', input), el('button', { type: 'submit', className: 'primary' }, '로그인'));
  return card('동기화', empty('로그인하면 컴퓨터와 휴대폰의 내용이 같아져요.'), form);
}

function startSync() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(console.error);
  }
  window.addEventListener('online', scheduleSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(); });
  setInterval(() => { if (!document.hidden) scheduleSync(); }, 30 * 1000);
  scheduleSync();
}
