// v2.8.27 흐름: 여러 Task를 가로지르는 처리 순서(청사진). 라벨 보기 맨 위와 흐름 화면(page.kind 'flow')에 그린다
// 데이터: core 문서의 flows (store.js "흐름" 참고). 흐름은 Task를 가리키기만 한다
// - "어디까지"(마일스톤·Next step 줄)와 회신 대기는 Task 쪽 값을 읽어 그때그때 계산한다. 흐름에는 복사해 두지 않는다
// - 흐름에서 Task의 상태·마일스톤·Next step·마감은 바꾸지 않는다. 마디를 끝낼 때 엮인 Task 전체에 작업 이력 한 건을 남길 수 있을 뿐이다
import * as S from './store.js';
import { st, taskById, persist, liveTasks } from './state.js';
import { $, esc, ic, stIcon, toast, openDlg, dlg, dlgIs, setDlgBody, openMenu } from './util.js';
import { findTasks, dayLabel, openComposer, scrollToLog } from './logs.js';
import { renderList, renderSide, renderPanel } from './render.js';
import { plainMd } from './md.js';
import { msOf } from './ms.js';
import { stepsOf, isWaiting, waitInfo, waitStepOf, relDay, checkWaitHtml } from './ns.js';

const doc = () => st.doc;
const now = () => new Date().toISOString();
const md = d => { const [y, m, dd] = d.split('-'); return `${y === S.todayKST().slice(0, 4) ? '' : y.slice(2) + '/'}${+m}/${+dd}`; };
const newId = () => 'Y' + Math.random().toString(36).slice(2, 8);
export const NODE_KINDS = { mail: '메일', do: '할 일', wait: '회신 대기' };
const KIND_ICON = { mail: 'mail', do: 'today', wait: 'wait' };

// ---------- 읽기 ----------
const nodeById = (f, nid) => f?.nodes.find(n => n.id === nid) || null;
const nodeTitle = n => n.title || (n.kind === 'mail' ? (n.to ? `${n.to}에게 메일` : '메일 보내기') : n.kind === 'wait' ? '회신 대기' : '할 일');
const curIndex = f => f.nodes.findIndex(n => !n.done);
// 이 마디 앞에서 마지막으로 끝낸 날 (없으면 흐름을 만든 날). 자동으로 읽는 회신 대기는 이날 이후 것만 본다
const sinceOf = (f, i) => f.nodes.slice(0, i).map(n => n.done).filter(Boolean).sort().pop() || S.dueDay(f.created_at);
// 회신 대기 마디가 보고 있는 Next step 줄. 직접 고르지 않았으면 그 Task에서 새로 시작한 대기 (기다리는 중인 것 먼저)
function waitStep(f, i, k, t) {
  if (k.until) return stepsOf(t).find(s => s.id === k.until.id) || null;
  const from = sinceOf(f, i), a = stepsOf(t).filter(s => s.wait?.since && s.wait.since >= from);
  return a.find(isWaiting) || a.sort((x, y) => (x.done_at < y.done_at ? 1 : -1))[0] || null;
}
// 연결 하나의 상태: ok true(됨) | false(아직) | null(조건 없음)
function linkState(f, i, k) {
  const n = f.nodes[i], t = taskById(k.tid);
  if (!t) return { t: null, ok: null, icon: 'x', text: '삭제된 Task' };
  if (n.kind === 'wait') {
    const s = waitStep(f, i, k, t);
    if (s?.done_at) return { t, ok: true, icon: 'check', text: `회신 받음 ${md(S.dueDay(s.done_at))}` };
    if (S.isFin(t)) return { t, ok: true, icon: 'check', text: t.status === 'done' ? 'Task 완료' : 'Task 취소' };
    if (isWaiting(s)) {
      const w = waitInfo(t, s);
      return { t, ok: false, icon: 'wait', cls: w.due ? 'due' : '', text: `대기 ${w.days}일째${w.due ? ' · 확인할 때' : w.day ? ` · ${relDay(w.day)} 확인` : ''}` };
    }
    if (k.until) return { t, ok: false, icon: 'dotc', cls: s ? '' : 'warn', text: s ? `${s.text}` : `지워진 줄: ${k.until.text}` };
    return { t, ok: false, icon: 'dotc', text: n.done ? '' : '아직 회신 대기로 표시하지 않음' };
  }
  if (!k.until) return { t, ok: null, icon: S.isFin(t) ? 'check' : 'dotp', text: S.isFin(t) ? (t.status === 'done' ? 'Task 완료' : 'Task 취소') : '' };
  const ms = k.until.k === 'ms', x = ms ? msOf(t).find(m => m.id === k.until.id) : stepsOf(t).find(s => s.id === k.until.id);
  const name = x ? (ms ? x.name : x.text) : k.until.text;
  const at = x && (ms ? x.done || x.passed : x.done_at && S.dueDay(x.done_at));
  if (at) return { t, ok: true, icon: 'check', text: `${name} · ${ms && x.passed && !x.done ? 'pass ' : ''}${md(at)}` };
  if (S.isFin(t)) return { t, ok: true, icon: 'check', text: t.status === 'done' ? 'Task 완료' : 'Task 취소' };
  if (!x) return { t, ok: false, icon: 'dotc', cls: 'warn', text: `지워진 ${ms ? '단계' : '줄'}: ${name}` };
  const w = !ms && isWaiting(x) ? waitInfo(t, x) : null;
  return { t, ok: false, icon: 'dotc', text: w ? `${name} · ${w.days}일째` : `${name}까지` };
}
function nodeState(f, i) {
  const links = f.nodes[i].links.map(k => ({ k, s: linkState(f, i, k) }));
  const gates = links.filter(x => x.s.ok !== null), ok = gates.filter(x => x.s.ok).length;
  return { links, need: gates.length, ok, ready: gates.length > 0 && ok === gates.length };
}
// 끝낸 마디에 "여기서 끝"으로 적어 둔, 아직 완료하지 않은 Task
const endTasks = f => [...new Set(f.nodes.filter(n => n.done).flatMap(n => n.links.filter(k => k.end).map(k => k.tid)))].map(taskById).filter(t => t && !S.isFin(t));
const isOpen = f => !f.nodes.length || curIndex(f) >= 0 || endTasks(f).length > 0;
const labelOfFlow = f => (f.label_id ? S.labelById(doc(), f.label_id) : null);
const byNew = (a, b) => (a.created_at < b.created_at ? 1 : -1);
export const openFlows = () => S.liveFlows(doc()).filter(isOpen).sort(byNew);

