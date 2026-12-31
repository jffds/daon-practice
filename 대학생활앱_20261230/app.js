'use strict';

// 데이터는 이 브라우저의 IndexedDB에 저장해요. 로그인하면 sync.js가 서버와 맞춰요.
const STAGE1 = ['profile', 'classes', 'tasks', 'materials'];
const STAGE2 = [...STAGE1, 'money', 'fixed', 'settings', 'people', 'meetings'];
const STORES = [...STAGE2, 'exams', 'absences', 'grades', 'teams', 'lectures'];
const DAYS = ['월', '화', '수', '목', '금'];
const MAX_FILE = 10 * 1024 * 1024;
const TITLES = { home: '홈', timetable: '시간표', tasks: '과제·할 일', study: '학업', money: '용돈', people: '사람·약속', me: '내 정보' };
let db;
let tab = 'home';

/* ---------- 저장소 ---------- */
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('campus-life', 4);
    // 없는 저장소만 만들어요. 이미 저장한 데이터는 그대로예요.
    req.onupgradeneeded = () => [...STORES, 'outbox'].filter((s) => !req.result.objectStoreNames.contains(s))
      .forEach((s) => req.result.createObjectStore(s, { keyPath: 'id' }));
    req.onblocked = () => toast('이 앱이 열린 다른 탭을 닫아 주세요.');
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}
// 저장이 실제로 끝난 뒤에만 성공으로 처리해요.
// auto: 앱이 스스로 만든 항목은 사용자가 고친 것보다 뒤로 밀려요.
function write(stores, work, { auto = false } = {}) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...stores, 'outbox'], 'readwrite');
    tx.oncomplete = () => { resolve(); scheduleSync(); };
    tx.onabort = tx.onerror = () => reject(tx.error);
    work(tracked(tx, auto ? 1 : Date.now()));
  });
}
const all = (store) => new Promise((resolve, reject) => {
  const req = db.transaction(store).objectStore(store).getAll();
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const put = (store, value) => write([store], (tx) => tx.objectStore(store).put(value));
const remove = (store, id) => write([store], (tx) => tx.objectStore(store).delete(id));
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- 화면 도구 ---------- */
// 입력한 글자는 항상 텍스트로만 넣어요 (HTML로 해석하지 않음).
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== 'list') node[key] = value; // input.list는 읽기 전용이에요.
    else node.setAttribute(key, value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
const card = (title, ...body) => el('section', { className: 'card' }, title && el('h2', {}, title), ...body);
const empty = (text) => el('p', { className: 'sub' }, text);
const button = (text, onclick, className = '') => el('button', { type: 'button', className, onclick }, text);

let toastTimer;
function toast(message) {
  const box = document.getElementById('toast');
  box.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.textContent = ''), 3000);
}
function fail(error) {
  console.error(error);
  toast('저장하거나 불러오지 못했어요.');
}

function field(label, name, value = '', props = {}) {
  const { options, multiline, ...rest } = props;
  let input;
  if (options) {
    input = el('select', { name }, options.map((o) => el('option', { value: o }, o)));
  } else if (multiline) {
    input = el('textarea', { name, ...rest });
  } else {
    input = el('input', { name, type: 'text', ...rest });
  }
  input.value = value ?? '';
  return el('label', {}, label, input);
}

const dialog = document.getElementById('dialog');
function openForm(title, fields, onSave, onDelete) {
  const form = el('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      for (const key in data) data[key] = data[key].trim();
      try {
        if ((await onSave(data)) === false) return;
        dialog.close();
        toast('저장했어요.');
        await render();
      } catch (error) { fail(error); }
    },
  },
    el('h2', {}, title),
    fields,
    el('div', { className: 'row' },
      el('button', { type: 'submit', className: 'primary' }, '저장'),
      button('닫기', () => dialog.close()),
      onDelete && button('삭제', onDelete, 'danger')));
  dialog.replaceChildren(form);
  dialog.showModal();
}

/* ---------- 날짜 ---------- */
const pad = (n) => String(n).padStart(2, '0');
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function daysLeft(date) {
  const utc = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(date) - utc(today())) / 86400000);
}
const minutes = (time) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
const todayName = () => ['일', '월', '화', '수', '목', '금', '토'][new Date().getDay()];

