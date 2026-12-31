'use strict';

// 용돈 관리. 공통 도구(el, write, openForm 등)는 app.js에 있어요.
const CATEGORIES = ['식비', '카페', '교통', '통신', '구독', '교재·학용품', '생활', '여가', '용돈', '알바', '기타'];
let shownMonth = null; // null이면 이번 달

const won = (n) => `${n.toLocaleString('ko-KR')}원`;
const thisMonth = () => today().slice(0, 7);
function addMonth(month, step) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + step, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
// 31일처럼 그 달에 없는 날은 말일로 맞춰요.
function dateInMonth(month, day) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${pad(Math.min(day, new Date(y, m, 0).getDate()))}`;
}
const toAmount = (text) => {
  const n = Number(String(text).replace(/[,\s원]/g, ''));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

// 날짜가 된 고정지출만 한 번씩 넣어요. 지운 내역은 다시 만들지 않아요.
async function applyFixed() {
  const due = [];
  for (const item of await all('fixed')) {
    let month = item.applied ? addMonth(item.applied, 1) : item.from;
    let applied = item.applied;
    const entries = [];
    while (dateInMonth(month, item.day) <= today()) {
      entries.push({
        id: `fix-${item.id}-${month}`, date: dateInMonth(month, item.day), type: '지출',
        amount: item.amount, category: item.category, memo: `${item.name} (고정지출)`,
      });
      applied = month;
      month = addMonth(month, 1);
    }
    if (entries.length) due.push({ item: { ...item, applied }, entries });
  }
  if (!due.length) return;
  await write(['fixed', 'money'], (tx) => due.forEach(({ item, entries }) => {
    tx.objectStore('fixed').put(item);
    entries.forEach((e) => tx.objectStore('money').put(e));
  }), { auto: true });
}

async function monthSummary(month) {
  await applyFixed();
  const rows = (await all('money')).filter((r) => r.date.startsWith(month))
    .sort((a, b) => b.date.localeCompare(a.date));
  const sum = (type) => rows.filter((r) => r.type === type).reduce((total, r) => total + r.amount, 0);
  const income = sum('수입');
  const expense = sum('지출');
  const budget = (await all('settings')).find((s) => s.id === 'budget')?.amount || 0;
  return { rows, income, expense, budget };
}

const remainText = (s) => (s.budget
  ? { label: '예산에서 남은 돈', value: s.budget - s.expense }
  : { label: '수입에서 지출을 뺀 돈 (예산 미설정)', value: s.income - s.expense });

function remainBlock(summary) {
  const { label, value } = remainText(summary);
  return [el('p', { className: 'sub' }, label),
    el('p', { className: value < 0 ? 'big minus' : 'big' }, won(value))];
}

function removeButton(store, item, question) {
  return async () => {
    if (!confirm(question)) return;
    try { await remove(store, item.id); dialog.close(); await render(); } catch (error) { fail(error); }
  };
}

function editMoney(item = {}) {
  openForm(item.id ? '내역 수정' : '내역 추가', [
    field('구분', 'type', item.type || '지출', { options: ['지출', '수입'] }),
    field('날짜', 'date', item.date || today(), { type: 'date', required: true }),
    field('금액 (원)', 'amount', item.amount, { inputMode: 'numeric', required: true }),
    field('카테고리', 'category', item.category || '식비', { options: CATEGORIES }),
    field('메모', 'memo', item.memo),
  ], async (data) => {
    const amount = toAmount(data.amount);
    if (!amount) { toast('금액은 1 이상의 숫자로 입력해 주세요.'); return false; }
    await put('money', { ...data, amount, id: item.id || newId() });
  }, item.id && removeButton('money', item, '이 내역을 삭제할까요?'));
}

function editBudget(budget) {
  openForm('월 예산', [field('한 달 예산 (원, 비우면 사용 안 함)', 'amount', budget || '', { inputMode: 'numeric' })],
    async (data) => {
      const amount = data.amount ? toAmount(data.amount) : 0;
      if (amount === null) { toast('예산은 숫자로 입력해 주세요.'); return false; }
      await put('settings', { id: 'budget', amount });
    });
}

function editFixed(item = {}) {
  openForm(item.id ? '고정지출 수정' : '고정지출 추가', [
    field('이름', 'name', item.name, { required: true, placeholder: '통신비' }),
    field('금액 (원)', 'amount', item.amount, { inputMode: 'numeric', required: true }),
    field('매달 며칠', 'day', item.day || 1, { type: 'number', min: 1, max: 31, required: true }),
    field('카테고리', 'category', item.category || '통신', { options: CATEGORIES }),
    !item.id && field('첫 반영 월', 'from', thisMonth(), { type: 'month', required: true }),
    empty(item.id ? '바꾼 금액은 앞으로 넣는 내역에만 적용돼요.' : '날짜가 되면 지출 내역에 자동으로 들어가요.'),
  ], async (data) => {
    const amount = toAmount(data.amount);
    const day = Number(data.day);
    const from = item.from || data.from;
    if (!data.name || !amount || !Number.isInteger(day) || day < 1 || day > 31 || !/^\d{4}-\d{2}$/.test(from)) {
      toast('이름, 금액, 날짜를 확인해 주세요.'); return false;
    }
    await put('fixed', { id: item.id || newId(), name: data.name, amount, day, category: data.category, from, applied: item.applied || '' });
  }, item.id && removeButton('fixed', item, '고정지출을 삭제할까요? 이미 들어간 내역은 남아요.'));
}

/* ---------- 거래내역 파일(CSV) ---------- */
function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const separator = text.split('\n', 1)[0].includes('\t') ? '\t' : ',';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === separator) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((v) => v.trim())).filter((r) => r.some(Boolean));
}

function parseDate(text) {
  const m = String(text).match(/^(\d{4})\s*[-./년]?\s*(\d{1,2})\s*[-./월]?\s*(\d{1,2})/);
  if (!m) return null;
  const date = `${m[1]}-${pad(Number(m[2]))}-${pad(Number(m[3]))}`;
  return Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[3]) >= 1 && dateInMonth(date.slice(0, 7), Number(m[3])) === date
    ? date : null;
}
const signed = (text) => {
  const n = Number(String(text || '').replace(/[,\s원+]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : 0;
};

const COLUMNS = [
  ['date', '날짜 열', /일시|일자|날짜|거래일/],
  ['amount', '금액 열 (한 칸에 금액)', /^(거래\s*)?금액|이용금액|결제금액/],
  ['out', '출금액 열 (나뉘어 있을 때)', /출금|지출|찾으신/],
  ['in', '입금액 열 (나뉘어 있을 때)', /입금|수입|맡기신/],
  ['type', '입출금 구분 열', /구분|유형/],
  ['memo', '내용 열', /내용|적요|가맹점|메모|받는|거래처/],
];

// 같은 파일을 다시 올려도 두 번 들어가지 않도록 내용으로 번호를 만들어요.
function toEntries(rows, map, unsigned) {
  const seen = {};
  const entries = [];
  let skipped = 0;
  for (const row of rows) {
    const get = (key) => (map[key] === '' ? '' : row[Number(map[key])] || '');
    const date = parseDate(get('date'));
    let value = signed(get('amount'));
    let type = value < 0 ? '지출' : unsigned;
    if (!value && signed(get('out'))) { value = signed(get('out')); type = '지출'; }
    else if (!value && signed(get('in'))) { value = signed(get('in')); type = '수입'; }
    else if (/출금|지출|결제/.test(get('type'))) type = '지출';
    else if (/입금|수입/.test(get('type'))) type = '수입';
    const amount = Math.abs(value);
    if (!date || !amount) { skipped++; continue; }
    const memo = get('memo');
    const key = [date, type, amount, memo].join('|');
    seen[key] = (seen[key] || 0) + 1;
    entries.push({ id: `csv-${key}#${seen[key]}`, date, type, amount, category: '기타', memo });
  }
  return { entries, skipped };
}

