'use strict';

// 홈 화면의 달력과 그날 일정. 저장된 내용을 읽기만 하고, 누르면 기존 수정 창을 열어요.
let calendarMonth = null; // 'YYYY-MM', null이면 이번 달
let calendarDay = null; // 'YYYY-MM-DD', null이면 오늘

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const weekdayOf = (date) => { const [y, m, d] = date.split('-').map(Number); return WEEKDAYS[new Date(y, m - 1, d).getDay()]; };

async function loadSchedule() {
  const [classes, tasks, exams, meetings, teams] = await Promise.all(['classes', 'tasks', 'exams', 'meetings', 'teams'].map((s) => all(s)));
  return { classes, tasks, exams, meetings, teams, google: googleEvents() };
}

// 그날 일정 목록. 마감(시간 없음)이 먼저, 그다음 시간순이에요.
function eventsOn(date, data) {
  const soon = date >= today() && daysLeft(date) <= URGENT_DAYS;
  const list = [
    ...data.tasks.filter((t) => t.due === date).map((t) => ({
      type: 'due', kind: `${t.kind} 마감`, time: '', title: t.title, detail: t.subject, done: t.done,
      urgent: !t.done && (date < today() || soon), open: () => editTask(t),
    })),
    ...data.teams.filter((t) => t.due === date).map((t) => ({
      type: 'due', kind: '팀플 마감', time: '', title: t.name, detail: t.subject, urgent: soon, open: () => editTeam(t),
    })),
    ...data.exams.filter((e) => e.date === date).map((e) => ({
      type: 'exam', kind: '시험', time: e.time, title: `${e.subject} ${e.title}`, detail: e.place, urgent: soon, open: () => editExam(e),
    })),
    ...data.meetings.filter((m) => m.date === date).map((m) => ({
      type: 'meeting', kind: '약속', time: m.start, end: m.end, title: m.title,
      detail: [m.place, m.who].filter(Boolean).join(' · '), open: () => editMeeting(m),
    })),
    // Google에서 가져온 일정은 여기서 고칠 수 없어요.
    ...(data.google || []).filter((g) => g.date === date).map((g) => ({
      type: 'google', kind: 'Google 캘린더', time: g.time, end: g.end, title: g.title, open: () => toast('Google 캘린더에서 고칠 수 있어요.'),
    })),
    // 시간표에는 학기 기간이 없어서 수업은 매주 그 요일에 보여요.
    ...data.classes.filter((c) => c.day === weekdayOf(date)).map((c) => ({
      type: 'class', kind: '수업', time: c.start, end: c.end, title: c.name,
      detail: [c.room, c.professor].filter(Boolean).join(' · '), open: () => editClass(c),
    })),
  ];
  return list.sort((a, b) => (a.time || '').localeCompare(b.time || ''));
}

function selectDay(date) {
  calendarDay = date === today() ? null : date;
  calendarMonth = date.slice(0, 7) === today().slice(0, 7) ? null : date.slice(0, 7);
  render().catch(fail);
}

function calendarCard(data) {
  const selected = calendarDay || today();
  const month = calendarMonth || today().slice(0, 7);
  const [year, m] = month.split('-').map(Number);
  const first = new Date(year, m - 1, 1).getDay();
  const length = new Date(year, m, 0).getDate();
  const move = (step) => {
    const next = addMonth(month, step);
    selectDay(next === today().slice(0, 7) ? today() : `${next}-01`);
  };
  const cells = Array.from({ length: first }, () => el('span'));
  for (let d = 1; d <= length; d++) {
    const date = `${month}-${pad(d)}`;
    const events = eventsOn(date, data);
    const dots = [
      events.some((e) => e.urgent) && 'urgent',
      events.some((e) => e.type !== 'class' && !e.urgent && !e.done) && 'event',
      events.some((e) => e.type === 'class') && 'class',
    ].filter(Boolean);
    cells.push(el('button', {
      type: 'button',
      className: ['cell', date === today() && 'today', date === selected && 'on'].filter(Boolean).join(' '),
      'aria-label': `${m}월 ${d}일, 일정 ${events.length}개${date === today() ? ', 오늘' : ''}`,
      'aria-pressed': String(date === selected),
      'data-date': date,
      onclick: () => selectDay(date),
    }, el('span', {}, String(d)), el('span', { className: 'marks' }, dots.map((k) => el('i', { className: k })))));
  }
  return el('section', { className: 'card calendar' },
    el('div', { className: 'calendar-head' },
      el('button', { type: 'button', className: 'small', 'aria-label': '이전 달', onclick: () => move(-1) }, icon('back')),
      el('h2', {}, `${year}년 ${m}월`),
      el('button', { type: 'button', className: 'small', 'aria-label': '다음 달', onclick: () => move(1) }, icon('chevron')),
      button('오늘', () => selectDay(today()), 'small soft')),
    el('div', { className: 'month-grid' }, WEEKDAYS.map((w) => el('span', { className: 'weekday' }, w)), cells),
    el('div', { className: 'key' }, el('span', { className: 'class' }, '수업'), el('span', { className: 'event' }, '일정·마감'), el('span', { className: 'urgent' }, '급한 것')));
}

function agendaCard(data) {
  const selected = calendarDay || today();
  const [, m, d] = selected.split('-').map(Number);
  const events = eventsOn(selected, data);
  const title = `${m}월 ${d}일 (${weekdayOf(selected)})${selected === today() ? ' 오늘' : ''} 일정`;
  return el('section', { className: 'card agenda' },
    el('h2', {}, title),
    events.length ? events.map((e) => el('button', { type: 'button', className: `item event-row ${e.type}${e.done ? ' done' : ''}`, onclick: e.open },
      el('span', { className: 'time' }, el('strong', {}, e.time || (e.type === 'google' ? '종일' : '마감')), e.end ? el('span', {}, e.end) : null),
      el('span', { className: 'grow' }, el('strong', {}, e.title),
        el('span', { className: 'sub' }, [e.kind, e.detail, e.done && '완료'].filter(Boolean).join(' · '))),
      e.urgent ? el('span', { className: 'badge hot' }, '급함') : icon('chevron')))
      : emptyState('clock', '오늘은 여유로운 하루네요!'.replace('오늘은', selected === today() ? '오늘은' : '이날은'), '', '', null, true),
    el('div', { className: 'row add-row' },
      button('+ 약속 추가', () => editMeeting({ date: selected }), 'soft'),
      button('+ 마감 추가', () => editTask({ due: selected }), 'soft'),
      button('+ 시험 추가', () => editExam({ date: selected }), 'soft')));
}