/* ---------- 시간표 ---------- */
async function editClass(item = {}) {
  openForm(item.id ? '수업 수정' : '수업 추가', [
    field('과목', 'name', item.name, { required: true }),
    field('요일', 'day', item.day || '월', { options: DAYS }),
    field('시작 시간', 'start', item.start || '09:00', { type: 'time', required: true }),
    field('끝 시간', 'end', item.end || '10:00', { type: 'time', required: true }),
    field('강의실', 'room', item.room),
    field('교수님', 'professor', item.professor),
  ], async (data) => {
    if (!data.name) { toast('과목 이름을 입력해 주세요.'); return false; }
    if (data.end <= data.start) { toast('끝 시간은 시작 시간보다 늦어야 해요.'); return false; }
    const clash = (await all('classes')).find((c) => c.id !== item.id && c.day === data.day
      && data.start < c.end && c.start < data.end);
    if (clash) { toast(`'${clash.name}' 수업과 시간이 겹쳐요.`); return false; }
    await put('classes', { ...data, id: item.id || newId() });
  }, item.id && (async () => {
    if (!confirm(`'${item.name}' 수업을 삭제할까요?`)) return;
    try { await remove('classes', item.id); dialog.close(); await render(); } catch (error) { fail(error); }
  }));
}

async function viewTimetable() {
  const classes = await all('classes');
  const first = Math.min(9, ...classes.map((c) => Math.floor(minutes(c.start) / 60)));
  const last = Math.max(18, ...classes.map((c) => Math.ceil(minutes(c.end) / 60)));
  const px = 48; // 1시간 높이
  const height = `height:${(last - first) * px}px`;
  const hours = el('div', { className: 'column', style: height },
    Array.from({ length: last - first }, (_, i) =>
      el('span', { className: 'hour', style: `top:${i * px}px` }, String(first + i))));
  const columns = DAYS.map((day) => el('div', { className: 'column', style: height },
    classes.filter((c) => c.day === day).map((c) => el('button', {
      type: 'button',
      className: 'block',
      style: `top:${(minutes(c.start) / 60 - first) * px}px;height:${((minutes(c.end) - minutes(c.start)) / 60) * px}px`,
      title: `${c.name} ${c.start}~${c.end} ${c.room} ${c.professor}`,
      onclick: () => editClass(c),
    }, el('strong', {}, c.name), el('br'), c.room))));
  return [
    button('+ 수업 추가', () => editClass(), 'primary wide'),
    card('', el('div', { className: 'grid' },
      el('span'), DAYS.map((d) => el('span', { className: 'day' }, d)), hours, columns)),
    empty('수업 칸을 누르면 수정하거나 삭제할 수 있어요.'),
  ];
}