async function readText(file) {
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('euc-kr').decode(bytes); } // 은행 파일은 한글 인코딩이 다를 수 있어요.
}

async function importCSV(file) {
  if (file.size > MAX_FILE) { toast('파일은 10MB까지 올릴 수 있어요.'); return; }
  const rows = parseCSV((await readText(file)).replace(/^\uFEFF/, ''));
  // 안내 문구가 위에 있을 수 있어서 '날짜' 같은 제목이 있는 줄을 찾아요.
  const head = rows.findIndex((r) => r.length > 1 && r.some((v) => COLUMNS[0][2].test(v)) && !r.some((v) => parseDate(v)));
  if (head < 0) { toast('날짜 제목이 있는 CSV 파일이 아니에요.'); return; }
  const header = rows[head];
  const body = rows.slice(head + 1);
  const choices = ['', ...header.map((_, i) => String(i))];
  const selects = COLUMNS.map(([key, label, pattern]) => {
    const guess = header.findIndex((h) => pattern.test(h));
    const wrapper = field(label, key, guess < 0 ? '' : String(guess), { options: choices });
    [...wrapper.querySelector('select').options].forEach((o, i) => { o.textContent = i ? header[i - 1] || `${i}번째 열` : '없음'; });
    return wrapper;
  });
  const unsigned = field('부호·구분이 없는 금액은', 'unsigned', '지출', { options: ['지출', '수입'] });
  const preview = el('div', { className: 'card' });
  const box = el('div', {}, selects, unsigned, preview);
  const read = () => {
    const values = Object.fromEntries([...box.querySelectorAll('select')].map((s) => [s.name, s.value]));
    return toEntries(body, values, values.unsigned);
  };
  const draw = () => {
    const { entries, skipped } = read();
    preview.replaceChildren(
      el('p', {}, `읽은 내역 ${entries.length}건 · 건너뛴 줄 ${skipped}건`),
      ...entries.slice(0, 5).map((e) => el('p', { className: 'sub' }, `${e.date} ${e.type} ${won(e.amount)} ${e.memo}`)));
  };
  box.addEventListener('change', draw);
  draw();
  openForm('파일 내용 확인 후 저장', [box], async () => {
    const { entries } = read();
    if (!entries.length) { toast('넣을 내역이 없어요. 열 선택을 확인해 주세요.'); return false; }
    const have = new Set((await all('money')).map((r) => r.id));
    const fresh = entries.filter((e) => !have.has(e.id));
    await write(['money'], (tx) => fresh.forEach((e) => tx.objectStore('money').put(e)));
    shownMonth = fresh.map((e) => e.date.slice(0, 7)).sort().pop() || shownMonth;
    setTimeout(() => toast(`${fresh.length}건 저장, 이미 있던 ${entries.length - fresh.length}건은 건너뜀`), 0);
  });
}

