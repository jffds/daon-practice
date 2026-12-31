'use strict';

// 알림: 서버가 없어서 앱이 꺼져 있을 때는 직접 알릴 수 없어요.
// 1) 앱이 열려 있을 때 브라우저 알림  2) 휴대폰 캘린더에 넣을 일정 파일(.ics)

// 마감이 있는 모든 일정
async function deadlines() {
  return [
    ...(await all('tasks')).filter((t) => !t.done && t.due).map((t) => ({ id: t.id, date: t.due, time: '', title: `[${t.kind}] ${t.title}` })),
    ...(await all('exams')).map((e) => ({ id: e.id, date: e.date, time: e.time, title: `[시험] ${e.subject} ${e.title}` })),
    ...(await all('teams')).filter((t) => t.due).map((t) => ({ id: t.id, date: t.due, time: '', title: `[팀플] ${t.name}` })),
    ...(await all('meetings')).map((m) => ({ id: m.id, date: m.date, time: m.start, title: `[약속] ${m.title}` })),
  ].filter((d) => d.date >= today()).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

const notifyOn = () => 'Notification' in window && Notification.permission === 'granted'
  && localStorage.getItem('notify') === 'on';

// 오늘·내일 일정을 하루에 한 번 알려요.
async function notifyDue() {
  if (!notifyOn() || localStorage.getItem('notified') === today()) return;
  const soon = (await deadlines()).filter((d) => daysLeft(d.date) <= 1);
  if (!soon.length) return;
  new Notification(`오늘·내일 일정 ${soon.length}건`, { body: soon.slice(0, 5).map((d) => d.title).join('\n') });
  localStorage.setItem('notified', today());
}

async function turnOnNotify() {
  if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않아요.'); return; }
  if ((await Notification.requestPermission()) !== 'granted') { toast('알림이 허용되지 않았어요. 브라우저 설정을 확인해 주세요.'); return; }
  localStorage.setItem('notify', 'on');
  localStorage.removeItem('notified');
  await notifyDue();
  await render();
}

const icsText = (text) => text.replace(/\\/g, '\\\\').replace(/\r?\n/g, ' ').replace(/([,;])/g, '\\$1');

function makeICS(items) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const events = items.flatMap((d) => {
    const day = d.date.replace(/-/g, '');
    return [
      'BEGIN:VEVENT',
      `UID:${d.id}@campus-life`,
      `DTSTAMP:${stamp}`,
      d.time ? `DTSTART:${day}T${d.time.replace(':', '')}00` : `DTSTART;VALUE=DATE:${day}`,
      `SUMMARY:${icsText(d.title)}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${icsText(d.title)}`,
      // 시간이 있으면 1시간 전, 날짜만 있으면 전날 오전 9시
      d.time ? 'TRIGGER:-PT1H' : 'TRIGGER:-PT15H',
      'END:VALARM',
      'END:VEVENT',
    ];
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//campus-life//KO', ...events, 'END:VCALENDAR', ''].join('\r\n');
}

async function exportCalendar() {
  try {
    const items = await deadlines();
    if (!items.length) { toast('내보낼 일정이 없어요.'); return; }
    download(new Blob([makeICS(items)], { type: 'text/calendar' }), `대학생활_일정_${today()}.ics`);
    toast(`일정 ${items.length}건 파일을 내려받기 시작했어요.`);
  } catch (error) { fail(error); }
}

function alertCard() {
  return card('알림',
    el('div', { className: 'row' },
      notifyOn()
        ? button('앱 알림 끄기', () => { localStorage.removeItem('notify'); render().catch(fail); })
        : button('앱 알림 켜기', () => turnOnNotify().catch(fail)),
      button('캘린더 파일 내보내기', exportCalendar)),
    empty('앱 알림은 이 앱을 열어 둔 동안에만 와요. 앱을 꺼도 알림을 받으려면 캘린더 파일을 휴대폰 캘린더에 넣으세요. 일정이 바뀌면 다시 내보내야 하고, 알림 시간은 캘린더 앱에서 확인해 주세요.'));
}