/* ---------- 과제·할 일 ---------- */
const byUrgency = (a, b) => Number(a.done) - Number(b.done)
  || (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99')
  || a.title.localeCompare(b.title, 'ko');

function badge(task) {
  if (task.done) return el('span', { className: 'badge' }, '완료');
  if (!task.due) return el('span', { className: 'badge' }, '기한 없음');
  const left = daysLeft(task.due);
  const text = left < 0 ? `${-left}일 지남` : left === 0 ? 'D-DAY' : `D-${left}`;
  return el('span', { className: left <= 3 ? 'badge hot' : 'badge' }, text);
}

function taskRow(task) {
  const period = [task.start, task.due].some(Boolean) ? `${task.start || ''} ~ ${task.due || ''}` : '';
  const notStarted = !task.done && task.start && task.start > today() ? '시작 전' : '';
  return el('div', { className: task.done ? 'item done' : 'item' },
    el('input', {
      type: 'checkbox',
      checked: task.done,
      'aria-label': `${task.title} 완료`,
      onchange: async (event) => {
        try { await put('tasks', { ...task, done: event.target.checked }); await render(); }
        catch (error) { fail(error); }
      },
    }),
    el('div', { className: 'grow' },
      el('strong', {}, task.title),
      el('p', { className: 'sub' }, [task.kind, task.subject, period, notStarted].filter(Boolean).join(' · '))),
    badge(task),
    button('열기', () => editTask(task)));
}

async function editTask(task = {}) {
  const subjects = [...new Set((await all('classes')).map((c) => c.name))];
  const materials = task.id ? await materialBox(task.id) : empty('자료는 과제를 저장한 뒤 \'열기\'에서 추가해요.');
  openForm(task.id ? '과제·할 일 수정' : '과제·할 일 추가', [
    field('종류', 'kind', task.kind || '과제', { options: ['과제', '할 일'] }),
    field('제목', 'title', task.title, { required: true }),
    field('과목', 'subject', task.subject, { list: 'subjects' }),
    el('datalist', { id: 'subjects' }, subjects.map((s) => el('option', { value: s }))),
    field('시작일', 'start', task.id ? task.start : today(), { type: 'date' }),
    field('마감일', 'due', task.due, { type: 'date' }),
    field('메모', 'memo', task.memo, { multiline: true }),
    materials,
  ], async (data) => {
    if (!data.title) { toast('제목을 입력해 주세요.'); return false; }
    if (data.start && data.due && data.due < data.start) { toast('마감일이 시작일보다 빨라요.'); return false; }
    await put('tasks', { ...data, id: task.id || newId(), done: task.done || false });
  }, task.id && (async () => {
    if (!confirm(`'${task.title}'을(를) 삭제할까요? 첨부한 자료도 함께 삭제돼요.`)) return;
    try {
      const mine = (await all('materials')).filter((m) => m.taskId === task.id);
      await write(['tasks', 'materials'], (tx) => {
        tx.objectStore('tasks').delete(task.id);
        mine.forEach((m) => tx.objectStore('materials').delete(m.id));
      });
      dialog.close();
      await render();
    } catch (error) { fail(error); }
  }));
}

// 자료는 '저장' 버튼과 상관없이 추가하는 즉시 저장돼요.
async function materialBox(taskId) {
  const box = el('section', { className: 'card' });
  const url = el('input', { type: 'url', placeholder: 'https://...', 'aria-label': '링크 주소' });
  async function addLink() {
    const value = url.value.trim();
    if (!/^https?:\/\/\S+$/i.test(value)) { toast('http:// 또는 https:// 로 시작하는 주소를 입력해 주세요.'); return; }
    try {
      await put('materials', { id: newId(), taskId, type: 'link', name: value, url: value });
      url.value = '';
      await draw();
    } catch (error) { fail(error); }
  }
  url.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); addLink(); }
  });
  const file = el('input', {
    type: 'file',
    'aria-label': '파일 추가',
    onchange: async () => {
      const picked = file.files[0];
      if (!picked) return;
      if (picked.size > MAX_FILE) { toast('파일은 10MB까지 넣을 수 있어요.'); file.value = ''; return; }
      try {
        await put('materials', { id: newId(), taskId, type: 'file', name: picked.name, blob: picked });
        file.value = '';
        await draw();
      } catch (error) { fail(error); }
    },
  });
  const list = el('div');
  async function draw() {
    const items = (await all('materials')).filter((m) => m.taskId === taskId);
    list.replaceChildren(...(items.length ? items.map((m) => el('div', { className: 'item' },
      el('div', { className: 'grow' }, m.type === 'link'
        ? el('a', { href: m.url, target: '_blank', rel: 'noopener noreferrer' }, m.name)
        : el('a', { href: '#', onclick: (e) => { e.preventDefault(); download(m.blob, m.name); } }, m.name)),
      button('삭제', async () => {
        if (!confirm(`'${m.name}' 자료를 삭제할까요?`)) return;
        try { await remove('materials', m.id); await draw(); } catch (error) { fail(error); }
      }, 'danger'))) : [empty('아직 자료가 없어요.')]));
  }
  box.append(el('h2', {}, '자료 (추가하면 바로 저장)'), list,
    el('div', { className: 'row' }, url, button('링크 추가', addLink)),
    el('label', {}, '파일 (10MB까지)', file));
  await draw();
  return box;
}

async function viewTasks() {
  const tasks = (await all('tasks')).sort(byUrgency);
  return [
    button('+ 과제·할 일 추가', () => editTask(), 'primary wide'),
    card('급한 순', tasks.length ? tasks.map(taskRow) : empty('등록한 과제나 할 일이 없어요.')),
  ];
}