// 이 Task가 앞으로 나올 마디. 여러 흐름이면 먼저 닥칠 것(지금 마디와 가까운 것)부터
function placesOf(t) {
  if (S.isFin(t)) return [];
  return S.liveFlows(doc()).map(f => {
    const cur = curIndex(f), i = f.nodes.findIndex(n => !n.done && n.links.some(k => k.tid === t.id));
    return i < 0 ? null : { f, n: f.nodes[i], i, gap: i - cur };
  }).filter(Boolean).sort((a, b) => a.gap - b.gap || byNew(a.f, b.f));
}
// 카드 칩: 가장 먼저 닥칠 흐름 하나만
export function flowChip(t) {
  const a = placesOf(t);
  if (!a.length) return '';
  const { f, n, gap } = a[0];
  return `<button type="button" class="flchip${gap ? '' : ' cur'}" data-act="fl-open" data-id="${f.id}" title="흐름: ${esc(f.name)} · ${gap ? '이후 마디' : '지금 마디'}: ${esc(nodeTitle(n))}${a.length > 1 ? ` (흐름 ${a.length}개에 있음)` : ''}">${ic('flow')}<span>${esc(nodeTitle(n))}</span></button>`;
}
// Task 상세: 속해 있는 흐름을 모두
export function flowPanelHtml(t) {
  const a = placesOf(t);
  if (!a.length) return '';
  return `<section class="psec flsec">${a.map(({ f, n, i, gap }) => `<button type="button" class="flrow" data-act="fl-open" data-id="${f.id}">${ic('flow')}<span class="t"><b>${esc(f.name)}</b><small>${gap ? '이후' : '지금'} · ${i + 1}. ${esc(nodeTitle(n))}</small></span>${ic('chevR')}</button>`).join('')}</section>`;
}

