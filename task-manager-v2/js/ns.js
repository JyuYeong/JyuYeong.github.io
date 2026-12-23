// V7.7 다음 스텝 → v2.8.13 Next step 목록: Task마다 마일스톤보다 작은 "행동 조각"을 여러 줄 적어 두고, 했는지만 체크한다
// t.steps = [{ id, text, done_at, at }] — 배열 순서가 보이는 순서. 체크하면 done_at, 아래 "완료 N개"로 접힌다
// t.next_step = { id, text, set_at } | null — 목록 중 "지금 바로 할 것"으로 지정한 한 줄(카드 칩·필터·작업 이력 창에서 씀)
//   지정한 줄을 체크·삭제하면 지정이 풀린다(다음 줄을 자동으로 올리지 않는다). Task가 완료·취소되면 touch()에서 지정만 내린다
// 작업 이력과는 연동하지 않는다
// v2.8.14: 줄마다 "오늘 할 일로…"에서 날짜를 정한다(오늘·내일·모레·날짜 지정). 오늘 할 일 항목에 step_id를 남겨
//   줄 옆에 날짜를 보이고, 오늘 할 일에서 그 항목을 완료하면 이 줄도 완료(완료 취소면 되돌림)
import * as S from './store.js';
import { st, selTask, taskById, persist } from './state.js';
import { $, esc, ic, toast, openMenu, openDlg, dlg } from './util.js';
import { touch, renderPanel, renderSide, renderList } from './render.js';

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
  s.text = v;
  if (isPin(t, s)) t.next_step.text = v;
  // 날짜를 정해 둔 오늘 할 일 항목 이름도 같이
  const c = schedOf(t, s);
  if (c) { c.title = v; c.updated_at = new Date().toISOString(); persist(); }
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
  const c = live.find(x => x.step_id === s.id) || live.find(x => !x.step_id && x.title === s.text);
  if (c && !c.step_id) c.step_id = s.id;
  return c || null;
}
const WD = '일월화수목금토';
// 오늘 · 내일 · 모레 · 12/19(금)
export function relDay(d, today = S.todayKST()) {
  const n = S.dayDiff(today, d);
  if (n === 0) return '오늘';
  if (n === 1) return '내일';
  if (n === 2) return '모레';
  return `${md(d)}(${WD[S.weekdayOf(d)]})`;
}
// 오늘 할 일 항목의 날짜: Keep이면 다시 꺼낼 날, 아니면 오늘 목록에 있음
const schedDay = c => (c.keep ? c.day : S.todayKST());
function schedChip(t, s) {
  const c = schedOf(t, s);
  if (!c) return '';
  if (c.keep && !c.day) return '<span class="nsd" title="오늘 할 일 Keep(날짜 없음)">Keep</span>';
  if (S.isWinCheck(c)) return `<span class="nsd" title="기간 안에 ${md(c.win.from)}~${md(c.win.to)}">~${md(c.win.to)}</span>`;
  const d = schedDay(c), today = S.todayKST();
  return `<span class="nsd${d === today ? ' now' : ''}" title="오늘 할 일 ${md(d)}">${relDay(d, today)}</span>`;
}
function schedDialog(t, s) {
  const today = S.todayKST(), c = schedOf(t, s), cur = c && !S.isWinCheck(c) ? (c.keep ? c.day : today) : null;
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
  const today = S.todayKST();
  if (!day || day < today) { toast('오늘 이후 날짜를 고르세요'); return; }
  let c = schedOf(t, s);
  if (c) {
    S.placeCheck(st.doc, c, day);
    if (c.win) { delete c.win; delete c.win_today; c.updated_at = new Date().toISOString(); }
    if (c.title !== s.text) { c.title = s.text; c.updated_at = new Date().toISOString(); }
  } else {
    c = S.createCheck(st.doc, { title: s.text, task_id: t.id });
    if (!c) return;
    c.step_id = s.id;
    if (day > today) S.keepCheck(c, day);
  }
  persist(); dlg.close(); renderSide();
  if (st.ui.page.kind === 'today') renderList();
  if (selTask() === t) refreshSec();
  if (day === today) toast('오늘 할 일에 넣었습니다', { act: 'page-today', label: '오늘 할 일 보기' });
  else toast(`${relDay(day, today)} 할 일로 정했습니다`);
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

const md = d => { const [y, m, dd] = d.split('-'); return `${y === S.todayKST().slice(0, 4) ? '' : y.slice(2) + '/'}${+m}/${+dd}`; };
function ageText(ns) {
  const d = ns.set_at ? S.kstDateOf(ns.set_at) : '';
  if (!d) return '';
  const n = S.dayDiff(d, S.todayKST());
  return n <= 0 ? '오늘 지정' : `${md(d)} · ${n}일 전`;
}

// ---------- 목록 카드 (마일스톤 줄 오른쪽, 좁으면 아래 줄) ----------
export function nsChipHtml(t) {
  if (S.isFin(t)) return '';
  const ns = nsOf(t), n = openSteps(t).length;
  const chip = ns ? `<span class="nsc" title="Next step: ${esc(ns.text)}">${ic('play')}<span class="nst">${esc(ns.text)}</span></span>` : '';
  const cnt = n ? `<span class="nscn" title="Next step 남은 ${n}개"><i aria-hidden="true"></i>${n}</span>` : '';
  return chip + cnt;
}

// ---------- 상세 ----------
let editFor = null, editId = null; // 글을 고치는 중인 Task·줄
let doneOpen = false;              // "완료 N개" 펼침 (이 화면에서만 기억)
let dragging = false;
function openRow(t, s) {
  const p = isPin(t, s);
  const body = editFor === t.id && editId === s.id
    ? `<input class="in xs" id="nsEd" maxlength="${NS_MAX}" value="${esc(s.text)}" aria-label="고칠 내용" enterkeyhint="done">`
    : `<button type="button" class="nsv" data-act="ns-ed" data-sid="${s.id}" title="눌러서 고치기">${p ? ic('play', '', 'nspin') : ''}${esc(s.text)}</button>${p ? `<span class="nsage">${ageText(t.next_step)}</span>` : ''}${schedChip(t, s)}`;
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
    { label: '맨 위로', icon: ic('top'), disabled: first, onPick: () => { const ids = openSteps(t).map(x => x.id); ids.splice(ids.indexOf(s.id), 1); ids.unshift(s.id); reorder(t, ids); save(t); } },
    { label: '삭제', icon: ic('trash'), onPick: () => { remove(t, s); save(t); } },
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
    case 'ns-ck': if (s) { const p = isPin(t, s); check(t, s); save(t); toast(p ? '완료 · Next step 지정이 풀렸습니다' : '완료했습니다'); } break;
    case 'ns-unck': if (s) { uncheck(t, s); save(t); } break;
    case 'ns-del': if (s) { remove(t, s); save(t); } break;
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

// ---------- 작업 이력 입력 창 ----------
// 연결된 Task가 하나이고 끝나지 않은 Task일 때만 보인다. 지정한 줄을 미리 채워 두고,
// 그대로 두면 유지·고치면 그 줄 글을 고침·비우면 지정 해제·"완료"면 그 줄을 체크. 지정한 줄이 없을 때 적으면 새 줄로 추가하고 지정
export function lgNsHtml() { return '<div class="fsec lgns" id="lgNsRow" hidden></div>'; }
let lgFor = null, lgMsg = '';
export function refreshLgNs(taskIds) {
  const row = $('#lgNsRow');
  if (!row) return;
  const t = taskIds.length === 1 ? taskById(taskIds[0]) : null;
  if (!t || S.isFin(t)) { row.hidden = true; row.innerHTML = ''; lgFor = null; return; }
  if (lgFor === t.id && row.innerHTML) { row.hidden = false; return; }
  lgFor = t.id;
  const ns = nsOf(t);
  row.innerHTML = `<label class="fl" for="lgNs">${ic('play')}Next step <small>(선택 · 다시 열면 바로 이어서 할 일)</small></label>
    <div class="lgnsin"><input class="in xs" id="lgNs" maxlength="${NS_MAX}" value="${esc(ns ? ns.text : '')}" placeholder="예: 센서 파일 테스트" data-tid="${t.id}" enterkeyhint="done">
    ${ns ? '<label class="nsoff"><input type="checkbox" id="lgNsOff">완료</label>' : ''}</div>`;
  row.hidden = false;
}
export const resetLgNs = () => { lgFor = null; };
export const lgNsMsg = () => lgMsg;
// 이력 저장 때 호출. 바뀐 Task를 돌려준다(없으면 null). 알림 문구는 lgNsMsg()
export function applyLgNs() {
  lgMsg = '';
  const inp = $('#lgNs'), row = $('#lgNsRow');
  if (!inp || !row || row.hidden) return null;
  const t = taskById(inp.dataset.tid);
  if (!t) return null;
  const ns = nsOf(t), s = ns ? stepById(t, ns.id) : null, v = clean(inp.value);
  if (s && $('#lgNsOff')?.checked) { check(t, s); lgMsg = 'Next step 완료'; return t; }
  if (s) {
    if (!v) { unpin(t); lgMsg = 'Next step 지정 해제'; return t; }
    if (rename(t, s, v)) { lgMsg = 'Next step 고침'; return t; }
    return null;
  }
  if (!v) return null;
  addSteps(t, [v]);
  const a = openSteps(t);
  pin(t, a[a.length - 1]);
  lgMsg = 'Next step 지정';
  return t;
}
document.addEventListener('change', e => {
  if (e.target.id === 'lgNsOff') { const i = $('#lgNs'); if (i) i.disabled = e.target.checked; }
});
document.addEventListener('keydown', e => {
  if (e.target.id === 'lgNs' && e.key === 'Enter' && !e.isComposing) e.preventDefault(); // Enter로 창이 저장되지 않게
});