/* ---------- 홈 ---------- */
async function viewHome() {
  const day = todayName();
  const classes = (await all('classes')).filter((c) => c.day === day).sort((a, b) => a.start.localeCompare(b.start));
  const tasks = (await all('tasks')).filter((t) => !t.done).sort(byUrgency);
  const urgent = tasks.filter((t) => t.kind === '과제' && t.due && daysLeft(t.due) <= 7);
  const todos = tasks.filter((t) => t.kind === '할 일' && (!t.start || t.start <= today()));
  const meetings = await all('meetings');
  const everyClass = await all('classes');
  const todayMeetings = meetings.filter((m) => m.date === today()).sort((a, b) => a.start.localeCompare(b.start));
  const money = await monthSummary(thisMonth());
  const exams = (await all('exams')).filter((e) => e.date >= today() && daysLeft(e.date) <= 14)
    .sort((a, b) => a.date.localeCompare(b.date));
  const teams = (await all('teams')).filter((t) => t.due && daysLeft(t.due) >= 0 && daysLeft(t.due) <= 7);
  return [
    location.protocol.startsWith('http') && !token()
      && card('동기화', empty('내 정보 탭에서 로그인하면 다른 기기와 내용이 같아져요.')),
    card('이번 달 남은 용돈', remainBlock(money)),
    card('오늘 수업', classes.length ? classes.map((c) => el('div', { className: 'item' },
      el('span', { className: 'badge' }, c.start),
      el('div', { className: 'grow' }, el('strong', {}, c.name),
        el('p', { className: 'sub' }, [`~${c.end}`, c.room, c.professor].filter(Boolean).join(' · ')))))
      : empty('오늘은 등록된 수업이 없어요.')),
    card('마감 임박 과제 (7일 이내·지난 것)', urgent.length ? urgent.map(taskRow) : empty('급한 과제가 없어요.')),
    card('오늘 할 일', todos.length ? todos.map(taskRow) : empty('오늘 할 일이 없어요.')),
    card('다가오는 시험 (14일 이내)', exams.length ? exams.map(examRow) : empty('2주 안에 시험이 없어요.')),
    teams.length ? card('팀플 마감 (7일 이내)', teams.map((t) => row(t.name, t.due, dday(t.due), () => editTeam(t)))) : null,
    card('오늘 약속', todayMeetings.length ? todayMeetings.map((m) => meetingRow(m, everyClass, meetings)) : empty('오늘 약속이 없어요.')),
  ].filter(Boolean);
}

/* ---------- 내 정보 ---------- */
const PROFILE = [
  ['name', '이름'], ['age', '나이', { type: 'number', min: 1, max: 120 }], ['studentNo', '학번'],
  ['school', '대학교'], ['major', '학과'], ['location', '학교 위치'], ['about', '학과 설명', { multiline: true }],
];

async function viewMe() {
  const profile = (await all('profile'))[0] || {};
  const picker = el('input', {
    type: 'file',
    accept: '.json,application/json',
    onchange: async () => {
      if (picker.files[0]) await importBackup(picker.files[0]);
      picker.value = '';
    },
  });
  return [
    card('프로필',
      PROFILE.map(([key, label]) => el('div', { className: 'item' },
        el('div', { className: 'grow' }, el('p', { className: 'sub' }, label), profile[key] || '미입력'))),
      button('프로필 수정', () => openForm('프로필 수정',
        PROFILE.map(([key, label, props]) => field(label, key, profile[key], props)),
        (data) => put('profile', { ...data, id: 'me' })), 'primary')),
    syncCard(),
    alertCard(),
    card('백업',
      empty('가끔 백업 파일을 내보내 두세요. 백업 파일에는 개인정보가 들어 있으니 다른 사람에게 보내지 마세요.'),
      el('p', {}, button('백업 내보내기', exportBackup)),
      el('label', {}, '백업 불러오기 (지금 데이터는 백업 내용으로 바뀌어요)', picker)),
  ];
}

/* ---------- 백업 ---------- */
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const toDataURL = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function makeBackup() {
  const data = {};
  for (const store of STORES) data[store] = await all(store);
  data.materials = await Promise.all(data.materials.map(async ({ blob, ...m }) =>
    (blob ? { ...m, data: await toDataURL(blob) } : m)));
  return JSON.stringify({ app: 'campus-life', version: 3, data });
}
async function exportBackup() {
  try {
    download(new Blob([await makeBackup()], { type: 'application/json' }), `대학생활_백업_${today()}.json`);
    toast('백업 파일을 내려받기 시작했어요.');
  } catch (error) { fail(error); }
}

