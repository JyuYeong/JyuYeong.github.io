// V7.7 다음 스텝 → v2.8.13 Next step 목록: Task마다 마일스톤보다 작은 "행동 조각"을 여러 줄 적어 두고, 했는지만 체크한다
// t.steps = [{ id, text, done_at, at }] — 배열 순서가 보이는 순서. 체크하면 done_at, 아래 "완료 N개"로 접힌다
// t.next_step = { id, text, set_at } | null — 목록 중 "지금 바로 할 것"으로 지정한 한 줄(카드 칩·필터·작업 이력 창에서 씀)
//   지정한 줄을 체크·삭제하면 지정이 풀린다(다음 줄을 자동으로 올리지 않는다). Task가 완료·취소되면 touch()에서 지정만 내린다
// 작업 이력과는 연동하지 않는다
// v2.8.14: 줄마다 "오늘 할 일로…"에서 날짜를 정한다(오늘·내일·모레·날짜 지정). 오늘 할 일 항목에 step_id를 남겨
//   줄 옆에 날짜를 보이고, 오늘 할 일에서 그 항목을 완료하면 이 줄도 완료(완료 취소면 되돌림)
// v2.8.22: 회신 대기 — 줄에 wait: { since }를 붙인다. "다시 확인할 날"은 따로 두지 않고 그 줄의 오늘 할 일 날짜를 그대로 쓴다
//   (그날 오늘 할 일에 올라오고, 완료하면 이 줄도 완료 = 답을 받음. 답이 없으면 "더 기다리기"로 날짜만 미룬다)
// v2.8.24: 반대 방향 — 오늘 할 일에서 Task를 연결하면 이 목록에 줄을 만들어 잇는다(relinkStep). 그렇게 생긴 줄은 항목에 step_auto를 남긴다
// v2.8.25: 작업 이력 창에서 남은 줄을 골라 바로 지정한다(완료와 함께도). 이력 창에서는 줄 글을 고치지 않는다
// v2.8.29: 완료·삭제를 양쪽으로 잇는다 — 줄을 완료·완료 취소하면 오늘 할 일 항목도, 줄을 지우면 오늘 할 일에서도 뺀다(실행 취소 가능).
//   Task를 완료·취소·삭제하면 연결된 남은 항목을 오늘 할 일에서 뺀다. 주기 관리 항목은 지우지 않는다
import * as S from './store.js';
import { st, selTask, taskById, persist } from './state.js';
import { $, esc, ic, toast, openMenu, openDlg, dlg } from './util.js';
import { touch, renderPanel, renderSide, renderList } from './render.js';
import { applyDone } from './today.js';

export const NS_MAX = 50;
const newId = () => 'N' + Math.random().toString(36).slice(2, 8);
const clean = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, NS_MAX);

// ---------- 데이터 ----------
// V7.7 때 만든 next_step(id 없음)은 목록 첫 줄로 옮긴다. id를 set_at에서 만들어 기기마다 같은 값이 되게 한다
export function stepsOf(t) {
  if (!t) return [];
  if (!Array.isArray(t.steps)) t.steps = [];
  const ns = t.next_step;
  if (ns && ns.text && !ns.id) {
    const id = 'N' + (Date.parse(ns.set_at) || 0).toString(36);
    if (!t.steps.some(s => s.id === id)) t.steps.unshift({ id, text: ns.text, done_at: null, at: ns.set_at || null });
    ns.id = id;
  }
  return t.steps;
}
export const openSteps = t => stepsOf(t).filter(s => !s.done_at);
export const nsOf = t => { stepsOf(t); return t && t.next_step && t.next_step.text ? t.next_step : null; };
// 필터 "Next step 있는 Task만": 지정한 줄이 있거나 남은 줄이 있으면
export const hasNs = t => !!nsOf(t) || openSteps(t).length > 0;
const stepById = (t, id) => stepsOf(t).find(s => s.id === id) || null;
const isPin = (t, s) => !!(s && nsOf(t) && t.next_step.id === s.id);

function addSteps(t, texts) {
  const add = texts.map(clean).filter(Boolean).map(text => ({ id: newId(), text, done_at: null, at: new Date().toISOString() }));
  if (!add.length) return 0;
  const a = stepsOf(t);
  // 남은 줄의 맨 끝(완료된 줄보다 앞)에 넣는다
  let i = a.length;
  while (i > 0 && a[i - 1].done_at) i--;
  a.splice(i, 0, ...add);
  return add.length;
}
function pin(t, s) {
  t.next_step = { id: s.id, text: s.text, set_at: new Date().toISOString() };
  const a = stepsOf(t);
  a.splice(a.indexOf(s), 1);
  a.unshift(s);
}
const unpin = t => { t.next_step = null; };
function check(t, s) { s.done_at = new Date().toISOString(); if (isPin(t, s)) unpin(t); }
function uncheck(t, s) {
  s.done_at = null;
  const a = stepsOf(t);
  a.splice(a.indexOf(s), 1);
  let i = a.length;
  while (i > 0 && a[i - 1].done_at) i--;
  a.splice(i, 0, s);
}
function rename(t, s, text) {
  const v = clean(text);
  if (!v || v === s.text) return false;
  const c = schedOf(t, s), cut = isCut(c, s);
  s.text = v;
  if (isPin(t, s)) t.next_step.text = v;
  // 날짜를 정해 둔 오늘 할 일 항목 이름도 같이 (길어서 줄에서만 잘린 이름은 그대로 둔다)
  if (c && !cut) { c.title = v; c.updated_at = new Date().toISOString(); persist(); }
  return true;
}
function remove(t, s) {
  if (isPin(t, s)) unpin(t);
  const a = stepsOf(t);
  a.splice(a.indexOf(s), 1);
}
// 남은 줄의 새 순서(id 배열)
function reorder(t, ids) {
  const a = stepsOf(t);
  const open = ids.map(id => a.find(s => s.id === id && !s.done_at)).filter(Boolean);
  t.steps = [...open, ...a.filter(s => !open.includes(s))];
}

