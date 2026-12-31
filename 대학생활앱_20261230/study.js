'use strict';

// 학업: 시험, 출결, 학점·졸업요건, 팀플, 녹음 정리
const SECTIONS = ['시험', '출결', '학점', '팀플', '녹음'];
let section = '시험';
const POINTS = { 'A+': 4.5, A0: 4.0, 'B+': 3.5, B0: 3.0, 'C+': 2.5, C0: 2.0, 'D+': 1.5, D0: 1.0, F: 0 };
const POINTS43 = { 'A+': 4.3, A0: 4.0, 'B+': 3.3, B0: 3.0, 'C+': 2.3, C0: 2.0, 'D+': 1.3, D0: 1.0, F: 0 };
const KINDS = ['전공', '교양', '기타'];

const dday = (date) => {
  const left = daysLeft(date);
  const tone = left < 0 || left > 7 ? 'badge plain' : left <= URGENT_DAYS ? 'badge hot' : 'badge';
  return el('span', { className: tone }, left < 0 ? '지남' : left === 0 ? 'D-DAY' : `D-${left}`);
};

// 시간표의 과목 이름을 골라 쓸 수 있는 입력칸
async function subjectField(value, required = true) {
  const names = [...new Set((await all('classes')).map((c) => c.name))];
  return [field('과목', 'subject', value, { list: 'subjects', required }),
    el('datalist', { id: 'subjects' }, names.map((n) => el('option', { value: n })))];
}

function row(title, detail, extra, open) {
  return el('div', { className: 'item' },
    el('div', { className: 'grow' }, el('strong', {}, title),
      detail ? el('p', { className: 'sub' }, detail) : null),
    extra, open && button('열기', open));
}

/* ---------- 시험 ---------- */
async function editExam(item = {}) {
  openForm(item.id ? '시험 수정' : '시험 추가', [
    await subjectField(item.subject),
    field('시험 이름', 'title', item.title || '중간고사', { required: true }),
    field('날짜', 'date', item.date, { type: 'date', required: true }),
    field('시간', 'time', item.time, { type: 'time' }),
    field('장소', 'place', item.place),
    field('범위·메모', 'memo', item.memo, { multiline: true }),
  ], async (data) => {
    if (!data.subject || !data.title || !data.date) { toast('과목, 시험 이름, 날짜를 입력해 주세요.'); return false; }
    await put('exams', { ...data, id: item.id || newId() });
  }, item.id && removeButton('exams', item, '이 시험을 삭제할까요?'));
}

const examRow = (e) => row(`${e.subject} ${e.title}`,
  [e.date, e.time, e.place, e.memo].filter(Boolean).join(' · '), dday(e.date), () => editExam(e));

async function sectionExams() {
  const exams = (await all('exams')).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const upcoming = exams.filter((e) => e.date >= today());
  const past = exams.filter((e) => e.date < today()).reverse();
  return [
    upcoming.length ? button('+ 시험 추가', () => editExam(), 'primary wide') : null,
    upcoming.length ? el('section', { className: 'card full' }, el('h2', {}, '다가오는 시험'), upcoming.map(examRow))
      : emptyState('book', '예정된 시험이 없어요', '시험 날짜를 넣으면 D-day로 알려 드려요.', '+ 시험 추가', () => editExam()),
    past.length ? card('', el('details', {}, el('summary', {}, `지난 시험 ${past.length}건`), past.map(examRow))) : null,
  ];
}

/* ---------- 출결 ---------- */
async function editAbsence(item = {}) {
  openForm(item.id ? '출결 수정' : '결석·지각 기록', [
    await subjectField(item.subject),
    field('구분', 'type', item.type || '결석', { options: ['결석', '지각'] }),
    field('날짜', 'date', item.date || today(), { type: 'date', required: true }),
    field('사유·메모', 'memo', item.memo),
  ], async (data) => {
    if (!data.subject || !data.date) { toast('과목과 날짜를 입력해 주세요.'); return false; }
    await put('absences', { ...data, id: item.id || newId() });
  }, item.id && removeButton('absences', item, '이 기록을 삭제할까요?'));
}