// 파일 전체를 먼저 검사하고, 문제가 없을 때만 한 번에 바꿔요.
async function readBackup(text) {
  const backup = JSON.parse(text);
  if (backup.app !== 'campus-life' || ![1, 2, 3].includes(backup.version)) throw new Error('다른 형식');
  const need = { profile: [], classes: ['name', 'day', 'start', 'end'], tasks: ['title', 'kind'], materials: ['taskId', 'type', 'name'],
    money: ['date', 'type', 'category', 'memo'], fixed: ['name', 'category', 'from', 'applied'], settings: [],
    people: ['name', 'group', 'phone', 'email', 'birthday', 'memo'], meetings: ['title', 'date', 'start', 'end', 'place', 'who'],
    exams: ['subject', 'title', 'date', 'time', 'place', 'memo'], absences: ['subject', 'type', 'date', 'memo'],
    grades: ['term', 'subject', 'grade', 'kind'], teams: ['name', 'subject', 'due', 'members', 'memo'],
    lectures: ['subject', 'date', 'text'] };
  const numbers = { money: ['amount'], fixed: ['amount', 'day'], grades: ['credits'] };
  const data = {};
  // 예전 백업에는 그때 있던 항목만 있어요.
  for (const store of [STAGE1, STAGE2, STORES][backup.version - 1]) {
    const rows = backup.data[store];
    const ok = Array.isArray(rows) && rows.every((r) => r && typeof r.id === 'string'
      && need[store].every((k) => typeof r[k] === 'string')
      && (numbers[store] || []).every((k) => Number.isFinite(r[k]) && r[k] >= 0)
      && (store !== 'settings' || ['amount', 'total', 'major', 'liberal'].every((k) => r[k] === undefined || Number.isFinite(r[k]))));
    if (!ok) throw new Error('내용이 잘못됨');
    data[store] = rows;
  }
  data.materials = await Promise.all(data.materials.map(async ({ data: encoded, ...m }) => {
    if (m.type === 'link' && /^https?:\/\//i.test(m.url)) return m;
    if (m.type === 'file' && /^data:/.test(encoded)) return { ...m, blob: await (await fetch(encoded)).blob() };
    throw new Error('자료가 잘못됨');
  }));
  return data;
}
async function importBackup(file) {
  let data;
  try { data = await readBackup(await file.text()); }
  catch (error) { console.error(error); toast('이 앱의 백업 파일이 아니거나 손상됐어요. 바꾼 것은 없어요.'); return; }
  const stores = Object.keys(data); // 백업에 없는 항목은 건드리지 않아요.
  const question = stores.length === STORES.length
    ? '지금 저장된 데이터를 모두 백업 파일 내용으로 바꿀까요?'
    : '예전 백업이에요. 백업에 들어 있는 항목만 바꾸고, 나중에 추가된 기능의 데이터는 그대로 둘까요?';
  const warning = token() ? '\n\n로그인 중이라 다른 기기에서도 바뀌고, 백업에 없는 항목은 지워져요.' : '';
  if (!confirm(question + warning)) return;
  try {
    await write(stores, (tx) => stores.forEach((store) => {
      const target = tx.objectStore(store);
      target.clear();
      data[store].forEach((row) => target.put(row));
    }));
    toast('백업을 불러왔어요.');
    await render();
  } catch (error) { fail(error); }
}

/* ---------- 시작 ---------- */
const VIEWS = { home: viewHome, timetable: viewTimetable, tasks: viewTasks, study: viewStudy, money: viewMoney, people: viewPeople, me: viewMe };
async function render() {
  const current = tab;
  const content = await VIEWS[current]();
  if (current !== tab) return; // 그사이 다른 탭을 눌렀으면 그리지 않아요.
  document.getElementById('view').replaceChildren(...content);
  document.getElementById('page-title').textContent = TITLES[current];
  document.getElementById('today-label').textContent = `${today()} (${todayName()})`;
  document.querySelectorAll('nav button').forEach((b) => {
    if (b.dataset.tab === current) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
}
document.querySelectorAll('nav button').forEach((b) =>
  b.addEventListener('click', () => { tab = b.dataset.tab; render().catch(fail); }));
openDB().then(async (opened) => {
  db = opened;
  await render();
  startSync();
  await notifyDue();
  setInterval(() => notifyDue().catch(console.error), 10 * 60 * 1000);
}).catch(fail);