// ---------- 카드 그리기 ----------
const toggled = new Set(); // 이번 세션에 기본과 반대로 펼치거나 접은 것 (흐름 ID, 마디 ID)
const ICON = { check: () => ic('check'), wait: () => ic('wait'), x: () => ic('x'), dotc: () => '<i class="flo"></i>', dotp: () => '<i class="flp"></i>' };
function linkRow({ k, s }, done) {
  return `<li class="fll${s.ok ? ' ok' : ''}${s.cls ? ' ' + s.cls : ''}">
    <span class="fli" aria-hidden="true">${ICON[done && !s.ok ? 'dotp' : s.icon]()}</span>
    <div class="flt"><span class="flt1">${s.t ? `<button type="button" class="fltt" data-act="open" data-id="${k.tid}" title="${esc(s.t.title)} (${k.tid})">${esc(s.t.title)}</button>` : '<span class="fltt gone">삭제된 Task</span>'}${s.t && s.text && !(done && !s.ok) ? `<span class="flu">${esc(s.text)}</span>` : ''}${k.end ? '<span class="flend">여기서 끝</span>' : ''}</span>
    ${k.note ? `<span class="flnote">${esc(k.note)}</span>` : ''}</div></li>`;
}
function badge(n, s, cur) {
  if (n.done) return `<span class="flb done">${md(n.done)}</span>`;
  if (!s.need) return '';
  if (s.ready) return `<span class="flb ready">${n.kind === 'mail' ? '보낼 수 있음' : n.kind === 'wait' ? '회신 모두 받음' : '할 수 있음'}</span>`;
  return `<span class="flb${cur ? ' cur' : ''}">${n.kind === 'wait' ? '회신' : '준비'} ${s.ok}/${s.need}</span>`;
}
function nodeHtml(f, i) {
  const n = f.nodes[i], s = nodeState(f, i), cur = i === curIndex(f);
  const open = n.done ? toggled.has(n.id) : true;
  const people = [n.title || n.cc ? n.to : '', n.cc ? `참조 ${n.cc}` : ''].filter(Boolean).join(' · '); // 제목이 “○○에게 메일”뿐이면 겹치므로 뺀다
  const logs = (n.log_ids || []).map(x => S.logById(st.logs, x)).filter(Boolean);
  const ends = n.done ? n.links.filter(k => k.end).map(k => taskById(k.tid)).filter(t => t && !S.isFin(t)) : [];
  const attrs = `data-fid="${f.id}" data-nid="${n.id}"`;
  return `<li class="fln${n.done ? ' done' : ''}${cur ? ' cur' : ''}${!n.done && s.ready ? ' ready' : ''}">
    ${n.done ? `<span class="flno" title="${md(n.done)} 끝냄">${ic('check')}</span>` : `<button type="button" class="flno" data-act="fl-done" ${attrs} aria-label="${i + 1}번째 마디 “${esc(nodeTitle(n))}” 끝내기" title="눌러서 끝내기">${i + 1}</button>`}
    <div class="flb1"><div class="flh2">${n.done ? `<button type="button" class="flnt" data-act="fl-node-toggle" data-nid="${n.id}" aria-expanded="${open}">${esc(nodeTitle(n))}</button>` : `<span class="flnt">${esc(nodeTitle(n))}</span>`}${badge(n, s, cur)}
      <button type="button" class="icbtn xs" data-act="fl-node-menu" ${attrs} aria-label="마디 메뉴" aria-haspopup="menu">${ic('dots')}</button></div>
    ${people && open ? `<p class="flpp">${ic('mail')}${esc(people)}</p>` : ''}
    ${open && s.links.length ? `<ul class="flls">${s.links.map(x => linkRow(x, !!n.done)).join('')}</ul>` : ''}
    ${logs.length && open ? `<div class="fllogs">${logs.map(l => `<button type="button" class="lnk fllog" data-act="fl-log" data-id="${l.id}">${ic('note')}${dayLabel(l.work_date)} 이력${logs.length > 1 && l.task_ids.length === 1 && taskById(l.task_ids[0]) ? ` · ${esc(taskById(l.task_ids[0]).title)}` : ' 보기'}</button>`).join('')}</div>` : ''}
    ${ends.length ? `<div class="flends"><b>완료 처리할 Task ${ends.length}건</b>${ends.map(t => `<button type="button" data-act="open" data-id="${t.id}">${stIcon(S.displayStatus(t))}<span>${esc(t.title)}</span></button>`).join('')}</div>` : ''}
    </div></li>`;
}
// 머리줄에 보이는 지금 상황 한 줄
function flowNow(f) {
  const i = curIndex(f);
  if (!f.nodes.length) return '마디를 추가하세요';
  if (i < 0) { const e = endTasks(f).length; return e ? `완료 처리할 Task ${e}건` : '모두 끝남'; }
  const s = nodeState(f, i);
  return `${i + 1}/${f.nodes.length} · ${nodeTitle(f.nodes[i])}${s.need ? ` · ${s.ready ? '준비됨' : `${s.ok}/${s.need}`}` : ''}`;
}
function flowCard(f, open, fixed = false) {
  const l = labelOfFlow(f);
  return `<article class="flow${isOpen(f) ? '' : ' fin'}">
    <div class="flh">${fixed ? '' : `<button type="button" class="icbtn xs flx" data-act="fl-toggle" data-id="${f.id}" aria-expanded="${open}" aria-label="${esc(f.name)} ${open ? '접기' : '펼치기'}">${ic('chev')}</button>`}
      <button type="button" class="flname" data-act="${fixed ? 'fl-edit' : 'fl-toggle'}" data-id="${f.id}"${fixed ? ' title="이름·라벨 고치기"' : ''}><b>${esc(f.name)}</b><small>${esc(flowNow(f))}</small></button>
      ${fixed && l ? `<button type="button" class="tdlb" data-act="label-view" data-id="${l.id}"><span class="dot" style="background:${esc(l.color)}"></span><span>${esc(l.name)}</span></button>` : ''}
      <button type="button" class="icbtn xs" data-act="fl-menu" data-id="${f.id}" aria-label="흐름 메뉴" aria-haspopup="menu">${ic('dots')}</button></div>
    ${open ? `${f.nodes.length ? `<ol class="flns">${f.nodes.map((_, i) => nodeHtml(f, i)).join('')}</ol>` : '<p class="hint">할 일을 순서대로 적습니다. 마디마다 필요한 Task와 어디까지 되어야 하는지를 고르세요.</p>'}
      <button type="button" class="btn xs fladd" data-act="fl-node-new" data-id="${f.id}">${ic('plus')}마디 추가</button>` : ''}</article>`;
}

