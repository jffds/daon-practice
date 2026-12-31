'use strict';

// 사람 관리와 약속
const GROUPS = ['친구', '선배', '교수님', '기타'];
let groupFilter = '전체';
let search = '';

function birthdayLeft(birthday) {
  const [, m, d] = birthday.split('-').map(Number);
  const year = Number(today().slice(0, 4));
  let next = dateInMonth(`${year}-${pad(m)}`, d);
  if (next < today()) next = dateInMonth(`${year + 1}-${pad(m)}`, d);
  return daysLeft(next);
}

function editPerson(item = {}) {
  openForm(item.id ? '사람 수정' : '사람 추가', [
    field('이름', 'name', item.name, { required: true }),
    field('분류', 'group', item.group || '친구', { options: GROUPS }),
    field('전화번호', 'phone', item.phone, { type: 'tel' }),
    field('이메일', 'email', item.email, { type: 'email' }),
    field('생일', 'birthday', item.birthday, { type: 'date' }),
    field('메모', 'memo', item.memo, { multiline: true }),
  ], async (data) => {
    if (!data.name) { toast('이름을 입력해 주세요.'); return false; }
    await put('people', { ...data, id: item.id || newId() });
  }, item.id && removeButton('people', item, `'${item.name}' 정보를 삭제할까요?`));
}

// 같은 날짜의 수업(요일 기준)과 다른 약속 중 시간이 겹치는 것을 찾아요.
function clashes(meeting, classes, meetings) {
  const [y, m, d] = meeting.date.split('-').map(Number);
  const day = ['일', '월', '화', '수', '목', '금', '토'][new Date(y, m - 1, d).getDay()];
  const end = meeting.end || meeting.start;
  const hit = (start, stop) => (meeting.start < stop && start < end) || meeting.start === start;
  return [
    ...classes.filter((c) => c.day === day && hit(c.start, c.end)).map((c) => `수업 '${c.name}'`),
    ...meetings.filter((o) => o.id !== meeting.id && o.date === meeting.date && hit(o.start, o.end || o.start))
      .map((o) => `약속 '${o.title}'`),
  ];
}

async function editMeeting(item = {}) {
  const people = await all('people');
  openForm(item.id ? '약속 수정' : '약속 추가', [
    field('약속 내용', 'title', item.title, { required: true }),
    field('날짜', 'date', item.date || today(), { type: 'date', required: true }),
    field('시작 시간', 'start', item.start || '12:00', { type: 'time', required: true }),
    field('끝 시간 (선택)', 'end', item.end, { type: 'time' }),
    field('장소', 'place', item.place),
    field('만나는 사람', 'who', item.who, { list: 'names' }),
    el('datalist', { id: 'names' }, people.map((p) => el('option', { value: p.name }))),
  ], async (data) => {
    if (!data.title) { toast('약속 내용을 입력해 주세요.'); return false; }
    if (data.end && data.end <= data.start) { toast('끝 시간은 시작 시간보다 늦어야 해요.'); return false; }
    const meeting = { ...data, id: item.id || newId() };
    const found = clashes(meeting, await all('classes'), await all('meetings'));
    // 겹쳐도 알려 주고, 원하면 저장할 수 있어요.
    if (found.length && !confirm(`${found.join(', ')}와(과) 시간이 겹쳐요. 그래도 저장할까요?`)) return false;
    await put('meetings', meeting);
  }, item.id && removeButton('meetings', item, `'${item.title}' 약속을 삭제할까요?`));
}

function meetingRow(meeting, classes, meetings) {
  const found = clashes(meeting, classes, meetings);
  return el('div', { className: 'item' },
    el('div', { className: 'grow' }, el('strong', {}, meeting.title),
      el('p', { className: 'sub' }, [`${meeting.date} ${meeting.start}${meeting.end ? `~${meeting.end}` : ''}`, meeting.place, meeting.who].filter(Boolean).join(' · ')),
      found.length ? el('p', { className: 'sub minus' }, `겹침: ${found.join(', ')}`) : null),
    button('열기', () => editMeeting(meeting)));
}

async function viewPeople() {
  const classes = await all('classes');
  const meetings = (await all('meetings')).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const people = (await all('people')).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const upcoming = meetings.filter((m) => m.date >= today());
  const past = meetings.filter((m) => m.date < today()).reverse();

  const list = el('div');
  const draw = () => {
    const shown = people.filter((p) => (groupFilter === '전체' || p.group === groupFilter)
      && `${p.name} ${p.phone} ${p.email} ${p.memo}`.toLowerCase().includes(search.toLowerCase()));
    list.replaceChildren(...(shown.length ? shown.map((p) => {
      const left = p.birthday ? birthdayLeft(p.birthday) : null;
      return el('div', { className: 'item contact' },
        avatar(p.name),
        el('div', { className: 'grow' }, el('strong', {}, p.name), el('span', { className: 'tag' }, p.group),
          el('p', { className: 'sub' }, [p.phone, p.email, p.birthday && `생일 ${p.birthday.slice(5)}`].filter(Boolean).join(' · ')),
          p.memo ? el('p', { className: 'sub' }, p.memo) : null),
        el('div', { className: 'side' },
          left !== null && left <= 30 ? el('span', { className: 'badge' }, left ? `생일 D-${left}` : '오늘 생일') : null,
          button('열기', () => editPerson(p), 'small')));
    }) : [empty('해당하는 사람이 없어요.')]));
  };
  const chips = el('div', { className: 'chips' }, ['전체', ...GROUPS].map((name) => el('button', {
    type: 'button',
    'aria-pressed': String(name === groupFilter),
    onclick: () => {
      groupFilter = name;
      [...chips.children].forEach((c) => c.setAttribute('aria-pressed', String(c.textContent === name)));
      draw();
    },
  }, name)));
  const finder = field('검색', 'search', search, { type: 'search', placeholder: '이름, 전화번호, 메모' });
  finder.addEventListener('input', (e) => { search = e.target.value; draw(); });
  draw();

  return [
    upcoming.length ? button('+ 약속 추가', () => editMeeting(), 'primary wide') : null,
    upcoming.length ? card('다가오는 약속', upcoming.map((m) => meetingRow(m, classes, meetings)))
      : emptyState('clock', '예정된 약속이 없어요', '약속을 넣으면 수업 시간과 겹치는지 알려 드려요.', '+ 약속 추가', () => editMeeting()),
    past.length ? card('', el('details', {}, el('summary', {}, `지난 약속 ${past.length}건`), past.map((m) => meetingRow(m, classes, meetings)))) : null,
    people.length ? card('연락처', button('+ 사람 추가', () => editPerson(), 'soft wide'), chips, finder, list)
      : emptyState('users', '아직 등록한 친구가 없어요', '친구·선배·교수님 연락처를 모아 두세요.', '+ 사람 추가', () => editPerson()),
  ].filter(Boolean);
}