// ---------- 오늘 할 일로 보내기 (v2.8.14) ----------
// 이 줄에서 보낸, 아직 끝나지 않은 오늘 할 일 항목. v2.8.13 이전에 보낸 항목(step_id 없음)은 같은 Task·같은 글이면 이 줄 것으로 본다
export function schedOf(t, s) {
  if (!t || !s || !st.doc) return null;
  const live = S.liveChecks(st.doc).filter(c => !c.done_at && c.task_id === t.id);
  const c = live.find(x => x.step_id === s.id) || live.find(x => !x.step_id && !x.rep && x.title === s.text);
  if (c && !c.step_id) c.step_id = s.id;
  return c || null;
}
// 오늘 할 일 이름이 길어 이 줄에는 앞부분만 들어간 경우. 줄 글로 덮어쓰면 뒷부분이 사라진다
const isCut = (c, s) => !!c && c.title.length > NS_MAX && clean(c.title) === s.text;
const WD = '일월화수목금토';
// 오늘 · 내일 · 모레 · 12/19(금)
export function relDay(d, today = S.workToday()) {
  const n = S.dayDiff(today, d);
  if (n === 0) return '오늘';
  if (n === 1) return '내일';
  if (n === 2) return '모레';
  return `${md(d)}(${WD[S.weekdayOf(d)]})`;
}
// 오늘 할 일 항목의 날짜: Keep이면 다시 꺼낼 날, 아니면 오늘 목록에 있음
const schedDay = c => (c.keep ? c.day : S.workToday());
function schedChip(t, s) {
  const c = schedOf(t, s);
  if (!c) return '';
  if (c.keep && !c.day) return '<span class="nsd" title="오늘 할 일 Keep(날짜 없음)">Keep</span>';
  if (S.isWinCheck(c)) return `<span class="nsd" title="기간 안에 ${md(c.win.from)}~${md(c.win.to)}">~${md(c.win.to)}</span>`;
  const d = schedDay(c), today = S.workToday();
  return `<span class="nsd${d === today ? ' now' : ''}" title="오늘 할 일 ${md(d)}">${relDay(d, today)}</span>`;
}
function schedDialog(t, s) {
  const today = S.workToday(), c = schedOf(t, s), cur = c && !S.isWinCheck(c) ? (c.keep ? c.day : today) : null;
  const quick = [0, 1, 2].map(n => {
    const d = S.addDays(today, n);
    return `<button type="button" class="btn nsdq${cur === d ? ' cur' : ''}" data-act="nsd-pick" data-d="${d}"><b>${['오늘', '내일', '모레'][n]}</b><small>${md(d)}(${WD[S.weekdayOf(d)]})</small></button>`;
  }).join('');
  openDlg('nssched', c ? '오늘 할 일 날짜 바꾸기' : '오늘 할 일로', `<form id="nsSchedForm" data-tid="${t.id}" data-sid="${s.id}" class="dlg-b" style="padding:0" autocomplete="off">
    <p class="hint">“${esc(s.text)}”${c ? ` · 지금 ${cur ? relDay(cur, today) : S.isWinCheck(c) ? `기간 안에(~${md(c.win.to)})` : 'Keep(날짜 없음)'}` : ''}</p>
    <div class="nsdqs">${quick}</div>
    <div class="nsdin"><input class="in" type="date" name="day" min="${today}" value="${cur && cur > S.addDays(today, 2) ? cur : S.addDays(today, 3)}" aria-label="날짜 지정">
    <button class="btn primary" type="submit">이 날짜로</button></div>
    <p class="hint">내일 이후로 정하면 그날 아침 오늘 할 일에 나타납니다.</p>
    ${c ? '<button type="button" class="btn nsdrm" data-act="nsd-remove">오늘 할 일에서 빼기</button>' : ''}</form>`);
  dlg.querySelector('.nsdq.cur, .nsdq')?.focus();
}
function applySched(t, s, day) {
  const today = S.workToday();
  if (!day || day < today) { toast('오늘 이후 날짜를 고르세요'); return; }
  if (!placeSched(t, s, day)) return;
  persist(); dlg.close(); renderSide();
  if (st.ui.page.kind === 'today') renderList();
  if (selTask() === t) refreshSec();
  if (day === today) toast('오늘 할 일에 넣었습니다', { act: 'page-today', label: '오늘 할 일 보기' });
  else toast(`${relDay(day, today)} 할 일로 정했습니다`);
}
// 날짜에 맞춰 오늘 할 일 항목을 만들거나 옮긴다
function placeSched(t, s, day) {
  const today = S.workToday();
  let c = schedOf(t, s);
  if (c) {
    S.placeCheck(st.doc, c, day);
    if (c.win) { delete c.win; delete c.win_today; c.updated_at = new Date().toISOString(); }
    if (c.title !== s.text && !isCut(c, s)) { c.title = s.text; c.updated_at = new Date().toISOString(); }
  } else {
    c = S.createCheck(st.doc, { title: s.text, task_id: t.id });
    if (!c) return null;
    c.step_id = s.id;
    if (day > today) S.keepCheck(c, day);
  }
  return c;
}
// v2.8.23 챙길 Task에서 "오늘 할 일로": 지정한 Next step이 있으면 그 줄을, 없으면 Task 제목으로 넣는다. 넣은 글을 돌려준다
export function stepToToday(t) {
  const ns = nsOf(t), s = ns && stepById(t, ns.id);
  if (s) placeSched(t, s, S.workToday()); else S.createCheck(st.doc, { title: t.title, task_id: t.id });
  persist();
  return s ? s.text : t.title;
}
function removeSched(t, s) {
  const c = schedOf(t, s);
  if (c) { c.deleted_at = c.updated_at = new Date().toISOString(); persist(); }
  dlg.close(); renderSide();
  if (st.ui.page.kind === 'today') renderList();
  if (selTask() === t) refreshSec();
  toast('오늘 할 일에서 뺐습니다');
}
dlg.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="nsd-"]');
  const f = $('#nsSchedForm');
  if (!el || !f) return;
  const t = taskById(f.dataset.tid), s = t && stepById(t, f.dataset.sid);
  if (!s) { dlg.close(); return; }
  if (el.dataset.act === 'nsd-pick') applySched(t, s, el.dataset.d);
  else if (el.dataset.act === 'nsd-remove') removeSched(t, s);
});
dlg.addEventListener('submit', e => {
  if (e.target.id !== 'nsSchedForm') return;
  e.preventDefault();
  const f = e.target, t = taskById(f.dataset.tid), s = t && stepById(t, f.dataset.sid);
  if (!s) { dlg.close(); return; }
  applySched(t, s, String(new FormData(f).get('day') || ''));
});
// ---------- 회신 대기 (v2.8.22) ----------
export const isWaiting = s => !!(s && s.wait && s.wait.since && !s.done_at);
export const hasWait = t => stepsOf(t).some(isWaiting);
const waitDays = s => Math.max(1, S.dayDiff(s.wait.since, S.workToday()) + 1); // 기다리기 시작한 날이 1일째
// 다시 확인할 날이 됐는지 (오늘 할 일 목록에 올라와 있으면)
const waitDue = c => !!c && !S.isWinCheck(c) && (!c.keep || (!!c.day && c.day <= S.workToday()));
// v2.8.27 흐름에서 읽는 대기 상태: 며칠째, 다시 확인할 날, 확인할 때가 됐는지
export function waitInfo(t, s) { const c = schedOf(t, s); return { days: waitDays(s), day: c && c.keep ? c.day : null, due: waitDue(c) }; }
// n일 뒤. 주말·공휴일이면 그다음 근무일
function workdayAfter(n) {
  let d = S.addDays(S.workToday(), n);
  for (let i = 0; i < 14 && S.restKind(st.doc, d); i++) d = S.addDays(d, 1);
  return d;
}
const WAIT_QUICK = [[1, '다음 근무일'], [3, '3일 뒤'], [7, '1주 뒤']];
function waitChip(t, s) {
  const c = schedOf(t, s), due = waitDue(c), day = c && c.keep ? c.day : null;
  return `<button type="button" class="nswt${due ? ' due' : ''}" data-act="ns-wait" data-sid="${s.id}" title="${md(s.wait.since)}부터 회신 대기 · 눌러서 바꾸기">${ic('wait')}대기 ${waitDays(s)}일째${due ? ' · 확인할 때' : day ? ` · ${relDay(day)} 확인` : ''}</button>`;
}
// 오늘 할 일 항목이 회신 대기 중인 줄에서 온 것이면 { t, s }
export function waitStepOf(c) {
  if (!c || !c.step_id || !c.task_id || c.done_at) return null;
  const t = taskById(c.task_id), s = t && !S.isFin(t) && stepById(t, c.step_id);
  return isWaiting(s) ? { t, s } : null;
}
export function checkWaitHtml(c) {
  const w = waitStepOf(c);
  return w ? `<span class="nswt${waitDue(c) ? ' due' : ''}" title="${md(w.s.wait.since)}부터 회신 대기">${ic('wait')}대기 ${waitDays(w.s)}일째</span>` : '';
}
export function waitDialog(t, s) {
  const today = S.workToday(), c = schedOf(t, s), on = isWaiting(s), cur = c && c.keep ? c.day : null;
  openDlg('nswait', on ? '회신 대기 바꾸기' : '회신 대기로', `<form id="nsWaitForm" data-tid="${t.id}" data-sid="${s.id}" class="dlg-b" style="padding:0" autocomplete="off">
    <p class="hint">“${esc(s.text)}”</p>
    <label class="tdrd">언제부터 기다렸나요<input class="in" type="date" name="since" max="${today}" value="${on ? s.wait.since : today}" required></label>
    <span class="fl">다시 확인할 날</span>
    <div class="nsdqs">${WAIT_QUICK.map(([n, name]) => { const d = workdayAfter(n); return `<button type="button" class="btn nsdq${cur === d ? ' cur' : ''}" data-act="nsw-pick" data-d="${d}"><b>${name}</b><small>${md(d)}(${WD[S.weekdayOf(d)]})</small></button>`; }).join('')}</div>
    <div class="nsdin"><input class="in" type="date" name="day" min="${S.addDays(today, 1)}" value="${cur && cur > today ? cur : workdayAfter(3)}" aria-label="다시 확인할 날 지정" required>
    <button class="btn primary" type="submit">이 날짜로</button></div>
    <p class="hint">그날 오늘 할 일에 올라옵니다. 빠른 날짜는 주말·공휴일이면 다음 근무일로 잡습니다.</p>
    <div class="nswb"><button type="button" class="btn" data-act="nsw-none">날짜 없이 대기만</button>${on ? '<button type="button" class="btn" data-act="nsw-off">대기 풀기</button>' : ''}</div></form>`);
  dlg.querySelector('.nsdq.cur, .nsdq')?.focus();
}
// day: 다시 확인할 날 | null(날짜 없이)
function setWait(t, s, since, day) {
  const today = S.workToday();
  s.wait = { since: since && since <= today ? since : today };
  if (day) placeSched(t, s, day);
  else { const c = schedOf(t, s); if (c) c.deleted_at = c.updated_at = new Date().toISOString(); }
}
function afterWait(t, msg) {
  touch(t); dlg.close(); renderSide();
  if (st.ui.page.kind === 'today') renderList();
  if (selTask() === t) refreshSec();
  toast(msg);
}
const waitForm = () => { const f = $('#nsWaitForm'), t = f && taskById(f.dataset.tid); return { f, t, s: t && stepById(t, f.dataset.sid) }; };
dlg.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="nsw-"]');
  if (!el) return;
  const { f, t, s } = waitForm();
  if (!s) { dlg.close(); return; }
  if (el.dataset.act === 'nsw-off') { delete s.wait; afterWait(t, '회신 대기를 풀었습니다'); return; }
  const day = el.dataset.act === 'nsw-pick' ? el.dataset.d : null;
  setWait(t, s, f.since.value, day);
  afterWait(t, day ? `회신 대기 · ${relDay(day)} 다시 확인` : '회신 대기로 표시했습니다');
});
dlg.addEventListener('submit', e => {
  if (e.target.id !== 'nsWaitForm') return;
  e.preventDefault();
  const { f, t, s } = waitForm(), day = f.day.value;
  if (!s) { dlg.close(); return; }
  if (!day || day <= S.workToday()) { toast('내일 이후 날짜를 고르세요'); return; }
  setWait(t, s, f.since.value, day);
  afterWait(t, `회신 대기 · ${relDay(day)} 다시 확인`);
});
// 오늘 할 일에서 완료·완료 취소할 때 today.js가 부른다. 바뀐 Task를 돌려준다(없으면 null)
export function syncStepFromCheck(c, done) {
  if (!c || !c.step_id || !c.task_id) return null;
  const t = taskById(c.task_id), s = t && stepById(t, c.step_id);
  if (!s) return null;
  if (done && !s.done_at) check(t, s);
  else if (!done && s.done_at) uncheck(t, s);
  else return null;
  return t;
}

