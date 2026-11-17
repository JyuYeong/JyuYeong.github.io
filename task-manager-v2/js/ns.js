// V7.7 다음 스텝: Task마다 "다시 열면 바로 이어서 할 일" 한 건. 띄움(값 있음) / 내림(null)만 있고 완료 표시는 없다
// t.next_step = { text, set_at } | null — 교체는 덮어쓰기, 지난 값은 남기지 않는다(흐름은 작업 이력에 남음)
// Task가 완료·취소되면 touch()에서 자동으로 내린다
import * as S from './store.js';
import { st, selTask, taskById, persist } from './state.js';
import { $, esc, ic, toast } from './util.js';
import { touch, renderPanel, renderSide } from './render.js';

export const NS_MAX = 80;
export const nsOf = t => (t && t.next_step && t.next_step.text ? t.next_step : null);
export const hasNs = t => !!nsOf(t);
// 값이 바뀌었으면 true. 빈 문자열이면 내린다
export function setNs(t, text) {
  const v = String(text || '').replace(/\s+/g, ' ').trim().slice(0, NS_MAX);
  const cur = nsOf(t);
  if (!v) { if (!cur) return false; t.next_step = null; return true; }
  if (cur && cur.text === v) return false;
  t.next_step = { text: v, set_at: new Date().toISOString() };
  return true;
}
const md = d => { const [y, m, dd] = d.split('-'); return `${y === S.todayKST().slice(0, 4) ? '' : y.slice(2) + '/'}${+m}/${+dd}`; };
function ageText(ns) {
  const d = ns.set_at ? S.kstDateOf(ns.set_at) : '';
  if (!d) return '';
  const n = S.dayDiff(d, S.todayKST());
  return n <= 0 ? '오늘 정함' : `${md(d)} · ${n}일 전`;
}

// ---------- 목록 카드 (마일스톤 줄 오른쪽, 좁으면 아래 줄) ----------
export function nsChipHtml(t) {
  const ns = nsOf(t);
  if (!ns || S.isFin(t)) return '';
  return `<span class="nsc" title="다음 스텝: ${esc(ns.text)}">${ic('play')}<span class="nst">${esc(ns.text)}</span></span>`;
}

// ---------- 상세 ----------
let editFor = null; // 편집 중인 Task ID
export function nsPanelHtml(t) {
  const ns = nsOf(t);
  if (S.isFin(t)) return ''; // 끝난 Task에는 보이지 않는다
  if (editFor === t.id) {
    return `<div class="nsrow ed"><span class="nsh">${ic('play')}다음 스텝</span>
      <input class="in xs" id="nsIn" maxlength="${NS_MAX}" value="${esc(ns ? ns.text : '')}" placeholder="예: 센서 파일 테스트" aria-label="다음 스텝" enterkeyhint="done">
      <button type="button" class="btn xs primary" data-act="ns-save">저장</button><button type="button" class="btn xs" data-act="ns-cancel">취소</button></div>`;
  }
  if (!ns) return `<button type="button" class="nsadd" data-act="ns-edit">${ic('plus')}다음 스텝</button>`;
  return `<div class="nsrow"><span class="nsh">${ic('play')}다음 스텝</span>
    <button type="button" class="nsv" data-act="ns-edit" title="눌러서 바꾸기">${esc(ns.text)}</button>
    <span class="nsage">${ageText(ns)}</span>
    <span class="nsbtns"><button type="button" class="btn xs" data-act="ns-today" title="오늘 할 일에 이 Task 연결로 추가">${ic('today')}오늘 할 일로</button>
    <button type="button" class="icbtn xs" data-act="ns-edit" aria-label="다음 스텝 바꾸기">${ic('edit')}</button>
    <button type="button" class="icbtn xs" data-act="ns-clear" aria-label="다음 스텝 내리기" title="내리기">${ic('x')}</button></span></div>`;
}
const refreshSec = focusSel => {
  const t = selTask(), sec = $('#nsSec');
  if (!t || !sec) return renderPanel();
  sec.innerHTML = nsPanelHtml(t);
  if (focusSel) { const el = $(`#nsSec ${focusSel}`); el?.focus(); if (el?.select) el.select(); }
};
function commit(t) {
  const v = $('#nsIn')?.value ?? '';
  const had = hasNs(t);
  const changed = setNs(t, v);
  editFor = null;
  if (changed) touch(t);
  refreshSec();
  if (changed) toast(hasNs(t) ? (had ? '다음 스텝을 바꿨습니다' : '다음 스텝을 띄웠습니다') : '다음 스텝을 내렸습니다');
}
function sendToday(t) {
  const ns = nsOf(t);
  if (!ns) return;
  const dup = S.liveChecks(st.doc).some(c => !c.done_at && c.task_id === t.id && c.title === ns.text);
  if (dup) { toast('이미 오늘 할 일에 있습니다', { act: 'page-today', label: '오늘 할 일 보기' }); return; }
  S.createCheck(st.doc, { title: ns.text, task_id: t.id });
  persist(); renderSide();
  toast('오늘 할 일에 추가했습니다', { act: 'page-today', label: '오늘 할 일 보기' });
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="ns-"]');
  if (!el || el.disabled) return;
  const t = selTask();
  if (!t) return;
  switch (el.dataset.act) {
    case 'ns-edit': editFor = t.id; refreshSec('#nsIn'); break;
    case 'ns-cancel': editFor = null; refreshSec(); break;
    case 'ns-save': commit(t); break;
    case 'ns-clear': if (setNs(t, '')) { touch(t); refreshSec(); toast('다음 스텝을 내렸습니다'); } break;
    case 'ns-today': sendToday(t); break;
  }
});
document.addEventListener('keydown', e => {
  if (e.target.id !== 'nsIn' || e.isComposing) return;
  const t = selTask();
  if (!t) return;
  if (e.key === 'Enter') { e.preventDefault(); commit(t); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editFor = null; refreshSec(); }
});
// 다른 Task를 열면 편집 상태는 버린다
export const nsResetEdit = id => { if (editFor && editFor !== id) editFor = null; };

