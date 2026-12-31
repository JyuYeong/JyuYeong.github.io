// 알림 (v2.8.32): 하루 최대 두 번. 앱이 앞으로 2주치를 전용 Google Calendar에 미리 써 두고, 내용이 바뀌면 고친다 (울리는 것은 휴대폰의 캘린더 앱)
// - 아침(am): 오늘 마감 · 할 일 · 곧 마감(3일 이내) 중 하나라도 있으면. 쉬는 날(토·일·등록한 공휴일)에는 Home 할 일만 본다
// - 오후(pm): 오늘 마감 Task가 남아 있을 때만. 쉬는 날에는 울리지 않는다
// - 할 일마다 울리지 않는다 (사용자 결정 2026-12-31: 매일 건마다 울리면 피로만 커진다)
// 설정은 settings의 S-alarm { on, am, pm, cal_id }로 동기화한다. Drive 동기화가 끝난 뒤에 돌므로 어느 기기에서 돌든 같은 내용이 나온다
import * as S from './store.js';
import * as Sync from './sync.js';
import { st, persist } from './state.js';
import { esc, dlgIs, setDlgBody, toast } from './util.js';

const ID = 'S-alarm', DEF = { on: false, am: '08:30', pm: '16:00', cal_id: null };
const DAYS = 14, SOON = 3, CAL_NAME = 'Task Manager 알림', DONE_KEY = 'tm2-alarm';
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const doc = () => st.doc;
export const alarmOf = d => ({ ...DEF, ...d.settings.find(x => x.id === ID && !x.deleted_at) });
export function setAlarm(patch) {
  let s = doc().settings.find(x => x.id === ID);
  const ts = new Date().toISOString();
  if (!s) { s = { id: ID, ...DEF, created_at: ts }; doc().settings.push(s); }
  Object.assign(s, patch, { updated_at: ts, deleted_at: null });
  persist();
}

// ---------- 울릴 내용 ----------
// day에 오늘 할 일로 보일 항목. 지금 남은 것은 못 끝내면 이월되므로 그대로 센다
function checksOn(d, day, space) {
  return S.liveChecks(d).filter(c => !c.done_at && S.spaceOf(c) === space
    && (S.isWinCheck(c) ? c.win.to <= day : c.keep ? !!c.day && S.repRise(d, c) <= day : true));
}
const list = (name, xs) => (xs.length ? `[${name}]\n${xs.slice(0, 12).map(x => `- ${x.title}`).join('\n')}${xs.length > 12 ? `\n- 외 ${xs.length - 12}건` : ''}` : '');
// now: { date, time } (KST). 이미 지난 시각은 뺀다
export function planAlarms(d, now = S.nowKST()) {
  const a = alarmOf(d), out = [];
  if (!a.on) return out;
  const open = d.tasks.filter(t => !t.deleted_at && !S.isFin(t) && !S.isReview(t) && S.dueOf(t)).sort(S.compareDefault);
  const add = (kind, day, title, parts) => {
    if (day === now.date && a[kind] <= now.time.slice(0, 5)) return;
    out.push({ key: `${kind}-${day}`, day, time: a[kind], title, desc: [...parts.filter(Boolean), location.origin + location.pathname].join('\n\n') });
  };
  for (let i = 0; i <= DAYS; i++) {
    const day = S.addDays(now.date, i), rest = !!S.restKind(d, day);
    const home = checksOn(d, day, 'home');
    if (rest) { if (home.length) add('am', day, `Home 할 일 ${home.length}`, [list('Home 할 일', home)]); continue; }
    const due = open.filter(t => S.dueOf(t) === day), soon = open.filter(t => S.dueOf(t) > day && S.dueOf(t) <= S.addDays(day, SOON));
    const late = open.filter(t => S.dueOf(t) < day), work = checksOn(d, day, 'work');
    const head = [due.length && `오늘 마감 ${due.length}`, work.length && `할 일 ${work.length}`, home.length && `Home ${home.length}`, soon.length && `곧 마감 ${soon.length}`].filter(Boolean);
    if (head.length) add('am', day, head.join(' · '), [list('오늘 마감', due), list('할 일', work), list('Home 할 일', home), list(`곧 마감 (${SOON}일 이내)`, soon), list('마감 지남', late)]);
    if (due.length) add('pm', day, `오늘 마감 ${due.length}건 남음: ${due[0].title}${due.length > 1 ? ` 외 ${due.length - 1}건` : ''}`, [list('오늘 마감', due)]);
  }
  return out;
}