// ---------- Next step·Task에서 오늘 할 일로 (v2.8.29) ----------
const linkedOpen = (t, s) => { schedOf(t, s); return S.liveChecks(st.doc).filter(c => !c.done_at && c.task_id === t.id && c.step_id === s.id); };
// 줄을 완료한 뒤 부른다. 이어진 오늘 할 일 항목(Keep·기간 안에 포함)도 완료한다
function checkDown(t, s, opts) {
  const r = linkedOpen(t, s).map(c => applyDone(c, true, opts));
  return { n: r.length, msg: r.map(x => x.msg).filter(Boolean).join(' · ') };
}
// 줄의 완료를 취소한 뒤 부른다. 오늘 완료한 항목만 되돌리고 지난 날의 기록은 그대로 둔다
function uncheckDown(t, s) {
  const c = S.liveChecks(st.doc).filter(x => x.done_at && x.done_day === S.workToday() && x.task_id === t.id && x.step_id === s.id)
    .sort((a, b) => (a.done_at < b.done_at ? 1 : -1))[0];
  if (c) applyDone(c, false);
  return !!c;
}
const dropChecks = cs => { const ts = new Date().toISOString(); for (const c of cs) c.deleted_at = c.updated_at = ts; return cs.map(c => c.id); };
export function restoreChecks(ids) {
  const ts = new Date().toISOString();
  for (const c of st.doc.checks) if (ids.includes(c.id) && c.deleted_at) { c.deleted_at = null; c.updated_at = ts; }
}
// Task를 완료·취소·삭제할 때: 연결된 남은 항목을 뺀다. 했는지는 알 수 없으므로 완료로 남기지 않는다. 뺀 항목 ID를 돌려준다
export const dropTaskChecks = t => dropChecks(S.liveChecks(st.doc).filter(c => !c.done_at && !c.rep && c.task_id === t.id));
// 실행 취소용. 동기화로 객체가 바뀔 수 있어 ID로 기억한다
let undoDel = null, undoFin = null;
export const finSnap = t => ({ status: t.status, completed_at: t.completed_at, review_on: t.review_on, review_kind: t.review_kind, next_step: t.next_step ? { ...t.next_step } : null });
// 완료·취소로 바꾼 뒤 부른다. snap: 바꾸기 전 finSnap. 뺀 개수를 돌려주고, 있으면 알린다
export function finishChecks(t, snap) {
  if (!S.isFin(t)) return 0;
  const ids = dropTaskChecks(t);
  if (!ids.length) return 0;
  undoFin = { tid: t.id, snap, ids };
  toast(`${t.status === 'done' ? 'Task를 완료했습니다' : 'Task를 취소했습니다'} · 오늘 할 일 ${ids.length}개를 함께 뺐습니다`, { act: 'nsu-fin', id: t.id, label: '실행 취소' });
  return ids.length;
}
function removeRow(t, s) {
  const i = stepsOf(t).indexOf(s), pinned = isPin(t, s) ? { ...t.next_step } : null, cs = linkedOpen(t, s);
  // 주기 관리로 바꾼 항목은 연결만 푼다
  for (const c of cs.filter(x => x.rep)) { delete c.step_id; delete c.step_auto; c.updated_at = new Date().toISOString(); }
  const ids = dropChecks(cs.filter(x => !x.rep));
  undoDel = { tid: t.id, step: { ...s }, i, pinned, ids };
  remove(t, s); save(t);
  toast(ids.length ? '삭제했습니다 · 오늘 할 일에서도 뺐습니다' : '삭제했습니다', { act: 'nsu-del', id: t.id, label: '실행 취소' });
}
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="nsu-"]');
  if (!el) return;
  $('#toast').hidden = true;
  const u = el.dataset.act === 'nsu-del' ? undoDel : undoFin, t = u && taskById(u.tid);
  undoDel = undoFin = null;
  if (!t) return;
  restoreChecks(u.ids);
  if (u.snap) Object.assign(t, u.snap);
  else if (!stepById(t, u.step.id)) {
    stepsOf(t).splice(u.i, 0, u.step);
    if (u.pinned && !nsOf(t)) t.next_step = u.pinned;
  }
  touch(t);
  if (st.ui.selectedId === t.id) renderPanel();
});