// 라벨 보기의 흐름 구역 (labelId 'none': 라벨 없는 흐름)
let showFin = false;
export function flowSection(labelId) {
  const all = S.liveFlows(doc()).filter(f => (labelOfFlow(f)?.id || 'none') === labelId).sort(byNew);
  if (!all.length && labelId === 'none') return '';
  const on = all.filter(isOpen), fin = all.filter(f => !isOpen(f));
  // 진행 중인 흐름이 하나면 펼쳐 두고, 여럿이면 접어서 지금 상황만 보인다
  const card = f => flowCard(f, (on.length === 1 && on[0] === f) !== toggled.has(f.id));
  return `<section class="pgs flpg"><h3>${ic('flow')}흐름 ${on.length ? `<span class="n">${on.length}</span>` : ''}<button type="button" class="btn xs lgadd" data-act="fl-new" data-label="${labelId === 'none' ? '' : labelId}">${ic('plus')}흐름 추가</button></h3>
    ${on.map(card).join('') || '<p class="hint">여러 Task를 묶어 처리할 순서를 적어 두는 곳입니다. 예: 세 건을 확인해 메일 → 회신 대기 → 이어서 진행.</p>'}
    ${fin.length ? `<button type="button" class="gh tdh" data-act="fl-fin" aria-expanded="${showFin}">${ic('chev')}끝난 흐름<span class="n">${fin.length}</span></button>${showFin ? fin.map(card).join('') : ''}` : ''}</section>`;
}
// 대시보드: 진행 중인 흐름 한 줄씩
export function flowDashHtml() {
  const a = openFlows();
  if (!a.length) return '';
  return `<section class="pgs"><h3>${ic('flow')}진행 중인 흐름 <span class="n">${a.length}</span></h3>${a.map(f => { const l = labelOfFlow(f); return `<button type="button" class="flrow" data-act="fl-open" data-id="${f.id}"><span class="dot" style="background:${l ? esc(l.color) : 'var(--dot)'}"></span><span class="t"><b>${esc(f.name)}</b><small>${esc(flowNow(f))}</small></span>${ic('chevR')}</button>`; }).join('')}</section>`;
}
export function flowPageHtml(id) {
  const f = S.flowById(doc(), id), l = f && labelOfFlow(f);
  const back = l ? `data-act="label-view" data-id="${l.id}" aria-label="${esc(l.name)} 라벨 보기로"` : 'data-act="page-dash" aria-label="대시보드로"';
  return `<div class="pgh"><button type="button" class="icbtn" ${back}>${ic('chevL')}</button><h2>${f ? '흐름' : '흐름을 찾을 수 없습니다'}</h2></div>${f ? `<div class="flpg">${flowCard(f, true, true)}</div>` : ''}`;
}

// ---------- 오늘 할 일 ----------
// 준비가 끝난 지금 마디와, 같은 마디에서 확인할 날이 된 회신 대기(2건 이상)를 묶어 보인다
// 따로 항목을 만들지 않고 계산해서 그린다. 묶은 항목(ids)은 오늘 목록에서 뺀다
export function flowToday() {
  const ids = new Set();
  let html = '';
  const act = S.activeChecks(doc()).filter(c => S.spaceOf(c) === 'work' && waitStepOf(c));
  for (const f of openFlows()) {
    const cur = curIndex(f);
    f.nodes.forEach((n, i) => {
      if (n.done) return;
      const head = extra => `<div class="fltdh"><button type="button" class="fltdt" data-act="fl-open" data-id="${f.id}">${ic(KIND_ICON[n.kind])}<span class="t"><b>${esc(nodeTitle(n))}</b><small>${esc(f.name)}</small></span></button>${extra}</div>`;
      if (n.kind === 'wait') {
        const rows = n.links.map(k => { const t = taskById(k.tid), s = t && waitStep(f, i, k, t); return s && act.find(c => !ids.has(c.id) && c.task_id === t.id && c.step_id === s.id); }).filter(Boolean);
        if (rows.length > 1) {
          rows.forEach(c => ids.add(c.id));
          html += `<div class="fltd">${head(`<span class="flb cur">확인할 회신 ${rows.length}건</span>`)}<ul class="tdlist">${rows.map(c => `<li class="td" data-cid="${c.id}">
            <button type="button" class="tdck" data-act="td-done" data-cid="${c.id}" aria-label="“${esc(c.title)}” 회신 받음"></button>
            <div class="tdb"><span class="tdt">${esc(c.title)}</span><span class="tdm">${checkWaitHtml(c)}<button type="button" class="tdtask" data-act="open" data-id="${c.task_id}">${stIcon(S.displayStatus(taskById(c.task_id)))}<span>${esc(taskById(c.task_id).title)}</span></button></span></div>
            <button type="button" class="btn xs tdrb" data-act="td-wait" data-cid="${c.id}">더 기다리기</button>
            <button type="button" class="icbtn xs" data-act="td-menu" data-cid="${c.id}" aria-label="메뉴" aria-haspopup="menu">${ic('dots')}</button></li>`).join('')}</ul></div>`;
          return;
        }
      }
      if (i === cur && nodeState(f, i).ready) html += `<div class="fltd rdy">${head(`<button type="button" class="btn xs" data-act="fl-done" data-fid="${f.id}" data-nid="${n.id}">${n.kind === 'mail' ? '보냈음' : '끝내기'}</button>`)}</div>`;
    });
  }
  return { ids, html: html ? `<section class="tdsec fltds"><div class="gh">${ic('flow')}흐름</div>${html}</section>` : '' };
}

// ---------- 저장 ----------
function save(f, { panel = true } = {}) {
  f.updated_at = now();
  persist(); renderList(); renderSide();
  if (panel && st.ui.selectedId) renderPanel();
}
function goFlow(id) { st.ui.page = { kind: 'flow', id }; renderList(); renderSide(); $('#page').scrollTop = 0; }