// ---------- 캘린더에 맞추기 ----------
const iso = (day, time) => `${day}T${time}:00+09:00`;
function eventBody(x) {
  const start = new Date(iso(x.day, x.time));
  return {
    summary: x.title, description: x.desc, transparency: 'transparent',
    start: { dateTime: start.toISOString(), timeZone: 'Asia/Seoul' },
    end: { dateTime: new Date(+start + 10 * 60000).toISOString(), timeZone: 'Asia/Seoul' },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
    extendedProperties: { private: { tm2: x.key } },
  };
}
const same = (e, b) => e.summary === b.summary && (e.description || '') === b.description && +new Date(e.start?.dateTime) === +new Date(b.start.dateTime);
const evPath = (cal, id = '') => `/calendars/${encodeURIComponent(cal)}/events${id ? '/' + encodeURIComponent(id) : ''}`;
async function makeCalendar() {
  const c = await Sync.calApi('/calendars', { method: 'POST', body: { summary: CAL_NAME, description: 'Task Manager v2가 자동으로 만들고 고치는 알림입니다. 직접 고친 내용은 덮어써집니다.', timeZone: 'Asia/Seoul' } });
  setAlarm({ cal_id: c.id });
  return c.id;
}
async function listEvents(cal) {
  const out = [], now = Date.now();
  let page = '';
  do {
    const q = new URLSearchParams({ singleEvents: 'true', maxResults: '250', timeMin: new Date(now - 30 * 86400000).toISOString(), timeMax: new Date(now + (DAYS + 3) * 86400000).toISOString() });
    if (page) q.set('pageToken', page);
    const r = await Sync.calApi(`${evPath(cal)}?${q}`);
    out.push(...(r.items || []).filter(e => e.extendedProperties?.private?.tm2)); // 직접 적어 넣은 일정은 건드리지 않는다
    page = r.nextPageToken || '';
  } while (page);
  return out;
}
const gone = e => e.status === 404 || e.status === 410;
const drop = (cal, id) => Sync.calApi(evPath(cal, id), { method: 'DELETE' }).catch(e => { if (!gone(e)) throw e; });
async function reconcile(want) {
  let cal = alarmOf(doc()).cal_id, evs = [];
  if (!cal) { if (!want.length) return; cal = await makeCalendar(); }
  else {
    try { evs = await listEvents(cal); }
    catch (e) { if (!gone(e)) throw e; if (!want.length) { setAlarm({ cal_id: null }); return; } cal = await makeCalendar(); } // 캘린더를 지웠으면 다시 만든다
  }
  const now = Date.now(), have = new Map();
  for (const e of evs) {
    const at = +new Date(e.start?.dateTime), key = e.extendedProperties.private.tm2;
    if (at <= now) { if (at < now - 86400000) await drop(cal, e.id); continue; } // 지난 알림은 하루 뒤에 치운다
    if (key === 'test') continue;
    if (have.has(key)) await drop(cal, e.id); else have.set(key, e); // 두 기기가 동시에 만든 것
  }
  for (const x of want) {
    const b = eventBody(x), e = have.get(x.key);
    have.delete(x.key);
    if (!e) await Sync.calApi(evPath(cal), { method: 'POST', body: b });
    else if (!same(e, b)) await Sync.calApi(evPath(cal, e.id), { method: 'PATCH', body: b });
  }
  for (const e of have.values()) await drop(cal, e.id);
}
let busy = null, again = false, fresh = true, // fresh: 앱을 연 뒤 첫 번째는 캘린더와 한 번 맞춰 본다
   err = '', okAt = '';
const read = () => { try { return localStorage.getItem(DONE_KEY) || ''; } catch { return ''; } };
const write = v => { try { localStorage.setItem(DONE_KEY, v); } catch { /* 무시 */ } };
const sign = want => JSON.stringify([alarmOf(doc()).cal_id, want]);
async function work(force) {
  const a = alarmOf(doc());
  if (!a.on && !a.cal_id) return;
  if (!Sync.hasCal()) return;
  const want = planAlarms(doc());
  if (!force && !fresh && read() === sign(want)) return;
  try {
    await reconcile(want);
    write(sign(want)); err = ''; fresh = false;
    const n = S.nowKST(); okAt = `${n.date.slice(5).replace('-', '/')} ${n.time.slice(0, 5)}`;
  } catch (e) {
    err = e.offline ? '오프라인이라 아직 반영하지 못했습니다' : e.status === 403 ? `Google Calendar가 거절했습니다 (403${e.reason ? ' ' + e.reason : ''}). Cloud Console에서 Calendar API가 켜져 있는지 확인하세요` : `반영하지 못했습니다 (${e.message})`;
  }
  refreshAlarmDlg();
}
// Drive 동기화가 끝날 때마다 부른다. 바뀐 것이 없으면 아무 요청도 하지 않는다
export function runAlarm(force = false) {
  if (busy) { again = true; return busy; }
  busy = work(force).finally(() => { busy = null; if (again) { again = false; runAlarm(); } });
  return busy;
}