// ---------- 오늘 할 일에서 Task를 연결했을 때 (v2.8.24) ----------
// 항목의 task_id를 바꾼 뒤 today.js가 부른다. from: 바꾸기 전 Task ID(새 항목이면 null)
// - 앞 Task: 연결하면서 생긴 줄(step_auto)은 거두고, 직접 적었거나 원래 있던 줄은 남긴다
// - 새 Task: 거둔 줄을 옮기거나 새로 만든다. 같은 글의 남은 줄이 있으면 그 줄과 잇는다
//   주기 관리 항목, 이미 완료한 항목(옮기는 줄이 없을 때), 끝난 Task에는 만들지 않는다
// 돌려주는 값: { tasks: 바뀐 Task들, how: 'new' | 'same' | 'off' | '' }
export function relinkStep(c, from = null) {
  const tasks = [];
  let moved = null, how = '';
  if (c.step_id && from !== c.task_id) {
    const old = from && taskById(from), s = old && stepById(old, c.step_id);
    const shared = S.liveChecks(st.doc).some(x => x !== c && x.task_id === from && x.step_id === c.step_id);
    if (s && c.step_auto && !shared) { remove(old, s); tasks.push(old); moved = s; how = 'off'; }
    delete c.step_id; delete c.step_auto;
  }
  const t = c.task_id ? taskById(c.task_id) : null;
  if (!t || S.isFin(t) || c.rep || (c.done_at && !moved) || (c.step_id && stepById(t, c.step_id))) return { tasks, how };
  const text = clean(c.title);
  if (!text) return { tasks, how };
  const same = c.done_at ? null : openSteps(t).find(s => s.text === text);
  if (same) {
    if (moved?.wait && !same.wait) { same.wait = moved.wait; tasks.push(t); }
    c.step_id = same.id; delete c.step_auto;
    how = 'same';
  } else {
    const s = moved || { id: newId(), text, done_at: null, at: new Date().toISOString() };
    const a = stepsOf(t);
    let i = a.length;
    while (!s.done_at && i > 0 && a[i - 1].done_at) i--;
    a.splice(i, 0, s);
    c.step_id = s.id; c.step_auto = true;
    tasks.push(t);
    how = 'new';
  }
  return { tasks, how };
}
// 연결하면서 생긴 줄은 오늘 할 일에서 이름을 고치면 같이 고친다. 바뀐 Task를 돌려준다(없으면 null)
export function renameStepFromCheck(c) {
  const t = c.step_auto && c.task_id ? taskById(c.task_id) : null, s = t && stepById(t, c.step_id), v = clean(c.title);
  if (!s || !v || s.text === v) return null;
  s.text = v;
  if (isPin(t, s)) t.next_step.text = v;
  return t;
}