// 저장된 내역으로 최근 6개월 수입·지출 막대를 그려요. 막대를 누르면 그 달로 이동해요.
async function trendCard(month) {
  const rows = await all('money');
  const data = Array.from({ length: 6 }, (_, i) => addMonth(month, i - 5)).map((m) => {
    const sum = (type) => rows.filter((r) => r.type === type && r.date.startsWith(m)).reduce((total, r) => total + r.amount, 0);
    return { month: m, income: sum('수입'), expense: sum('지출') };
  });
  const max = Math.max(...data.flatMap((d) => [d.income, d.expense]));
  if (!max) return null;
  const bar = (value, kind) => el('span', { className: `bar ${kind}`, style: `height:${(value / max) * 100}%` });
  return card('최근 6개월 수입·지출',
    el('div', { className: 'legend' }, el('span', { className: 'in' }, '수입'), el('span', { className: 'out' }, '지출')),
    el('div', { className: 'bars' }, data.map((d) => {
      const text = `${d.month} 수입 ${won(d.income)}, 지출 ${won(d.expense)}`;
      return el('button', {
        type: 'button', className: d.month === month ? 'month on' : 'month', title: text, 'aria-label': text,
        onclick: () => { shownMonth = d.month; render().catch(fail); },
      }, el('span', { className: 'pair' }, bar(d.income, 'in'), bar(d.expense, 'out')), el('span', {}, `${Number(d.month.slice(5))}월`));
    })),
    el('details', {}, el('summary', {}, '표로 보기'), el('table', {},
      el('tr', {}, el('th', {}, '월'), el('th', {}, '수입'), el('th', {}, '지출')),
      data.map((d) => el('tr', {}, el('td', {}, d.month), el('td', {}, won(d.income)), el('td', {}, won(d.expense)))))));
}