// ---------- 작업 이력 입력 창 ----------
// 연결된 Task가 하나이고 끝나지 않은 Task일 때만 보인다. 미리 지금 값을 채워 두고, 그대로 두면 유지·고치면 교체·비우거나 '내리기'면 내림
export function lgNsHtml() { return '<div class="fsec lgns" id="lgNsRow" hidden></div>'; }
let lgFor = null;
export function refreshLgNs(taskIds) {
  const row = $('#lgNsRow');
  if (!row) return;
  const t = taskIds.length === 1 ? taskById(taskIds[0]) : null;
  if (!t || S.isFin(t)) { row.hidden = true; row.innerHTML = ''; lgFor = null; return; }
  if (lgFor === t.id && row.innerHTML) { row.hidden = false; return; }
  lgFor = t.id;
  const ns = nsOf(t);
  row.innerHTML = `<label class="fl" for="lgNs">${ic('play')}다음 스텝 <small>(선택 · 다시 열면 바로 이어서 할 일)</small></label>
    <div class="lgnsin"><input class="in xs" id="lgNs" maxlength="${NS_MAX}" value="${esc(ns ? ns.text : '')}" placeholder="예: 센서 파일 테스트" data-tid="${t.id}" enterkeyhint="done">
    ${ns ? '<label class="nsoff"><input type="checkbox" id="lgNsOff">내리기</label>' : ''}</div>`;
  row.hidden = false;
}
export const resetLgNs = () => { lgFor = null; };
// 이력 저장 때 호출. 바뀐 Task를 돌려준다(없으면 null)
export function applyLgNs() {
  const inp = $('#lgNs'), row = $('#lgNsRow');
  if (!inp || !row || row.hidden) return null;
  const t = taskById(inp.dataset.tid);
  if (!t) return null;
  const off = $('#lgNsOff')?.checked;
  return setNs(t, off ? '' : inp.value) ? t : null;
}
document.addEventListener('change', e => {
  if (e.target.id === 'lgNsOff') { const i = $('#lgNs'); if (i) i.disabled = e.target.checked; }
});
document.addEventListener('keydown', e => {
  if (e.target.id === 'lgNs' && e.key === 'Enter' && !e.isComposing) e.preventDefault(); // Enter로 창이 저장되지 않게
});