const md = d => { const [y, m, dd] = d.split('-'); return `${y === S.workToday().slice(0, 4) ? '' : y.slice(2) + '/'}${+m}/${+dd}`; };
function ageText(ns) {
  const d = ns.set_at ? S.dueDay(ns.set_at) : '';
  if (!d) return '';
  const n = S.dayDiff(d, S.workToday());
  return n <= 0 ? '오늘 지정' : `${md(d)} · ${n}일 전`;
}

// ---------- 목록 카드 (마일스톤 줄 오른쪽, 좁으면 아래 줄) ----------
export function nsChipHtml(t) {
  if (S.isFin(t)) return '';
  const ns = nsOf(t), n = openSteps(t).length;
  const ps = ns && stepById(t, ns.id), waits = openSteps(t).filter(isWaiting);
  const wtxt = s => `${waitDue(schedOf(t, s)) ? '확인할 때 · ' : '대기 '}${waitDays(s)}일째`;
  const wcls = s => (waitDue(schedOf(t, s)) ? ' due' : '');
  // 지정한 줄이 대기 중이면 그 칩을 대기 색으로. 다른 줄이 대기 중이면 가장 오래 기다린 것을 따로
  if (isWaiting(ps)) return `<span class="nsc wt${wcls(ps)}" title="회신 대기: ${esc(ps.text)}">${ic('wait')}<span class="nst">${esc(ps.text)}</span><b>${wtxt(ps)}</b></span><span class="nscn" title="Next step 남은 ${n}개"><i aria-hidden="true"></i>${n}</span>`;
  const w = waits.sort((a, b) => (a.wait.since < b.wait.since ? -1 : 1))[0];
  const wchip = !w ? '' : ns ? `<span class="nswt${wcls(w)}" title="회신 대기: ${esc(waits.map(x => x.text).join(', '))}">${ic('wait')}${wtxt(w)}</span>`
    : `<span class="nsc wt${wcls(w)}" title="회신 대기: ${esc(w.text)}">${ic('wait')}<span class="nst">${esc(w.text)}</span><b>${wtxt(w)}</b></span>`;
  const chip = ns ? `<span class="nsc" title="Next step: ${esc(ns.text)}">${ic('play')}<span class="nst">${esc(ns.text)}</span></span>` : '';
  const cnt = n ? `<span class="nscn" title="Next step 남은 ${n}개"><i aria-hidden="true"></i>${n}</span>` : '';
  return chip + wchip + cnt;
}