async function sectionAttendance() {
  const records = (await all('absences')).sort((a, b) => b.date.localeCompare(a.date));
  const subjects = [...new Set([...(await all('classes')).map((c) => c.name), ...records.map((r) => r.subject)])];
  const count = (subject, type) => records.filter((r) => r.subject === subject && r.type === type).length;
  if (!subjects.length) {
    return [emptyState('calendar', '출결 기록이 없어요', '시간표에 수업을 넣거나 결석·지각을 바로 기록해 보세요.', '+ 결석·지각 기록', () => editAbsence())];
  }
  return [
    button('+ 결석·지각 기록', () => editAbsence(), 'primary wide'),
    el('section', { className: 'card full' }, el('h2', {}, '과목별 횟수'),
      el('div', { className: 'tiles' }, subjects.map((s) => el('div', { className: 'tile' },
        el('strong', {}, s),
        el('span', { className: count(s, '결석') ? 'count alert' : 'count' }, `결석 ${count(s, '결석')}회`),
        el('span', { className: 'sub' }, `지각 ${count(s, '지각')}회`)))),
      empty('결석 허용 횟수는 수업마다 달라요. 강의계획서를 확인하세요.')),
    el('section', { className: 'card full' }, el('h2', {}, '기록'), records.length
      ? records.map((r) => row(r.subject, [r.date, r.type, r.memo].filter(Boolean).join(' · '), null, () => editAbsence(r)))
      : empty('기록이 없어요.')),
  ];
}

/* ---------- 학점·졸업요건 ---------- */
function editGrade(item = {}) {
  openForm(item.id ? '성적 수정' : '성적 추가', [
    field('학기', 'term', item.term || `${today().slice(0, 4)}-1`, { required: true }),
    field('과목', 'subject', item.subject, { required: true }),
    field('학점 수', 'credits', item.credits ?? 3, { type: 'number', min: 0.5, max: 30, step: 0.5, required: true }),
    field('성적', 'grade', item.grade || 'A+', { options: [...Object.keys(POINTS), 'P'] }),
    field('분류', 'kind', item.kind || '전공', { options: KINDS }),
  ], async (data) => {
    const credits = Number(data.credits);
    if (!data.term || !data.subject || !(credits > 0 && credits <= 30)) { toast('학기, 과목, 학점 수를 확인해 주세요.'); return false; }
    await put('grades', { ...data, credits, id: item.id || newId() });
  }, item.id && removeButton('grades', item, '이 성적을 삭제할까요?'));
}

// P는 이수 학점에만, F는 평점에만 넣어요.
function gpa(rows, table) {
  const graded = rows.filter((r) => r.grade in table);
  const credits = graded.reduce((sum, r) => sum + r.credits, 0);
  return credits ? (graded.reduce((sum, r) => sum + table[r.grade] * r.credits, 0) / credits).toFixed(2) : '-';
}
const earned = (rows) => rows.filter((r) => r.grade !== 'F').reduce((sum, r) => sum + r.credits, 0);

