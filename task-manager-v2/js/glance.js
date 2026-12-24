// v2.8.23 챙길 Task: 지금 신경 쓰고 있지 않은데 위험한 Task만 골라 한 건씩 넘겨 보여 준다
// - Task 목록의 필터 행 가운데(#glance). 라벨을 고르면 그 라벨의 Task만. 쪽지 화면(첫 화면)에는 개수 칩만 둔다
// - 순서: 지연 → 판단·확인할 날이 됨 → 마감 7일 이내인데 7일 넘게 멈춤 → 마감 3일 이내. 한 Task는 가장 앞선 이유 하나로만
//   목록이 마감순이라 D-3은 바로 아래 카드와 겹친다. 그래서 목록에서 안 보이는 "멈춤"을 앞에 둔다
// - 뺀다: 오늘 할 일에 있는 것, 오늘 이력을 쓴 것, 판단일이 안 된 확인 대기·일시 정지, "오늘은 그만 보기"를 누른 것
import * as S from './store.js';
import { st, liveTasks, taskById, persist } from './state.js';
import { $, esc, ic, toast, openMenu } from './util.js';
import { inSideFilter, renderList, renderSide, renderPanel } from './render.js';
import { stepToToday } from './ns.js';

export const GLANCE_MAX = 5;
const SOON = 3, IDLE = 7, IDLE_DUE = 7, TURN_MS = 6000;

// 목록에서 제목이 짧게 잘리므로 "취약점 - ", "Sensor - " 같은 앞머리는 뺀다
const shortTitle = s => s.replace(/^\S{1,8}\s+-\s+(?=\S)/, '');
function reasonOf(t, today) {
  const due = S.dueOf(t), left = due ? S.dayDiff(today, due) : null;
  if (S.isReview(t)) return S.reviewDue(t, today) ? { k: 1, v: 0, tag: S.reviewKind(t) === 'paused' ? '확인' : '판단', cls: 'warn', sub: '다시 볼 날이 됐습니다' } : null;
  if (left !== null && left < 0) return { k: 0, v: left, tag: `지연 ${-left}일`, cls: 'late', sub: '' };
  if (left === null) return null;
  const from = [S.lastActivity(t), S.lastEventDate(t.id), t.start_date && t.start_date <= today ? t.start_date : '', S.kstDateOf(t.created_at)].filter(Boolean).sort().pop();
  const idle = from ? S.dayDiff(from, today) : 0;
  const dtxt = left === 0 ? '오늘 마감' : `D-${left}`;
  if (left <= IDLE_DUE && idle >= IDLE) return { k: 2, v: -idle, tag: `${idle}일째`, cls: 'idle', sub: `멈춤 · ${dtxt}` };
  if (left <= SOON) return { k: 3, v: left, tag: left === 0 ? '오늘' : `D-${left}`, cls: 'soon', sub: '마감' };
  return null;
}
// 전체 후보 (자르지 않은 것). scoped: 고른 라벨만
export function glanceItems(scoped) {
  if (!st.doc) return [];
  const today = S.todayKST(), wd = S.workToday(), off = new Set(S.glanceOff(st.doc));
  const busy = new Set(S.liveChecks(st.doc).filter(c => c.task_id && (S.isActiveCheck(c) || (S.isWinCheck(c) && c.win.from <= wd))).map(c => c.task_id));
  return liveTasks().filter(t => !S.isFin(t) && !off.has(t.id) && !busy.has(t.id) && (!scoped || inSideFilter(t)))
    .filter(t => (S.lastActivity(t) || '') < wd && (S.lastEventDate(t.id) || '') < wd)
    .map(t => ({ t, r: reasonOf(t, today) })).filter(x => x.r)
    .sort((a, b) => a.r.k - b.r.k || a.r.v - b.r.v || S.compareDefault(a.t, b.t));
}

let curId = null, timer = 0;
export function renderGlance(step = 0) {
  const el = $('#glance');
  if (!el) return;
  const list = glanceItems(true).slice(0, GLANCE_MAX);
  if (!list.length) { el.hidden = true; el.innerHTML = ''; el.dataset.key = ''; curId = null; return; }
  let i = list.findIndex(x => x.t.id === curId);
  i = i < 0 ? 0 : (i + step + list.length) % list.length;
  const { t, r } = list[i];
  const key = JSON.stringify([t.id, t.title, r, i, list.length]);
  const moved = curId !== t.id;
  curId = t.id;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.hidden = false;
  el.dataset.id = t.id;
  el.title = `${t.title}\n${r.tag}${r.sub ? ' ' + r.sub : ''} · 누르면 상세, 길게 누르거나 오른쪽 클릭하면 메뉴`;
  el.setAttribute('aria-label', `챙길 Task ${i + 1}/${list.length}: ${r.tag} ${r.sub}, ${t.title}`);
  el.innerHTML = `<span class="gli${moved ? ' turn' : ''}"><span class="glt ${r.cls}">${r.tag}</span>${r.sub ? `<span class="gls">${r.sub}</span>` : ''}<span class="gln">${esc(shortTitle(t.title))}</span></span>${list.length > 1 ? `<span class="glc">${i + 1}/${list.length}</span>` : ''}`;
}
// 손을 올려 두거나 메뉴를 연 동안에는 넘기지 않는다
function tick() {
  const el = $('#glance');
  if (!el || el.hidden || document.hidden || st.ui.page.kind !== 'list') return;
  if (el.matches(':hover') && matchMedia('(hover: hover)').matches) return;
  if (el.matches(':focus-visible') || document.querySelector('#menuRoot .pop')) return;
  renderGlance(1);
}

// 쪽지 화면의 개수 칩
export function glanceChipHtml() {
  const n = glanceItems(false).length;
  return n ? `<button type="button" class="glchip" data-act="glance-go" title="마감이 가깝거나 멈춰 있는 Task ${n}건 보기">챙길 Task ${n}</button>` : '';
}

function openGlanceMenu(el) {
  const t = taskById(el.dataset.id);
  if (!t) return;
  openMenu(el, [
    { head: true, label: t.title },
    { label: '상세 열기', onPick: () => { st.ui.selectedId = t.id; renderPanel(); renderList(); } },
    { label: '오늘 할 일로', icon: ic('today'), onPick: () => { const text = stepToToday(t); renderSide(); renderList(); if (st.ui.selectedId === t.id) renderPanel(); toast(`오늘 할 일에 넣었습니다 · ${text}`, { act: 'page-today', label: '오늘 할 일 보기' }); } },
    { label: '오늘은 그만 보기', icon: ic('eyeOff'), onPick: () => { S.addGlanceOff(st.doc, t.id); persist(); renderList(); toast('내일 다시 알려 드립니다'); } },
  ]);
}
export function initGlance() {
  const el = $('#glance');
  let press = 0, held = false;
  const stop = () => { clearTimeout(press); press = 0; };
  el.addEventListener('pointerdown', e => {
    held = false; stop();
    if (e.pointerType !== 'mouse') press = setTimeout(() => { held = true; navigator.vibrate?.(15); openGlanceMenu(el); }, 500);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, stop);
  el.addEventListener('contextmenu', e => { e.preventDefault(); if (!held) { stop(); held = e.pointerType === 'touch'; openGlanceMenu(el); } });
  // 길게 누른 뒤 손을 뗄 때 생기는 클릭은 버린다 (메뉴가 닫히거나 상세가 열리지 않게)
  el.addEventListener('click', e => { if (held) { held = false; e.preventDefault(); e.stopPropagation(); } });
  clearInterval(timer);
  timer = setInterval(tick, TURN_MS);
}