// ---------- 상세 ----------
let editFor = null, editId = null; // 글을 고치는 중인 Task·줄
let doneOpen = false;              // "완료 N개" 펼침 (이 화면에서만 기억)
let dragging = false;
function openRow(t, s) {
  const p = isPin(t, s);
  const body = editFor === t.id && editId === s.id
    ? `<input class="in xs" id="nsEd" maxlength="${NS_MAX}" value="${esc(s.text)}" aria-label="고칠 내용" enterkeyhint="done">`
    : `<button type="button" class="nsv" data-act="ns-ed" data-sid="${s.id}" title="눌러서 고치기">${p ? ic('play', '', 'nspin') : ''}${esc(s.text)}</button>${p ? `<span class="nsage">${ageText(t.next_step)}</span>` : ''}${isWaiting(s) ? waitChip(t, s) : schedChip(t, s)}`;
  return `<li class="nsi${p ? ' pin' : ''}" data-sid="${s.id}">
    <span class="tdgrip" data-grip title="끌어서 순서 변경 (Alt+↑/↓)">${ic('grip')}</span>
    <button type="button" class="tdck" data-act="ns-ck" data-sid="${s.id}" aria-label="“${esc(s.text)}” 완료"></button>
    <div class="nsb">${body}</div>
    <button type="button" class="icbtn xs" data-act="ns-menu" data-sid="${s.id}" aria-label="메뉴" aria-haspopup="menu">${ic('dots')}</button>
  </li>`;
}
function doneRow(s) {
  return `<li class="nsi fin" data-sid="${s.id}">
    <button type="button" class="tdck on" data-act="ns-unck" data-sid="${s.id}" aria-label="“${esc(s.text)}” 완료 취소">${ic('check')}</button>
    <div class="nsb"><span class="nsv">${esc(s.text)}</span></div>
    <button type="button" class="icbtn xs" data-act="ns-del" data-sid="${s.id}" aria-label="삭제">${ic('x')}</button>
  </li>`;
}
export function nsPanelHtml(t) {
  if (S.isFin(t)) return ''; // 끝난 Task에는 보이지 않는다
  const open = openSteps(t);
  const done = stepsOf(t).filter(s => s.done_at).sort((a, b) => (b.done_at > a.done_at ? 1 : -1));
  return `<div class="nshd"><span class="nsh">${ic('play')}Next step</span>${open.length ? `<span class="nscount">${open.length}개 남음</span>` : ''}</div>
    ${open.length ? `<ul class="nslist" id="nsList">${open.map(s => openRow(t, s)).join('')}</ul>` : ''}
    <input class="in xs nsaddin" id="nsAdd" maxlength="${NS_MAX}" placeholder="+ 할 일 조각 (Enter로 추가, 여러 줄 붙여 넣기 가능)" aria-label="Next step 추가" enterkeyhint="enter">
    ${done.length ? `<button type="button" class="nsfold" data-act="ns-fold" aria-expanded="${doneOpen}">${ic('chev')}완료 ${done.length}개</button>
      ${doneOpen ? `<ul class="nslist">${done.map(doneRow).join('')}</ul>` : ''}` : ''}`;
}
const refreshSec = focusSel => {
  const t = selTask(), sec = $('#nsSec');
  if (!t || !sec) return renderPanel();
  sec.innerHTML = nsPanelHtml(t);
  if (focusSel) { const el = $(`#nsSec ${focusSel}`); el?.focus(); if (el?.select && el.id === 'nsEd') el.select(); }
};
const save = (t, focusSel) => { touch(t); refreshSec(focusSel); };
function commitEdit(t) {
  const s = stepById(t, editId), v = $('#nsEd')?.value;
  editFor = editId = null;
  if (s && v !== undefined && rename(t, s, v)) save(t);
  else refreshSec();
}
function rowMenu(anchor, t, s) {
  const p = isPin(t, s), first = openSteps(t)[0] === s;
  openMenu(anchor, [
    p ? { label: '지정 해제', icon: ic('x'), onPick: () => { unpin(t); save(t); toast('Next step 지정을 풀었습니다'); } }
      : { label: 'Next step으로 지정', icon: ic('play'), onPick: () => { pin(t, s); save(t); toast('Next step으로 지정했습니다'); } },
    { label: schedOf(t, s) ? '오늘 할 일 날짜 바꾸기…' : '오늘 할 일로…', icon: ic('today'), onPick: () => schedDialog(t, s) },
    { label: isWaiting(s) ? '회신 대기 바꾸기…' : '회신 대기로…', icon: ic('wait'), onPick: () => waitDialog(t, s) },
    { label: '맨 위로', icon: ic('top'), disabled: first, onPick: () => { const ids = openSteps(t).map(x => x.id); ids.splice(ids.indexOf(s.id), 1); ids.unshift(s.id); reorder(t, ids); save(t); } },
    { label: '삭제', icon: ic('trash'), onPick: () => removeRow(t, s) },
  ]);
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="ns-"]');
  if (!el || el.disabled || !el.closest('#nsSec')) return;
  const t = selTask();
  if (!t) return;
  const s = el.dataset.sid ? stepById(t, el.dataset.sid) : null;
  switch (el.dataset.act) {
    case 'ns-ed': if (s) { editFor = t.id; editId = s.id; refreshSec('#nsEd'); } break;
    case 'ns-ck': if (s) {
      const p = isPin(t, s);
      check(t, s);
      const r = checkDown(t, s);
      save(t);
      if (r.n) renderPanel(); // 날짜별 체크·상태도 바뀔 수 있다
      toast([p ? '완료 · Next step 지정이 풀렸습니다' : '완료했습니다', r.n ? '오늘 할 일도 완료' : '', r.msg].filter(Boolean).join(' · '));
    } break;
    case 'ns-unck': if (s) { uncheck(t, s); const r = uncheckDown(t, s); save(t); if (r) { renderPanel(); toast('오늘 할 일도 완료를 취소했습니다'); } } break;
    case 'ns-del': if (s) removeRow(t, s); break;
    case 'ns-wait': if (s) waitDialog(t, s); break;
    case 'ns-menu': if (s) rowMenu(el, t, s); break;
    case 'ns-fold': doneOpen = !doneOpen; refreshSec('[data-act="ns-fold"]'); break;
  }
});
document.addEventListener('keydown', e => {
  const id = e.target.id;
  if ((id === 'nsAdd' || id === 'nsEd') && !e.isComposing) {
    const t = selTask();
    if (!t) return;
    if (id === 'nsAdd' && e.key === 'Enter') {
      e.preventDefault();
      if (addSteps(t, [e.target.value])) save(t, '#nsAdd');
    } else if (id === 'nsEd' && e.key === 'Enter') { e.preventDefault(); commitEdit(t); }
    else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (id === 'nsEd') { editFor = editId = null; refreshSec(); } else e.target.value = '';
    }
    return;
  }
  // 목록 안에서 Alt+↑/↓ 로 순서 변경
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    const li = e.target.closest?.('#nsList .nsi');
    const t = selTask();
    if (!li || !t) return;
    e.preventDefault();
    const ids = openSteps(t).map(s => s.id);
    const i = ids.indexOf(li.dataset.sid), j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorder(t, ids); save(t, `#nsList .nsi[data-sid="${li.dataset.sid}"] .tdck`);
  }
});
// 고치던 칸에서 벗어나면 저장
document.addEventListener('focusout', e => {
  if (e.target.id !== 'nsEd') return;
  const t = selTask();
  if (t && editFor === t.id) setTimeout(() => { if ($('#nsEd') && document.activeElement?.id !== 'nsEd') commitEdit(t); }, 0);
});
// 여러 줄을 붙여 넣으면 줄마다 하나씩
document.addEventListener('paste', e => {
  if (e.target.id !== 'nsAdd') return;
  const text = e.clipboardData?.getData('text') || '';
  if (!/[\r\n]/.test(text)) return;
  e.preventDefault();
  const t = selTask();
  if (t && addSteps(t, text.split(/\r?\n/).map(x => x.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ xX]?\])\s*/, '')))) save(t, '#nsAdd');
});
// 끌어서 순서 변경 (마우스·터치 공통, 손잡이로)
document.addEventListener('pointerdown', e => {
  const grip = e.target.closest('#nsList [data-grip]');
  if (!grip || e.button > 0) return;
  const t = selTask();
  if (!t) return;
  e.preventDefault();
  const li = grip.closest('.nsi'), list = li.parentElement, scroller = li.closest('.pb') || document.scrollingElement;
  dragging = true;
  li.classList.add('drag');
  let lastY = e.clientY, raf = 0;
  const startIds = [...list.children].map(x => x.dataset.sid).join();
  const place = y => {
    for (const sib of list.children) {
      if (sib === li) continue;
      const r = sib.getBoundingClientRect(), mid = r.top + r.height / 2;
      if (y < mid && sib.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_FOLLOWING) { list.insertBefore(li, sib); return; }
      if (y > mid && sib.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_PRECEDING) list.insertBefore(li, sib.nextSibling);
    }
  };
  const edge = () => {
    const r = scroller.getBoundingClientRect();
    const d = lastY < r.top + 48 ? -8 : lastY > r.bottom - 48 ? 8 : 0;
    if (d) { scroller.scrollTop += d; place(lastY); }
    raf = dragging ? requestAnimationFrame(edge) : 0;
  };
  raf = requestAnimationFrame(edge);
  const pid = e.pointerId;
  const move = ev => { if (ev.pointerId !== pid) return; ev.preventDefault(); lastY = ev.clientY; place(lastY); };
  const up = ev => {
    if (ev.pointerId !== pid) return;
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', up);
    cancelAnimationFrame(raf);
    dragging = false;
    li.classList.remove('drag');
    const ids = [...list.children].map(x => x.dataset.sid);
    if (ids.join() !== startIds) { reorder(t, ids); save(t); } else refreshSec();
  };
  document.addEventListener('pointermove', move, { passive: false });
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
});
// 다른 Task를 열면 편집 상태는 버린다
export const nsResetEdit = id => { if (editFor && editFor !== id) editFor = editId = null; };