async function sectionGrades() {
  const rows = (await all('grades')).sort((a, b) => b.term.localeCompare(a.term) || a.subject.localeCompare(b.subject, 'ko'));
  const goal = (await all('settings')).find((s) => s.id === 'graduation') || { total: 0, major: 0, liberal: 0, scale: '4.5' };
  const table = goal.scale === '4.3' ? POINTS43 : POINTS;
  const ring = (label, have, need) => donut(have, need, percent(Math.min(have, need), need), label,
    need ? `${have} / ${need}학점` : `${have}학점 · 기준 미입력`);
  const terms = [...new Set(rows.map((r) => r.term))];
  const editGoal = () => openForm('졸업 기준', [
    field('전체 졸업 학점', 'total', goal.total || '', { type: 'number', min: 0 }),
    field('전공 학점', 'major', goal.major || '', { type: 'number', min: 0 }),
    field('교양 학점', 'liberal', goal.liberal || '', { type: 'number', min: 0 }),
    field('평점 만점', 'scale', goal.scale, { options: ['4.5', '4.3'] }),
  ], (data) => put('settings', {
    id: 'graduation', total: Number(data.total) || 0, major: Number(data.major) || 0,
    liberal: Number(data.liberal) || 0, scale: data.scale,
  }));
  return [
    summaryCard(
      el('div', { className: 'stats' }, stat(`평점 / ${goal.scale}`, gpa(rows, table)), stat('이수 학점', String(earned(rows))), stat('과목', `${rows.length}개`)),
      el('div', { className: 'rings' },
        ring('전체', earned(rows), goal.total),
        ring('전공', earned(rows.filter((r) => r.kind === '전공')), goal.major),
        ring('교양', earned(rows.filter((r) => r.kind === '교양')), goal.liberal)),
      button('기준 학점·만점 설정', editGoal, 'ghost'),
      el('p', { className: 'note' }, '참고용이에요. 재수강·평점 계산과 졸업요건은 학교 기준을 꼭 확인하세요.')),
    rows.length ? button('+ 성적 추가', () => editGrade(), 'primary wide') : null,
    rows.length ? card('학기별', terms.map((t) => row(t, `${earned(rows.filter((r) => r.term === t))}학점 이수`,
      el('span', { className: 'badge' }, gpa(rows.filter((r) => r.term === t), table))))) : null,
    rows.length ? card('과목', rows.map((r) => row(r.subject, `${r.term} · ${r.credits}학점 · ${r.kind}`,
      el('span', { className: 'badge' }, r.grade), () => editGrade(r))))
      : emptyState('book', '아직 입력한 성적이 없어요', '성적을 넣으면 평점과 이수 학점을 계산해 드려요.', '+ 성적 추가', () => editGrade()),
  ];
}

/* ---------- 팀플 ---------- */
async function editTeam(item = {}) {
  openForm(item.id ? '팀플 수정' : '팀플 추가', [
    field('팀플 이름', 'name', item.name, { required: true }),
    await subjectField(item.subject, false),
    field('마감일', 'due', item.due, { type: 'date' }),
    field('팀원과 역할 (한 줄에 한 명)', 'members', item.members, { multiline: true, placeholder: '가상팀원01 - 자료조사' }),
    field('할 일·메모', 'memo', item.memo, { multiline: true }),
  ], async (data) => {
    if (!data.name) { toast('팀플 이름을 입력해 주세요.'); return false; }
    await put('teams', { ...data, id: item.id || newId() });
  }, item.id && removeButton('teams', item, `'${item.name}' 팀플을 삭제할까요?`));
}

async function sectionTeams() {
  const teams = (await all('teams')).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  if (!teams.length) {
    return [emptyState('users', '등록한 팀플이 없어요', '팀원, 역할, 마감일을 한곳에 정리해 보세요.', '+ 팀플 추가', () => editTeam())];
  }
  return [
    button('+ 팀플 추가', () => editTeam(), 'primary wide'),
    ...teams.map((t) => card(t.name,
      row([t.subject, t.due && `마감 ${t.due}`].filter(Boolean).join(' · '), '', t.due ? dday(t.due) : null, () => editTeam(t)),
      t.members ? el('p', { className: 'pre' }, t.members) : null,
      t.memo ? el('p', { className: 'sub pre' }, t.memo) : null)),
  ];
}

/* ---------- 녹음 정리 (글 붙여넣기) ---------- */
const PARTICLES = /(은|는|이|가|을|를|의|에|에서|으로|로|와|과|도|만|까지|부터)$/;
const STOPWORDS = new Set(['그리고', '그래서', '하지만', '이제', '우리', '여러분', '오늘', '이거', '그거', '있는', '하는', '합니다', '됩니다', '있습니다', '그런', '이런', '때문', '정도', '수업']);

