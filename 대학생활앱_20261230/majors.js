'use strict';

// 학과 선택과 학과 정보. 자료는 majors/ 폴더에 학교별로 나눠 두고, 필요할 때만 불러와요.
// 한 학과: [학과명, 단과대학, 수업연한, 학위과정, 계열, 입학정원, 주요교과목[], 관련직업[]]
const MAJOR_SOURCE = '자료: 공공데이터포털 전국대학별학과정보(한국대학교육협의회). 최신 내용은 학교 홈페이지에서 확인하세요.';
let majorIndex = null;

async function readJSON(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return response.json();
}

// 목록에 없는 학교면 [], 자료를 불러오지 못하면 null.
async function loadMajors(schoolName) {
  const school = findSchool(schoolName);
  if (!school) return [];
  try {
    majorIndex = majorIndex || await readJSON('majors/index.json');
    const file = majorIndex[school[0]];
    return file ? await readJSON(`majors/${file}.json`) : [];
  } catch (error) {
    console.error(error);
    return null;
  }
}

const topic = (word) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return `${word}${code >= 0 && code <= 11171 && code % 28 ? '은' : '는'}`;
};

// 자료에 있는 값만으로 문장을 만들어요. 없는 값은 말하지 않아요.
function majorInfo(record, schoolName) {
  const [name, college, years, degree, field, quota, subjects, jobs] = record;
  const facts = [
    `${[schoolName, college].filter(Boolean).join(' ')} ${topic(name)} ${years ? `${years}제 ` : ''}${degree} 과정이에요.`,
    field ? `계열은 ${field.replace(/계열$/, '')}계열이에요.` : '',
    quota ? `입학정원은 ${quota}명이에요.` : '',
  ].filter(Boolean).join(' ');
  const group = (title, list) => el('div', { className: 'major-group' }, el('h3', {}, title),
    list.length ? el('div', { className: 'tags' }, list.map((item) => el('span', {}, item)))
      : el('p', { className: 'sub' }, '자료에 없어요.'));
  return el('div', { className: 'major-info' },
    el('p', {}, facts),
    group('주요 교과목', subjects),
    group('관련 직업', jobs),
    el('p', { className: 'sub' }, MAJOR_SOURCE));
}

// 프로필 수정 창의 '학과' 칸. 고른 학교의 학과만 보여 줘요. 목록에 없으면 직접 적어도 돼요.
function majorPicker(schoolBox, value = '') {
  const input = el('input', { name: 'major', type: 'search', value, placeholder: '학과를 검색하세요', autocomplete: 'off' });
  const results = el('div', { className: 'results scroll', role: 'listbox', 'aria-label': '학과 목록' });
  const note = el('p', { className: 'sub' });
  const info = el('div');
  const box = el('div', { className: 'picker' }, el('label', {}, '학과', input), results, note, info);
  let records = [];
  let school = schoolBox.querySelector('input').value;
  const normal = (s) => s.replace(/\s/g, '').toLowerCase();

  const show = (picked) => {
    const found = picked || records.find((r) => r[0] === input.value);
    info.replaceChildren(...(found ? [majorInfo(found, school)] : []));
  };
  // showAll: 적혀 있는 값과 상관없이 전체 학과를 보여 줘요.
  const list = (showAll = false) => {
    const query = showAll ? '' : normal(input.value);
    const matches = records.filter((r) => normal(`${r[0]} ${r[1]}`).includes(query));
    results.replaceChildren(...matches.map((r) => el('button', {
      type: 'button', role: 'option',
      onclick: () => { input.value = r[0]; results.replaceChildren(); note.textContent = ''; show(r); },
    }, el('strong', {}, r[0]), el('span', {}, [r[1], r[2], r[3]].filter(Boolean).join(' · ')))));
    note.textContent = matches.length ? `학과 ${matches.length}개` : '목록에 없어요. 입력한 이름 그대로 저장돼요.';
    info.replaceChildren();
  };
  const load = async () => {
    school = schoolBox.querySelector('input').value;
    note.textContent = school ? '학과를 불러오는 중이에요.' : '대학교를 먼저 고르면 학과 목록이 나와요.';
    results.replaceChildren();
    info.replaceChildren();
    if (!school) { records = []; return; }
    const asked = school;
    const loaded = await loadMajors(asked);
    if (asked !== school) return; // 그사이 학교를 바꿨으면 버려요.
    records = loaded || [];
    if (!records.length) {
      note.textContent = loaded ? '이 학교의 학과 자료가 없어요. 직접 입력해 주세요.' : '학과 목록을 불러오지 못했어요. 직접 입력해 주세요.';
    } else if (records.some((r) => r[0] === input.value)) {
      note.textContent = '';
      show();
    } else {
      list(true);
      if (input.value) note.textContent = `적혀 있는 '${input.value}' 학과는 이 학교 목록에 없어요. 아래에서 고르거나 그대로 저장할 수 있어요.`;
    }
  };
  input.addEventListener('input', () => { if (records.length) list(); });
  input.addEventListener('focus', () => { if (records.length && !results.firstChild) list(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && results.firstChild) { event.preventDefault(); results.firstChild.click(); }
  });
  schoolBox.addEventListener('schoolchange', load);
  load().catch(console.error);
  return box;
}

// 내 정보 화면의 학과 정보 카드. 학교와 학과가 자료에 있을 때만 만들어요.
async function majorCard(profile) {
  if (!profile.school || !profile.major) return null;
  const records = (await loadMajors(profile.school)) || [];
  // 같은 이름의 학과가 단과대학·과정별로 여러 개면 함께 보여 줘요.
  const found = records.filter((r) => r[0] === profile.major).slice(0, 3);
  return found.length ? card('학과 정보', found.map((r) => majorInfo(r, profile.school))) : null;
}