async function viewMoney() {
  const month = shownMonth || thisMonth();
  const summary = await monthSummary(month);
  const fixed = (await all('fixed')).sort((a, b) => a.day - b.day);
  const byCategory = {};
  summary.rows.filter((r) => r.type === '지출')
    .forEach((r) => { byCategory[r.category] = (byCategory[r.category] || 0) + r.amount; });
  const move = (step) => { shownMonth = addMonth(month, step); render().catch(fail); };
  const picker = el('input', {
    type: 'file',
    accept: '.csv,.txt,text/csv',
    onchange: async () => {
      try { if (picker.files[0]) await importCSV(picker.files[0]); } catch (error) { fail(error); }
      picker.value = '';
    },
  });
  return [
    el('div', { className: 'monthbar' }, button('◀ 이전 달', () => move(-1), 'small'), el('strong', {}, month), button('다음 달 ▶', () => move(1), 'small')),
    summaryCard(
      donut(summary.expense, summary.budget, percent(summary.expense, summary.budget), '예산 사용',
        summary.budget ? '' : '예산 미설정', summary.budget > 0 && summary.expense > summary.budget),
      el('div', { className: 'remain' }, remainBlock(summary)),
      el('div', { className: 'stats lines' }, stat('수입', won(summary.income)), stat('지출', won(summary.expense)), stat('예산', summary.budget ? won(summary.budget) : '미설정')),
      button('월 예산 설정', () => editBudget(summary.budget), 'ghost')),
    summary.rows.length ? button('+ 수입·지출 입력', () => editMoney(), 'primary wide') : null,
    summary.rows.length ? null : emptyState('wallet', '아직 기록된 지출이 없어요.', '수입·지출을 입력하면 통계가 만들어져요.', '+ 수입·지출 입력', () => editMoney()),
    await trendCard(month),
    Object.keys(byCategory).length ? card('카테고리별 지출',
      Object.entries(byCategory).sort((a, b) => b[1] - a[1]).map(([name, amount]) => el('div', { className: 'category' },
        el('div', { className: 'row between' }, el('span', {}, name), el('strong', {}, won(amount))),
        el('progress', { max: summary.expense, value: amount, 'aria-label': `${name} 비율` })))) : null,
    summary.rows.length ? card('내역', summary.rows.map((r) => el('div', { className: 'item' },
      el('span', { className: 'avatar', 'aria-hidden': 'true' }, r.category[0]),
      el('div', { className: 'grow' }, el('strong', {}, r.memo || r.category),
        el('p', { className: 'sub' }, `${r.date} · ${r.category}`)),
      el('div', { className: 'side' },
        el('span', { className: r.type === '지출' ? 'amount out' : 'amount in' }, `${r.type === '지출' ? '-' : '+'}${won(r.amount)}`),
        button('수정', () => editMoney(r), 'small'))))) : null,
    card('고정지출', fixed.length ? fixed.map((f) => el('div', { className: 'item' },
      el('div', { className: 'grow' }, el('strong', {}, f.name), el('p', { className: 'sub' }, `매달 ${f.day}일 · ${won(f.amount)}`)),
      button('수정', () => editFixed(f), 'small'))) : empty('매달 나가는 돈을 넣어 두면 날짜에 맞춰 자동으로 기록해요.'),
    button('+ 고정지출 추가', () => editFixed(), 'soft')),
    card('거래내역 파일 올리기',
      empty('CSV 파일만 읽어요. 엑셀 파일은 "CSV UTF-8"로 다시 저장해 주세요. 저장하기 전에 내용을 보여 드려요.'),
      el('label', {}, 'CSV 파일 선택', picker)),
  ].filter(Boolean);
}