// ---------- 설정 창 ----------
export function alarmHtml() {
  const a = alarmOf(doc()), signed = Sync.getState().signedIn, next = planAlarms(doc());
  const md = d => `${+d.slice(5, 7)}/${+d.slice(8)}(${WD[S.weekdayOf(d)]})`;
  return `${signed ? '' : '<p class="note">먼저 설정에서 Google 로그인을 해야 합니다.</p>'}
    <button type="button" class="sw" role="switch" data-act="al-on" aria-checked="${a.on}"${signed ? '' : ' disabled'}><i></i>알림 사용 (모든 기기 공통)</button>
    <label class="tdrd">아침 요약<input class="in" type="time" data-al="am" value="${a.am}" required></label>
    <label class="tdrd">오늘 마감이 남았을 때<input class="in" type="time" data-al="pm" value="${a.pm}" required></label>
    <p class="hint">아침에는 오늘 마감, 할 일, ${SOON}일 이내 마감 중 하나라도 있으면 한 번 울립니다. 쉬는 날에는 Home 할 일만 봅니다. 오후에는 오늘 마감 Task를 끝내지 않았을 때만 울립니다.</p>
    ${a.on ? `${Sync.hasCal() ? `<div class="kv"><span>캘린더 반영</span><span>${err ? '오류' : okAt || (read() ? '최신' : '대기 중')}</span></div>${err ? `<p class="note">${esc(err)}</p>` : ''}
      <button type="button" class="btn" data-act="al-test">3분 뒤 시험 알림 보내기</button>`
      : '<p class="note">이 기기는 아직 캘린더 권한이 없어, 이 기기에서 바꾼 내용은 다른 기기가 동기화할 때 반영됩니다.</p><button type="button" class="btn primary" data-act="al-grant">이 기기에서 캘린더 연결</button>'}
      <div class="fsec"><span class="fl">다음 알림</span>${next.slice(0, 5).map(x => `<div class="alrow"><span>${md(x.day)} ${x.time}</span><span>${esc(x.title)}</span></div>`).join('') || '<p class="hint">2주 안에 울릴 알림이 없습니다.</p>'}</div>
      <p class="hint">알림은 휴대폰의 Google Calendar 앱이 “${CAL_NAME}” 캘린더로 울립니다. Task 이름이 이 캘린더에 적힙니다.</p>` : ''}`;
}
export const refreshAlarmDlg = focusSel => { if (dlgIs('alarm') && !document.activeElement?.matches?.('#dlg input[data-al]')) setDlgBody(alarmHtml(), focusSel); };
async function grant() {
  try { if (await Sync.grantCal()) return true; toast('캘린더 권한을 허용해야 알림을 쓸 수 있습니다'); }
  catch (e) { toast(e.offline ? '오프라인입니다' : '캘린더 연결을 마치지 못했습니다. 다시 눌러 주세요'); }
  return false;
}
export async function alarmAct(act) {
  if (act === 'al-on') {
    const on = !alarmOf(doc()).on;
    if (on && !Sync.hasCal() && !(await grant())) return;
    if (on) await Sync.syncNow(); // 다른 기기가 이미 만든 캘린더가 있으면 그것을 쓴다
    setAlarm({ on });
    refreshAlarmDlg('[data-act="al-on"]');
    await runAlarm(true);
    if (!err) toast(on ? '알림을 켰습니다' : '알림을 껐습니다. 예정된 알림을 지웠습니다');
  } else if (act === 'al-grant') {
    if (await grant()) { refreshAlarmDlg(); runAlarm(true); }
  } else if (act === 'al-test') {
    await runAlarm(true);
    if (err) return;
    const t = new Date(Date.now() + 9 * 3600000 + 3 * 60000).toISOString(), hm = t.slice(11, 16);
    try {
      const cal = alarmOf(doc()).cal_id || await makeCalendar();
      await Sync.calApi(evPath(cal), { method: 'POST', body: eventBody({ key: 'test', day: t.slice(0, 10), time: hm, title: 'Task Manager 시험 알림', desc: '이 알림이 보이면 설정이 끝났습니다.' }) });
      toast(`${hm}에 휴대폰에서 울리는지 확인하세요`);
    } catch (e) { toast(`시험 알림을 만들지 못했습니다 (${e.message})`); }
  }
}
export function alarmTime(k, v) {
  if (!/^\d{2}:\d{2}$/.test(v)) return;
  setAlarm({ [k]: v });
}
