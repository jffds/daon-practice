'use strict';

// 디자인 전용 도구: 아이콘, 원형 그래프, 빈 화면, 하단 메뉴 알림 점. 데이터를 저장하거나 바꾸지 않아요.
// el(), all(), daysLeft() 같은 공통 도구는 app.js에 있고, 화면을 그릴 때 불러 써요.
const URGENT_DAYS = 3; // 마감이 이 일수 안이면 빨간 배지

const ICONS = {
  home: ['M3 11.5 12 4l9 7.5', 'M5.5 10v10h13V10', 'M10 20v-5h4v5'],
  calendar: ['M4 6h16v14H4z', 'M4 10.5h16', 'M8 3.5v5', 'M16 3.5v5'],
  check: ['M5 4h14v16H5z', 'M8.5 12l2.5 2.5 4.5-5'],
  wallet: ['M4 7.5h15a1 1 0 0 1 1 1V19H5a1 1 0 0 1-1-1z', 'M4 7.5V6a1 1 0 0 1 1-1h11v2.5', 'M15.5 13h2'],
  more: ['M5 5h5v5H5z', 'M14 5h5v5h-5z', 'M5 14h5v5H5z', 'M14 14h5v5h-5z'],
  book: ['M12 6.5C10 5 7 5 4 5.5v13c3-.5 6-.5 8 1 2-1.5 5-1.5 8-1v-13c-3-.5-6-.5-8 1z', 'M12 6.5v13'],
  users: ['M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6', 'M16 4.5a3.5 3.5 0 0 1 0 6.5', 'M18 14.5c1.9.8 3 2.7 3 5.5'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4.5 20c0-4 3.4-6 7.5-6s7.5 2 7.5 6'],
  mic: ['M12 15a3 3 0 0 0 3-3V7a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3z', 'M6 11.5a6 6 0 0 0 12 0', 'M12 17.5V21'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7.5V12l3 2'],
  chevron: ['M9 5l7 7-7 7'],
  back: ['M15 5l-7 7 7 7'],
};

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}
const paths = (name) => ICONS[name].map((d) => svg('path', { d }));
const icon = (name) => svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true', focusable: 'false' }, ...paths(name));

/* ---------- 원형 진행률 ---------- */
// max가 0이면 '기준 없음'이라 점선 고리만 그려요. 값은 모두 저장된 데이터에서 계산해 넘겨요.
function donut(value, max, center, label, detail = '', over = false) {
  const radius = 42;
  const around = 2 * Math.PI * radius;
  const ratio = max > 0 ? Math.min(Math.max(value / max, 0), 1) : 0;
  const ring = svg('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' },
    svg('circle', { class: max > 0 ? 'track' : 'track none', cx: 50, cy: 50, r: radius }));
  if (ratio > 0) {
    ring.append(svg('circle', {
      class: over ? 'progress-ring over' : 'progress-ring', cx: 50, cy: 50, r: radius,
      'stroke-dasharray': `${ratio * around} ${around}`, transform: 'rotate(-90 50 50)',
    }));
  }
  return el('figure', { className: 'donut', role: 'img', 'aria-label': [label, center, detail].filter(Boolean).join(' ') },
    el('div', { className: 'ring' }, ring, el('strong', {}, center)),
    el('figcaption', {}, label, detail && el('span', {}, detail)));
}
const percent = (value, max) => (max > 0 ? `${Math.round((value / max) * 100)}%` : '–');

/* ---------- 빈 화면 ---------- */
function illustration(name) {
  return svg('svg', { viewBox: '0 0 120 92', class: 'art', 'aria-hidden': 'true' },
    svg('ellipse', { class: 'art-shadow', cx: 60, cy: 84, rx: 34, ry: 4 }),
    svg('circle', { class: 'art-blob', cx: 60, cy: 44, r: 36 }),
    svg('rect', { class: 'art-card', x: 38, y: 22, width: 44, height: 46, rx: 13, transform: 'rotate(-6 60 45)' }),
    svg('g', { class: 'art-icon', transform: 'translate(44.4 29.4) scale(1.3)' }, ...paths(name)),
    svg('path', { class: 'art-spark', d: 'M99 18v10M94 23h10M17 52v8M13 56h8' }),
    svg('circle', { class: 'art-dot', cx: 24, cy: 22, r: 3.5 }),
    svg('circle', { class: 'art-dot', cx: 98, cy: 62, r: 2.5 }));
}
// action이 있을 때만 버튼을 만들어요. 버튼은 기존 추가 창을 그대로 열어요.
function emptyState(art, title, hint = '', actionText = '', action = null, compact = false) {
  return el('div', { className: compact ? 'empty-state compact' : 'empty-state' },
    illustration(art),
    el('div', { className: 'words' }, el('strong', {}, title), hint && el('p', {}, hint),
      action && el('button', { type: 'button', className: compact ? 'soft' : 'primary', onclick: action }, actionText)));
}

/* ---------- 묶음 ---------- */
const summaryCard = (...body) => el('section', { className: 'summary' }, ...body);
const stat = (label, value) => el('div', { className: 'stat' }, el('strong', {}, value), el('span', {}, label));
const avatar = (name) => el('span', { className: 'avatar', 'aria-hidden': 'true' }, name ? [...name][0] : icon('user'));

/* ---------- 하단 메뉴 ---------- */
document.querySelectorAll('nav button').forEach((b) => b.prepend(icon(b.dataset.icon)));
document.getElementById('back').append(icon('back'));

// 급한 것만 빨간 숫자로 표시해요: 과제 메뉴(마감), 더보기 메뉴(시험·팀플).
async function updateNavDots() {
  const soon = (date) => Boolean(date) && daysLeft(date) <= URGENT_DAYS;
  const tasks = (await all('tasks')).filter((t) => !t.done && soon(t.due)).length;
  const others = (await all('exams')).filter((e) => e.date >= today() && soon(e.date)).length
    + (await all('teams')).filter((t) => t.due >= today() && soon(t.due)).length;
  for (const [name, count] of [['tasks', tasks], ['more', others]]) {
    const dot = document.querySelector(`nav button[data-tab=${name}] .dot`);
    dot.textContent = count > 9 ? '9+' : String(count);
    dot.hidden = !count;
  }
}