// ---------- 작업 이력 입력 창 (v2.8.25) ----------
// 연결된 Task가 하나이고 끝나지 않은 Task일 때만 보인다. 위: 지금 지정한 줄 + "완료". 아래: 다음 Next step — 남은 줄에서 고르거나 새로 적는다
// 아무것도 안 고르면 그대로. 고르면 지정만 옮기고 앞 줄은 남은 줄로 둔다("완료"를 켰으면 완료). 줄 글 고치기·지정 해제는 Task 상세에서만
export function lgNsHtml() { return '<div class="fsec lgns" id="lgNsRow" hidden></div>'; }
let lgFor = null, lgMsg = '', lgPick = null, lgWaitOn = false; // lgPick: 고른 줄 ID, lgWaitOn: "회신 대기"를 직접 켰는지
export function refreshLgNs(taskIds) {
  const row = $('#lgNsRow');
  if (!row) return;
  const t = taskIds.length === 1 ? taskById(taskIds[0]) : null;
  if (!t || S.isFin(t)) { row.hidden = true; row.innerHTML = ''; lgFor = null; return; }
  if (lgFor === t.id && row.innerHTML) { row.hidden = false; return; }
  lgFor = t.id; lgPick = null; lgWaitOn = false;
  const ns = nsOf(t), rest = openSteps(t).filter(s => !isPin(t, s));
  row.dataset.tid = t.id;
  row.dataset.sid = ns ? ns.id : '';
  row.innerHTML = `<span class="fl">${ic('play')}Next step</span>
    ${ns ? `<div class="lgnow"><span class="t">${esc(ns.text)}</span><label class="nsoff"><input type="checkbox" id="lgNsOff">완료</label></div>` : ''}
    <label class="fl lgnx" for="lgNs">${ns ? '다음 Next step' : '지정할 Next step'} <small>(선택 · ${rest.length ? '아래에서 고르거나 새로 적기' : '다시 열면 바로 이어서 할 일'})</small></label>
    <input class="in xs" id="lgNs" maxlength="${NS_MAX}" placeholder="예: 센서 파일 테스트" enterkeyhint="done" autocomplete="off">
    ${rest.length ? `<div class="lgpk" role="group" aria-label="남은 할 일에서 고르기">${rest.map(s => `<button type="button" data-act="lgns-pick" data-sid="${s.id}" aria-pressed="false"><i class="rd" aria-hidden="true"></i><span class="t">${esc(s.text)}</span>${isWaiting(s) ? `<span class="nswt">${ic('wait')}대기 ${waitDays(s)}일째</span>` : schedChip(t, s)}</button>`).join('')}</div>` : ''}
    <div class="lgwt"><label class="nsoff"><input type="checkbox" id="lgNsWait">${ic('wait')}회신 대기</label>
    <select class="in xs" id="lgNsDay" aria-label="다시 확인할 날" hidden>${WAIT_QUICK.map(([n, name]) => { const d = workdayAfter(n); return `<option value="${d}"${n === 3 ? ' selected' : ''}>${name} ${md(d)}(${WD[S.weekdayOf(d)]}) 확인</option>`; }).join('')}<option value="">날짜 없이</option></select></div>`;
  row.hidden = false;
  syncLgNs();
}
export const resetLgNs = () => { lgFor = null; };
export const lgNsMsg = () => lgMsg;
// 저장하면 어떻게 되는지. cur: 창을 열 때 지정돼 있던 줄, done: 그 줄을 완료, next: 지정할 남은 줄, text: 새로 만들 글
function lgPlan() {
  const row = $('#lgNsRow'), inp = $('#lgNs');
  const t = row && !row.hidden && inp ? taskById(row.dataset.tid) : null;
  if (!t) return null;
  const cur = row.dataset.sid ? stepById(t, row.dataset.sid) : null;
  const done = !!(cur && $('#lgNsOff')?.checked), v = clean(inp.value);
  const open = openSteps(t).filter(s => !(done && s === cur));
  // 같은 글의 남은 줄이 있으면 새로 만들지 않고 그 줄을 지정한다
  const next = (v ? open.find(s => s.text === v) : open.find(s => s.id === lgPick)) || null;
  const keep = !next && !v && !done && cur && !cur.done_at ? cur : null;
  return { t, cur, done, next, text: next ? '' : v, target: next || keep };
}
// 고른 줄 표시와 "회신 대기"를 저장 뒤 지정될 줄에 맞춘다
function syncLgNs() {
  const p = lgPlan();
  if (!p) return;
  document.querySelectorAll('#lgNsRow [data-act="lgns-pick"]').forEach(b => b.setAttribute('aria-pressed', String(!!p.next && b.dataset.sid === p.next.id)));
  $('#lgNsRow .lgnow')?.classList.toggle('off', p.done);
  const w = $('#lgNsWait'), was = isWaiting(p.target);
  w.disabled = !p.target && !p.text;
  w.checked = !w.disabled && (lgWaitOn || was);
  $('#lgNsDay').hidden = !w.checked || was; // 이미 대기 중이면 날짜가 정해져 있다
}
// 이력 저장 때 호출. 바뀐 Task를 돌려준다(없으면 null). 알림 문구는 lgNsMsg()
export function applyLgNs() {
  lgMsg = '';
  const p = lgPlan();
  if (!p) return null;
  const { t, cur, done, next, text } = p, w = !!$('#lgNsWait')?.checked, msg = [];
  if (done && !cur.done_at) {
    check(t, cur); msg.push('Next step 완료');
    if (checkDown(t, cur, { mark: false }).n) { msg.push('오늘 할 일도 완료'); renderSide(); }
  }
  let x = p.target;
  if (text) { addSteps(t, [text]); x = openSteps(t).at(-1); }
  if (x && (text || next) && !isPin(t, x)) {
    msg.push(done ? '다음 Next step 지정' : nsOf(t) ? 'Next step 바꿈' : 'Next step 지정');
    pin(t, x);
  }
  // 회신 대기: 새로 켜면 이 이력의 날짜부터 기다린 것으로 본다. 이미 대기 중이면 그대로, 끄면 푼다
  if (x && w && !isWaiting(x)) {
    const day = $('#lgNsDay').value || null;
    if (day) setWait(t, x, $('#lgDate')?.value, day);
    else x.wait = { since: $('#lgDate')?.value || S.workToday() };
    renderSide();
    msg.push(`회신 대기${day ? ` · ${relDay(day)} 다시 확인` : ''}`);
  } else if (x && !w && isWaiting(x)) { delete x.wait; msg.push('회신 대기 풂'); }
  lgMsg = msg.join(' · ');
  return lgMsg ? t : null;
}
dlg.addEventListener('click', e => {
  const b = e.target.closest('[data-act="lgns-pick"]');
  if (!b) return;
  // 고른 줄을 한 번 더 누르면 고르기 취소
  lgPick = b.getAttribute('aria-pressed') === 'true' ? null : b.dataset.sid;
  $('#lgNs').value = '';
  syncLgNs();
});
document.addEventListener('input', e => {
  if (e.target.id === 'lgNs') { lgPick = null; syncLgNs(); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'lgNsWait') { lgWaitOn = e.target.checked; $('#lgNsDay').hidden = !lgWaitOn || isWaiting(lgPlan()?.target); }
  if (e.target.id === 'lgNsOff') syncLgNs();
});
document.addEventListener('keydown', e => {
  if (e.target.id === 'lgNs' && e.key === 'Enter' && !e.isComposing) e.preventDefault(); // Enter로 창이 저장되지 않게
});