// ---------- 흐름 이름·라벨 ----------
function flowDialog(f, labelId = null) {
  const cur = f ? f.label_id : labelId;
  openDlg('flow', f ? '흐름 고치기' : '새 흐름', `<form id="flForm" data-id="${f ? f.id : ''}" class="dlg-b" style="padding:0" autocomplete="off">
    <input class="in" name="name" maxlength="60" value="${f ? esc(f.name) : ''}" placeholder="흐름 이름 (예: 12월 요청 건 회신)" aria-label="흐름 이름" required>
    <label class="fl" for="flLabel">라벨</label>
    <select class="in" id="flLabel" name="label"><option value="">라벨 없음</option>${S.liveLabels(doc()).filter(l => !l.archived || l.id === cur).map(l => `<option value="${l.id}"${l.id === cur ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
    <p class="hint">이 라벨의 라벨 보기 맨 위에 보입니다. Task는 다른 라벨 것도 넣을 수 있습니다.</p>
    <button class="btn primary" type="submit">${f ? '저장' : '만들기'}</button></form>`);
  dlg.querySelector('input').focus();
}

// ---------- 마디 편집 ----------
let draft = null; // { fid, nid(새 마디면 null), at(넣을 자리), kind, title, to, cc, links, q }
function nodeDialog(f, n, at) {
  draft = n ? { fid: f.id, nid: n.id, at: f.nodes.indexOf(n), kind: n.kind, title: n.title, to: n.to || '', cc: n.cc || '', links: n.links.map(k => ({ ...k })), q: '' }
    : { fid: f.id, nid: null, at, kind: 'mail', title: '', to: '', cc: '', links: [], q: '' };
  // 메일 바로 다음에 넣는 마디는 대개 그 회신 대기
  if (!n && f.nodes[at - 1]?.kind === 'mail') draft.kind = 'wait';
  openDlg('flnode', n ? '마디 고치기' : '마디 추가', nodeForm());
  if (innerWidth >= 700) $('#flTitle')?.focus();
}
// 앞 마디의 Task 중 아직 넣지 않은 것 ("여기서 끝"은 뺀다)
function prevLinks(f) {
  const p = f.nodes[draft.at - 1];
  return p ? p.links.filter(k => !k.end && taskById(k.tid) && !draft.links.some(x => x.tid === k.tid)) : [];
}
function untilOptions(t, k) {
  const v = k.until ? `${k.until.k}:${k.until.id}` : '';
  const opt = (val, name) => `<option value="${val}"${val === v ? ' selected' : ''}>${esc(name)}</option>`;
  const steps = stepsOf(t).filter(s => !s.done_at || v === 'st:' + s.id);
  const stg = steps.length ? `<optgroup label="Next step">${steps.map(s => opt('st:' + s.id, s.text + (s.done_at ? ' (완료)' : isWaiting(s) ? ' (대기 중)' : ''))).join('')}</optgroup>` : '';
  const ms = draft.kind === 'wait' ? [] : msOf(t);
  const msg = ms.length ? `<optgroup label="마일스톤">${ms.map(m => opt('ms:' + m.id, m.name + (m.done ? ' (완료)' : m.passed ? ' (pass)' : ''))).join('')}</optgroup>` : '';
  const known = !v || (k.until.k === 'ms' ? ms.some(m => m.id === k.until.id) : steps.some(s => s.id === k.until.id));
  return opt('', draft.kind === 'wait' ? '이 Task의 회신 대기 (자동)' : '정하지 않음 (대상만)') + msg + stg + (known ? '' : opt(v, `지워짐: ${k.until.text}`));
}
function linksHtml() {
  return draft.links.map((k, i) => {
    const t = taskById(k.tid);
    return `<li class="fle" data-i="${i}"><div class="fleh">${t ? stIcon(S.displayStatus(t)) : ''}<span class="t">${t ? esc(t.title) : '삭제된 Task'}</span><button type="button" class="icbtn xs" data-act="fln-del" data-i="${i}" aria-label="마디에서 빼기" title="마디에서 빼기">${ic('x')}</button></div>
      ${t ? `<select class="in xs" data-lf="until" aria-label="어디까지">${untilOptions(t, k)}</select>
      <div class="fler"><input class="in xs" data-lf="note" maxlength="100" value="${esc(k.note || '')}" placeholder="메모 (선택)" aria-label="메모"><label class="flck"><input type="checkbox" data-lf="end"${k.end ? ' checked' : ''}>여기서 끝</label></div>` : ''}</li>`;
  }).join('');
}
function sugHtml() {
  const f = S.flowById(doc(), draft.fid), has = draft.links.map(k => k.tid);
  let list;
  if (draft.q.trim()) list = findTasks(draft.q, has).slice(0, 8).map(x => x.t);
  else {
    const inFlow = new Set(f.nodes.flatMap(n => n.links.map(k => k.tid)));
    list = liveTasks().filter(t => !S.isFin(t) && !has.includes(t.id) && (inFlow.has(t.id) || (f.label_id && t.label_ids.includes(f.label_id))))
      .sort((a, b) => inFlow.has(b.id) - inFlow.has(a.id) || S.compareDefault(a, b)).slice(0, 5);
  }
  if (!list.length) return draft.q.trim() ? '<p class="hint">맞는 Task가 없습니다</p>' : '';
  return list.map(t => `<button type="button" class="sug" data-act="fln-add" data-id="${t.id}">${stIcon(S.displayStatus(t))}<span class="t">${esc(t.title)}</span><span class="sub">${t.id}</span></button>`).join('');
}
function nodeForm() {
  const f = S.flowById(doc(), draft.fid), prev = prevLinks(f), mail = draft.kind === 'mail';
  const people = [...new Set(S.liveFlows(doc()).flatMap(x => x.nodes.flatMap(n => [n.to, n.cc])).filter(Boolean))];
  const ph = mail ? '제목 (비우면 “받는 사람에게 메일”)' : draft.kind === 'wait' ? '누구의 회신인가요? (비우면 “회신 대기”)' : '무엇을 하나요?';
  return `<form id="flNodeForm" class="dlg-b" style="padding:0" autocomplete="off">
    <div class="seg xs" role="group" aria-label="마디 종류">${Object.entries(NODE_KINDS).map(([v, l]) => `<button type="button" data-act="fln-kind" data-v="${v}" aria-pressed="${draft.kind === v}">${l}</button>`).join('')}</div>
    <input class="in" id="flTitle" data-nf="title" maxlength="80" value="${esc(draft.title)}" placeholder="${ph}" aria-label="마디 제목">
    ${mail ? `<div class="flto"><input class="in xs" data-nf="to" list="flPeople" maxlength="60" value="${esc(draft.to)}" placeholder="받는 사람" aria-label="받는 사람"><input class="in xs" data-nf="cc" list="flPeople" maxlength="60" value="${esc(draft.cc)}" placeholder="참조 (선택)" aria-label="참조"></div><datalist id="flPeople">${people.map(p => `<option value="${esc(p)}">`).join('')}</datalist>` : ''}
    <div class="fsec"><span class="fl">${draft.kind === 'wait' ? '회신을 기다리는 Task' : '필요한 Task와 어디까지'}</span>
      ${draft.links.length ? `<ul class="fles">${linksHtml()}</ul>` : ''}
      ${prev.length ? `<button type="button" class="btn xs flprev" data-act="fln-prev">${ic('plus')}앞 마디의 Task ${prev.length}건 넣기</button>` : ''}
      <input class="in xs" type="search" id="flQ" value="${esc(draft.q)}" placeholder="Task 찾기 (기억나는 단어 아무거나)" aria-label="넣을 Task 찾기">
      <div class="lgsug" id="flSug">${sugHtml()}</div></div>
    <p class="hint">${draft.kind === 'wait' ? 'Task의 Next step에서 회신 대기로 표시한 줄을 읽어 옵니다.' : '고른 단계나 줄을 Task에서 완료하면 여기에도 체크됩니다.'} “여기서 끝”은 이 마디가 끝나면 완료할 Task라는 표시이고, 완료는 직접 합니다.</p>
    <button class="btn primary" type="submit">${draft.nid ? '저장' : '추가'}</button></form>`;
}
const redraw = focusSel => { if (dlgIs('flnode')) setDlgBody(nodeForm(), focusSel); };
const parseUntil = (t, v) => {
  if (!v) return null;
  const k = v.slice(0, 2), id = v.slice(3), x = k === 'ms' ? msOf(t).find(m => m.id === id) : stepsOf(t).find(s => s.id === id);
  return x ? { k, id, text: k === 'ms' ? x.name : x.text } : null;
};
dlg.addEventListener('input', e => {
  if (!dlgIs('flnode') || !draft) return;
  const x = e.target;
  if (x.dataset.nf) draft[x.dataset.nf] = x.value;
  else if (x.id === 'flQ') { draft.q = x.value; $('#flSug').innerHTML = sugHtml(); }
  else if (x.dataset.lf) {
    const k = draft.links[+x.closest('[data-i]').dataset.i];
    if (x.dataset.lf === 'note') k.note = x.value;
    else if (x.dataset.lf === 'end') k.end = x.checked;
    else if (x.dataset.lf === 'until') k.until = parseUntil(taskById(k.tid), x.value) || (x.value ? k.until : null);
  }
});
dlg.addEventListener('keydown', e => { if (e.target.id === 'flQ' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (draft.q.trim()) $('#flSug .sug')?.click(); } });

// ---------- 마디 끝내기 ----------
// 작업 이력을 새로 쓰거나(엮인 Task 전체에 한 건), 이미 쓴 이력에 잇거나, 이력 없이 끝낸다
const picked = new Set(); // 이을 이력 (여러 건 가능: 메일은 한 통인데 이력은 Task마다 적었을 때)
function doneDialog(f, n) {
  if (dlgIs('log') && $('#lgBody')?.value.trim()) { toast('작성 중인 이력을 먼저 저장하거나 닫으세요'); return; }
  const i = f.nodes.indexOf(n), s = nodeState(f, i), tids = new Set(n.links.map(k => k.tid)), today = S.workToday(), from = S.addDays(today, -13);
  const logs = st.logs.logs.filter(l => !l.deleted_at && !S.isPlan(l) && l.work_date >= from && l.task_ids.some(id => tids.has(id))).sort(S.compareLogs).slice(0, 6);
  const left = s.links.filter(x => x.s.ok === false);
  picked.clear();
  openDlg('fldone', '마디 끝내기', `<form id="flDoneForm" data-fid="${f.id}" data-nid="${n.id}" class="dlg-b" style="padding:0" autocomplete="off">
    <p class="msdn">${ic('check')}<b>${esc(nodeTitle(n))}</b></p>
    ${left.length ? `<p class="note">아직 ${n.kind === 'wait' ? '회신을 받지 않은' : '준비되지 않은'} Task가 ${left.length}건 있습니다: ${left.map(x => esc(x.s.t.title)).join(', ')}</p>` : ''}
    <label class="tdrd">끝낸 날<input class="in" type="date" name="day" max="${today}" value="${today}" required></label>
    ${logs.length ? `<div class="fsec lgmsl"><span class="fl">이미 쓴 이력이 있으면 고르세요 (여러 건 가능, 최근 2주)</span><div class="lgpk" role="group" aria-label="연결할 이력">${logs.map(l => `<button type="button" data-act="fld-pick" data-id="${l.id}" aria-pressed="false"><i class="rd" aria-hidden="true"></i><span class="t"><small>${dayLabel(l.work_date)}${S.logKind(l) === 'event' ? ' · 이벤트' : ''}${l.task_ids.length > 1 ? ` · Task ${l.task_ids.length}건` : ''}</small><span>${esc(plainMd(l.body).replace(/\s+/g, ' ').trim().slice(0, 120)) || '(내용 없음)'}</span></span></button>`).join('')}</div></div>` : ''}
    <div class="btns"><button type="button" class="btn" data-act="fld-plain">이력 없이 끝내기</button><button type="submit" class="btn primary" id="flDoneGo">이력 쓰고 끝내기</button></div>
    ${tids.size ? `<p class="hint">이력을 쓰면 엮인 Task ${[...tids].filter(taskById).length}건에 한 번에 남습니다. 저장해야 마디가 끝납니다.</p>` : ''}</form>`);
  $('#flDoneGo').focus();
}
export function finishNode(fid, nid, day, logIds = []) {
  const f = S.flowById(doc(), fid), n = nodeById(f, nid);
  if (!n) return '';
  n.done = day; n.log_ids = logIds;
  save(f);
  const ends = n.links.filter(k => k.end).map(k => taskById(k.tid)).filter(t => t && !S.isFin(t)).length, i = curIndex(f);
  return `마디를 끝냈습니다${ends ? ` · 완료 처리할 Task ${ends}건` : i >= 0 ? ` · 다음: ${nodeTitle(f.nodes[i])}` : ' · 흐름이 모두 끝났습니다'}`;
}
const doneTarget = () => { const x = $('#flDoneForm'), f = x && S.flowById(doc(), x.dataset.fid); return { x, f, n: f && nodeById(f, x.dataset.nid) }; };
function submitDone(plain) {
  const { x, f, n } = doneTarget();
  if (!n) { dlg.close(); return; }
  const day = x.day.value;
  if (!day || day > S.workToday()) { toast('끝낸 날은 오늘까지만 고를 수 있습니다'); return; }
  const ids = plain ? [] : [...picked].filter(x => S.logById(st.logs, x));
  if (plain || ids.length) { dlg.close(); toast(finishNode(f.id, n.id, day, ids)); return; }
  const taskIds = n.links.map(k => k.tid).filter(id => taskById(id));
  const who = [n.to ? `받는 사람: ${n.to}` : '', n.cc ? `참조: ${n.cc}` : ''].filter(Boolean).join(' / ');
  openComposer(taskIds.length ? { taskIds } : { labelIds: labelOfFlow(f) ? [f.label_id] : [] }, null,
    { date: day, kind: n.kind === 'wait' ? 'event' : 'work', body: `## ${nodeTitle(n)}\n${who ? `- ${who}\n` : ''}- `, flow: { fid: f.id, nid: n.id } });
}

// ---------- 메뉴 ----------
function moveNode(f, n, d) {
  const i = f.nodes.indexOf(n), j = i + d;
  if (j < 0 || j >= f.nodes.length) return;
  [f.nodes[i], f.nodes[j]] = [f.nodes[j], f.nodes[i]];
  save(f);
}
function nodeMenu(anchor, f, n) {
  const i = f.nodes.indexOf(n);
  let armed = false;
  openMenu(anchor, () => [
    ...(n.done ? [{ label: '끝냄 취소', note: '작업 이력은 그대로 둡니다', onPick: () => { n.done = null; n.log_ids = []; save(f); } }]
      : [{ label: '끝내기…', icon: ic('check'), onPick: () => doneDialog(f, n) }]),
    { label: '고치기…', icon: ic('edit'), onPick: () => nodeDialog(f, n) },
    { label: '앞에 마디 넣기…', onPick: () => nodeDialog(f, null, i) },
    { label: '뒤에 마디 넣기…', onPick: () => nodeDialog(f, null, i + 1) },
    ...(i > 0 ? [{ label: '위로', icon: ic('up'), onPick: () => moveNode(f, n, -1) }] : []),
    ...(i < f.nodes.length - 1 ? [{ label: '아래로', icon: ic('down'), onPick: () => moveNode(f, n, 1) }] : []),
    { label: armed ? '한 번 더 누르면 삭제' : '마디 삭제', armed, icon: ic('trash'), onPick: () => {
      if (!armed) { armed = true; return 'keep'; }
      f.nodes = f.nodes.filter(x => x !== n); save(f); toast('마디를 삭제했습니다');
    } },
  ]);
}
function flowMenu(anchor, f) {
  openMenu(anchor, [
    ...(st.ui.page.kind === 'flow' ? [] : [{ label: '크게 보기', icon: ic('expand'), onPick: () => goFlow(f.id) }]),
    { label: '이름·라벨 고치기…', icon: ic('edit'), onPick: () => flowDialog(f) },
    { label: '마디 추가…', icon: ic('plus'), onPick: () => nodeDialog(f, null, f.nodes.length) },
    { label: '흐름 삭제', icon: ic('trash'), note: 'Task와 작업 이력은 그대로 둡니다', onPick: () => {
      const l = labelOfFlow(f);
      f.deleted_at = now();
      if (st.ui.page.kind === 'flow') st.ui.page = l ? { kind: 'label', id: l.id } : { kind: 'dash', id: null };
      save(f); toast('흐름을 삭제했습니다', { act: 'fl-restore', id: f.id, label: '실행 취소' });
    } },
  ]);
}
const flip = id => { toggled.has(id) ? toggled.delete(id) : toggled.add(id); renderList(); };

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="fl"]');
  if (!el || el.disabled) return;
  const a = el.dataset.act, f = S.flowById(doc(), el.dataset.fid || el.dataset.id), n = f && nodeById(f, el.dataset.nid);
  switch (a) {
    case 'fl-new': flowDialog(null, el.dataset.label || null); break;
    case 'fl-edit': if (f) flowDialog(f); break;
    case 'fl-open': if (f) { if (document.body.classList.contains('sheet-open')) { st.ui.selectedId = null; renderPanel(); } goFlow(f.id); } break;
    case 'fl-toggle': if (f) { flip(f.id); $(`#page [data-act="fl-toggle"][data-id="${f.id}"]`)?.focus(); } break;
    case 'fl-node-toggle': flip(el.dataset.nid); $(`#page [data-act="fl-node-toggle"][data-nid="${el.dataset.nid}"]`)?.focus(); break;
    case 'fl-fin': showFin = !showFin; renderList(); $('#page [data-act="fl-fin"]')?.focus(); break;
    case 'fl-menu': if (f) flowMenu(el, f); break;
    case 'fl-node-menu': if (n) nodeMenu(el, f, n); break;
    case 'fl-node-new': if (f) nodeDialog(f, null, f.nodes.length); break;
    case 'fl-done': if (n && !n.done) doneDialog(f, n); break;
    case 'fl-restore': { const x = doc().flows.find(y => y.id === el.dataset.id); if (x) { x.deleted_at = null; save(x); } $('#toast').hidden = true; break; }
    case 'fl-log': {
      const l = S.logById(st.logs, el.dataset.id), t = l && l.task_ids.map(taskById).find(Boolean);
      if (t) { st.ui.selectedId = t.id; renderPanel(); renderList(); requestAnimationFrame(() => scrollToLog({ id: l.id })); }
      break;
    }
    case 'fln-kind': if (draft.kind !== el.dataset.v) { draft.kind = el.dataset.v; if (draft.kind === 'wait') draft.links.forEach(k => { if (k.until?.k === 'ms') k.until = null; }); redraw(`[data-act="fln-kind"][data-v="${draft.kind}"]`); } break;
    case 'fln-add': draft.links.push({ tid: el.dataset.id, until: null, note: '', end: false }); draft.q = ''; redraw(innerWidth >= 700 ? '#flQ' : undefined); break;
    case 'fln-prev': prevLinks(S.flowById(doc(), draft.fid)).forEach(k => draft.links.push({ tid: k.tid, until: null, note: '', end: false })); redraw(); break;
    case 'fln-del': draft.links.splice(+el.dataset.i, 1); redraw(); break;
    case 'fld-pick': {
      const id = el.dataset.id, x = $('#flDoneForm');
      picked.has(id) ? picked.delete(id) : picked.add(id);
      el.setAttribute('aria-pressed', String(picked.has(id)));
      // 끝낸 날은 고른 이력 중 가장 늦은 날
      x.day.value = [...picked].map(k => S.logById(st.logs, k)?.work_date).filter(Boolean).sort().pop() || S.workToday();
      $('#flDoneGo').textContent = picked.size ? `이력 ${picked.size}건에 잇고 끝내기` : '이력 쓰고 끝내기';
      break;
    }
    case 'fld-plain': submitDone(true); break;
  }
});
dlg.addEventListener('submit', e => {
  const x = e.target;
  if (!['flForm', 'flNodeForm', 'flDoneForm'].includes(x.id)) return;
  e.preventDefault();
  if (x.id === 'flDoneForm') { submitDone(false); return; }
  if (x.id === 'flForm') {
    const name = x.elements.name.value.trim(), label_id = x.elements.label.value || null;
    if (!name) { toast('흐름 이름을 적어 주세요'); return; }
    let f = x.dataset.id ? S.flowById(doc(), x.dataset.id) : null;
    if (x.dataset.id && !f) { dlg.close(); return; }
    const isNew = !f;
    if (f) Object.assign(f, { name, label_id }); else f = S.createFlow(doc(), { name, label_id });
    // 창을 닫았다 바로 열면 늦게 오는 close 이벤트가 새 창의 종류를 지운다. 이어서 여는 창은 닫지 않고 내용만 바꾼다
    if (!isNew) dlg.close();
    save(f);
    if (isNew) { goFlow(f.id); nodeDialog(f, null, 0); }
    return;
  }
  const f = draft && S.flowById(doc(), draft.fid);
  if (!f) { dlg.close(); return; }
  const c = v => String(v || '').replace(/\s+/g, ' ').trim();
  const v = { kind: draft.kind, title: c(draft.title), to: draft.kind === 'mail' ? c(draft.to) : '', cc: draft.kind === 'mail' ? c(draft.cc) : '',
    links: draft.links.map(k => ({ tid: k.tid, until: k.until || null, note: c(k.note), end: !!k.end })) };
  if (v.kind === 'do' && !v.title) { toast('무엇을 하는 마디인지 적어 주세요'); $('#flTitle').focus(); return; }
  if (v.kind === 'mail' && !v.title && !v.to) { toast('제목이나 받는 사람을 적어 주세요'); $('#flTitle').focus(); return; }
  const old = draft.nid && nodeById(f, draft.nid);
  if (draft.nid && !old) { dlg.close(); toast('이 마디는 지워졌습니다'); return; }
  if (old) Object.assign(old, v); else f.nodes.splice(draft.at, 0, { id: newId(), ...v, done: null, log_ids: [] });
  dlg.close(); save(f);
});