// AI가 아니라 단어를 찾는 간단한 규칙이에요. 외부로 아무것도 보내지 않아요.
function analyze(text) {
  const sentences = text.split(/(?<=[.?!。])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const count = {};
  for (let word of text.match(/[가-힣A-Za-z]{2,}/g) || []) {
    if (word.length > 2) word = word.replace(PARTICLES, '');
    if (word.length >= 2 && !STOPWORDS.has(word)) count[word] = (count[word] || 0) + 1;
  }
  return {
    tasks: sentences.filter((s) => /과제|숙제|제출|레포트|리포트|발표|마감/.test(s)),
    exams: sentences.filter((s) => /시험|중간고사|기말|퀴즈|출제/.test(s)),
    words: Object.entries(count).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 10),
  };
}

async function editLecture(item = {}) {
  const file = el('input', {
    type: 'file', accept: '.txt,text/plain',
    onchange: async () => {
      const picked = file.files[0];
      if (!picked) return;
      if (picked.size > 1024 * 1024) { toast('글 파일은 1MB까지 올릴 수 있어요.'); return; }
      try { dialog.querySelector('textarea[name=text]').value = await readText(picked); } catch (error) { fail(error); }
    },
  });
  openForm(item.id ? '수업 기록 수정' : '수업 기록 추가', [
    await subjectField(item.subject),
    field('날짜', 'date', item.date || today(), { type: 'date', required: true }),
    field('받아쓴 글 붙여넣기', 'text', item.text, { multiline: true, rows: 8 }),
    el('label', {}, '또는 글 파일(.txt) 불러오기', file),
  ], async (data) => {
    if (!data.subject || !data.date || !data.text) { toast('과목, 날짜, 글을 입력해 주세요.'); return false; }
    await put('lectures', { ...data, id: item.id || newId() });
  }, item.id && removeButton('lectures', item, '이 수업 기록을 삭제할까요?'));
}

function lectureCard(lecture) {
  const found = analyze(lecture.text);
  const list = (title, sentences, action) => el('div', {},
    el('p', {}, el('strong', {}, `${title} ${sentences.length}개`)),
    sentences.map((s) => el('div', { className: 'item' }, el('div', { className: 'grow' }, s), action(s))));
  return card(`${lecture.date} ${lecture.subject}`,
    list('과제 언급', found.tasks, (s) => button('과제로', () =>
      editTask({ title: s.slice(0, 60), subject: lecture.subject, memo: s }))),
    list('시험 언급', found.exams, (s) => button('시험으로', () =>
      editExam({ subject: lecture.subject, memo: s }))),
    el('p', { className: 'sub' }, `자주 나온 단어: ${found.words.map(([w, n]) => `${w}(${n})`).join(', ') || '없음'}`),
    el('details', {}, el('summary', {}, '전체 글'), el('p', { className: 'pre' }, lecture.text)),
    el('p', {}, button('수정', () => editLecture(lecture))));
}

async function sectionLectures() {
  const lectures = (await all('lectures')).sort((a, b) => b.date.localeCompare(a.date));
  return [
    el('section', { className: 'card full notice' }, empty('녹음 파일을 직접 글로 바꾸지는 못해요. 휴대폰이나 받아쓰기 앱에서 만든 글을 붙여넣으면 과제·시험 언급과 자주 나온 단어를 찾아요. AI 요약이 아니라 단어 찾기라서 원문도 꼭 확인하세요. 녹음은 교수님 허락을 받고 하세요.')),
    lectures.length ? button('+ 수업 기록 추가', () => editLecture(), 'primary wide') : null,
    ...(lectures.length ? lectures.map(lectureCard)
      : [emptyState('mic', '수업 기록이 없어요', '받아쓴 글을 붙여넣어 보세요.', '+ 수업 기록 추가', () => editLecture())]),
  ];
}

const SECTION_VIEWS = { 시험: sectionExams, 출결: sectionAttendance, 학점: sectionGrades, 팀플: sectionTeams, 녹음: sectionLectures };
async function viewStudy() {
  const body = await SECTION_VIEWS[section]();
  return [
    el('div', { className: 'segmented' }, SECTIONS.map((name) => el('button', {
      type: 'button',
      className: name === section ? 'on' : '',
      'aria-pressed': String(name === section),
      onclick: () => { section = name; render().catch(fail); },
    }, name))),
    ...body,
  ].filter(Boolean);
}
