'use strict';

// 대학교 검색과 학교 홈페이지 연결. 목록은 universities.js(공공데이터)에 있어요.
const schoolLabel = (u) => (u[1] ? `${u[0]} (${u[1]})` : u[0]);

// 저장한 학교 이름(과 주소)으로 목록의 학교를 찾아요. 없으면 null.
function findSchool(name, address = '') {
  const same = UNIVERSITIES.filter((u) => u[0] === name || schoolLabel(u) === name);
  return same.find((u) => u[4] === address) || same.find((u) => !u[1]) || same[0] || null;
}

function homepageLink(school) {
  if (!school || !school[5]) return null;
  return el('a', { className: 'button soft', href: school[5], target: '_blank', rel: 'noopener noreferrer' }, '학교 홈페이지 열기');
}

// 프로필 수정 창의 '대학교' 칸. 이름을 치면 목록에서 고르고, 학교 위치를 채워 줘요.
function schoolPicker(value = '') {
  const input = el('input', { name: 'school', type: 'search', value, placeholder: '학교 이름을 검색하세요', autocomplete: 'off' });
  const results = el('div', { className: 'results', role: 'listbox', 'aria-label': '검색된 대학교' });
  const note = el('p', { className: 'sub' });
  const normal = (s) => s.replace(/\s/g, '').toLowerCase();

  const choose = (u) => {
    input.value = schoolLabel(u);
    const location = input.form && input.form.elements.location;
    if (location && u[4]) location.value = u[4];
    results.replaceChildren();
    note.textContent = `${u[2]} · ${u[3]} — 학교 위치를 채웠어요.`;
    input.dispatchEvent(new Event('schoolchange', { bubbles: true }));
  };
  const search = () => {
    const query = normal(input.value);
    results.replaceChildren();
    if (!query) { note.textContent = ''; return; }
    const found = UNIVERSITIES.filter((u) => normal(schoolLabel(u)).includes(query))
      .sort((a, b) => Number(!normal(a[0]).startsWith(query)) - Number(!normal(b[0]).startsWith(query)));
    results.replaceChildren(...found.slice(0, 8).map((u) => el('button', { type: 'button', role: 'option', onclick: () => choose(u) },
      el('strong', {}, schoolLabel(u)), el('span', {}, `${u[3]} · ${u[2]}`))));
    note.textContent = !found.length ? '목록에 없는 학교예요. 이름을 확인해 주세요.'
      : found.length > 8 ? `${found.length}곳 중 8곳만 보여요. 더 자세히 입력해 주세요.` : '아래에서 학교를 골라 주세요.';
  };
  input.addEventListener('input', search);
  input.addEventListener('change', () => input.dispatchEvent(new Event('schoolchange', { bubbles: true })));
  // Enter로 저장되지 않고 첫 번째 결과를 골라요.
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && results.firstChild) { event.preventDefault(); results.firstChild.click(); }
  });
  return el('div', { className: 'picker' }, el('label', {}, '대학교', input), results, note,
    el('p', { className: 'sub' }, `학교 목록: 공공데이터포털(한국대학교육협의회) ${UNIVERSITY_YEAR}년 기준`));
}
