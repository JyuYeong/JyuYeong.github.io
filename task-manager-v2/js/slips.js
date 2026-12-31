// V8 쪽지 화면: 현장에서 후다닥 적고(쓰기), 밤에 몰아서 묶고(Task·라벨·주제 붙이기) 작업 이력으로 옮긴다
// 데이터는 st.slips (store.js), 편집기는 sliped.js, 블라인드는 blind.js
// 화면은 #page에 그리되, 편집기는 다시 그려도 지워지지 않도록 뼈대를 유지한다
import * as S from './store.js';
import { st, taskById, persist, persistSlips, detailMode } from './state.js';
import { $, esc, ic, stIcon, toast, openDlg, dlg, dlgIs, setDlgBody, openMenu, copyText } from './util.js';
import { findTasks, findScopes, dayLabel, openComposer, takeLogEditor } from './logs.js';
import { renderList, renderSide, renderPanel } from './render.js';
import { glanceChipHtml } from './glance.js';
import * as Ed from './sliped.js';
import * as Blind from './blind.js';
import { V, onVaultChange } from './vault.js';
import { unlockHere } from './vaultui.js';

const now = () => new Date().toISOString();
const sd = () => st.slips;
const slip = id => S.slipById(sd(), id);
const md = d => { const [, m, dd] = d.split('-'); return `${+m}/${+dd}`; };
const kstTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const timeOf = iso => { const d = new Date(iso); return isNaN(d) ? '' : kstTime.format(d); };

// 이 기기에 기억하는 보기 설정
const PREF = 'tm2-slips-ui';
const pref = (() => { try { return { view: 'time', hideFiled: false, ...JSON.parse(localStorage.getItem(PREF) || '{}') }; } catch { return { view: 'time', hideFiled: false }; } })();
const savePref = () => { try { localStorage.setItem(PREF, JSON.stringify(pref)); } catch { /* 무시 */ } };
// 이번 세션 상태
const ui = { day: S.todayKST(), openId: null, prevId: null, pane: 'list', selecting: false, sel: new Set(), q: '', searchOpen: false, target: null, cursors: new Map(), reveal: null, noKeyWarned: false };
let dragging = false;

// ---------- 조회 ----------
export const unfiledCount = () => (st.slips ? S.liveSlips(sd()).filter(p => !p.filed_at).length : 0);
const LINE_PFX = /^\s*(?:[-*+]\s(?:\[[ xX]\]\s)?|\d+[.)]\s|>\s?|#{1,4}\s+|```.*)/;
const stripMd = s => s.replace(LINE_PFX, '').replace(/\*\*|__|==|~~|`/g, '').trim();
function previewOf(p) {
  const lines = Blind.plainOf(p.body).split('\n').map(stripMd).filter(Boolean);
  return { title: (lines[0] || '').slice(0, 120), sub: (lines[1] || '').slice(0, 120) };
}
const isBlank = p => !p.body.trim();
const targetName = (type, id) => {
  if (type === 'task') return taskById(id)?.title || '삭제된 Task';
  if (type === 'label') return S.labelById(st.doc, id)?.name || '삭제된 라벨';
  const g = S.topicById(st.doc, id);
  return g ? `${S.labelById(st.doc, g.label_id)?.name || ''} › ${g.name}` : '삭제된 주제';
};
const KEY = { task: 'task_ids', label: 'label_ids', topic: 'topic_ids' };
function linksOf(p) {
  return [...p.task_ids.filter(taskById).map(id => ({ type: 'task', id })), ...p.label_ids.filter(id => S.labelById(st.doc, id)).map(id => ({ type: 'label', id })), ...p.topic_ids.filter(id => S.topicById(st.doc, id)).map(id => ({ type: 'topic', id }))];
}
function chipIcon(type, id) {
  if (type === 'task') { const t = taskById(id); return t ? stIcon(S.displayStatus(t)) : ic('x'); }
  if (type === 'label') { const l = S.labelById(st.doc, id); return `<span class="dot" style="background:${l ? esc(l.color) : 'var(--dot)'}"></span>`; }
  return ic('tag');
}
const norm = x => String(x ?? '').normalize('NFC').toLowerCase();
function searchSlips(q) {
  const terms = norm(q).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return S.liveSlips(sd()).filter(p => { const t = norm(Blind.plainOf(p.body)); return terms.every(x => t.includes(x)); }).sort(S.compareSlipsAcross);
}
function listMode() {
  if (ui.q.trim()) return 'search';
  if (ui.target) return 'target';
  return 'day';
}

// ---------- 그리기: 목록 ----------
function cardHtml(p, { grip = false, showDay = false, omit = null } = {}) {
  const { title, sub } = previewOf(p);
  const sel = ui.sel.has(p.id);
  const chips = linksOf(p).filter(l => !omit || l.type !== omit.type || l.id !== omit.id).map(({ type, id }) => (type === 'task'
    ? `<button type="button" class="slchip k-task" data-act="open" data-id="${id}" title="Task 상세 열기">${chipIcon(type, id)}<span>${esc(targetName(type, id))}</span></button>`
    : `<span class="slchip k-${type}">${chipIcon(type, id)}<span>${esc(targetName(type, id))}</span></span>`)).join('');
  return `<li class="slc${p.id === ui.openId ? ' cur' : ''}${p.filed_at ? ' filed' : ''}${sel ? ' sel' : ''}" data-sid="${p.id}">
    ${ui.selecting ? `<span class="slck${sel ? ' on' : ''}" aria-hidden="true">${sel ? ic('check') : ''}</span>` : ''}
    <div class="slcw"><button type="button" class="slcb" data-act="sl-card" data-sid="${p.id}"${ui.selecting ? ` aria-pressed="${sel}"` : ''}>
      <span class="slct">${showDay ? `${md(p.day)} · ` : ''}${timeOf(p.created_at)}${p.filed_at ? ' · 정리됨' : ''}</span>
      <span class="slcp">${title ? esc(title) : '<i>빈 쪽지</i>'}</span>
      ${sub ? `<span class="slcs">${esc(sub)}</span>` : ''}
    </button>${chips ? `<div class="slcm">${chips}</div>` : ''}</div>
    ${grip ? `<span class="slgrip" data-slgrip title="끌어서 순서 변경">${ic('grip')}</span>` : ''}
  </li>`;
}
const listHtml = (arr, o) => `<ul class="sllist">${arr.map(p => cardHtml(p, o)).join('')}</ul>`;
// 묶음별: 미분류 → Task → 라벨 → 주제. 여러 개 붙은 쪽지는 묶음마다 한 번씩
function groupsOf(arr) {
  const groups = new Map();
  const add = (k, g, p) => { if (!groups.has(k)) groups.set(k, { ...g, arr: [] }); groups.get(k).arr.push(p); };
  for (const p of arr) {
    const ls = linksOf(p);
    if (!ls.length) add('none', { type: 'none', o: 0, name: '미분류' }, p);
    for (const { type, id } of ls) add(type + ':' + id, { type, id, o: { task: 1, label: 2, topic: 3 }[type], name: targetName(type, id) }, p);
  }
  return [...groups.values()].sort((a, b) => a.o - b.o);
}
function groupHtml(g, o) {
  const open = g.type === 'task' ? `<button type="button" class="lnk" data-act="open" data-id="${g.id}">${chipIcon(g.type, g.id)}<span>${esc(g.name)}</span></button>`
    : `<span class="slgn">${g.type === 'none' ? '' : chipIcon(g.type, g.id)}<span>${esc(g.name)}</span></span>`;
  const ids = g.arr.map(p => p.id).join(',');
  return `<section class="slg"><div class="slgh">${open}<span class="n">${g.arr.length}</span>
    <button type="button" class="btn xs" data-act="sl-file" data-ids="${ids}"${g.type !== 'none' ? ` data-type="${g.type}" data-id="${g.id}"` : ''}>${ic('edit')}이력 작성</button></div>
    ${listHtml(g.arr, { ...o, omit: g.type === 'none' ? null : { type: g.type, id: g.id } })}</section>`;
}
function dayNav() {
  const today = S.todayKST();
  const days = S.slipDays(sd());
  const prev = [...days].reverse().find(d => d < ui.day) || null;
  const next = days.find(d => d > ui.day && d <= today) || (ui.day < today ? today : null);
  return `<div class="sldate">
    <button type="button" class="icbtn sm" data-act="sl-day" data-d="${prev || ''}" aria-label="이전 쪽지 날짜"${prev ? '' : ' disabled'}>${ic('chevL')}</button>
    <label class="sldl"><span>${esc(dayLabel(ui.day))}${ui.day === today ? ' · 오늘' : ''}</span><input type="date" id="slDayIn" max="${today}" value="${ui.day}" aria-label="날짜 고르기"></label>
    <button type="button" class="icbtn sm" data-act="sl-day" data-d="${next || ''}" aria-label="다음 쪽지 날짜"${next ? '' : ' disabled'}>${ic('chevR')}</button>
    ${ui.day !== today ? `<button type="button" class="btn xs" data-act="sl-day" data-d="${today}">오늘</button>` : ''}
  </div>`;
}
function bannerHtml() {
  const today = S.todayKST();
  const old = S.liveSlips(sd()).filter(p => !p.filed_at && p.day < today && !isBlank(p));
  if (!old.length || ui.day !== today) return '';
  const first = old.map(p => p.day).sort()[0];
  return `<button type="button" class="slban" data-act="sl-day" data-d="${first}" data-group="1">${ic('slip')}정리 안 된 지난 쪽지 ${old.length}장 · ${md(first)}부터<span>보기${ic('chevR')}</span></button>`;
}
function toolsHtml(mode) {
  const sw = `<button class="sw sm" role="switch" data-act="sl-hidefiled" aria-checked="${pref.hideFiled}"><i></i>정리됨 숨김</button>`;
  const selBtn = `<button type="button" class="btn xs${ui.selecting ? ' primary' : ''}" data-act="sl-select">${ui.selecting ? '선택 끝' : '선택'}</button>`;
  if (mode !== 'day') return `<div class="sltools">${sw}<span class="sp"></span>${selBtn}</div>`;
  return `<div class="sltools"><div class="seg xs slview" role="group" aria-label="보기">
    <button type="button" data-act="sl-view" data-v="time" aria-pressed="${pref.view === 'time'}">시간순</button><button type="button" data-act="sl-view" data-v="group" aria-pressed="${pref.view === 'group'}">묶음별</button></div>
    ${sw}<span class="sp"></span>${ui.selecting ? '' : glanceChipHtml()}${selBtn}</div>`;
}
function selBarHtml() {
  if (!ui.selecting) return '';
  const n = ui.sel.size;
  return `<div class="slselbar"><span class="n">${n}장 선택</span>
    <button type="button" class="btn xs" data-act="sl-sel" data-v="link"${n ? '' : ' disabled'}>${ic('link')}연결</button>
    <button type="button" class="btn xs" data-act="sl-sel" data-v="file"${n ? '' : ' disabled'}>${ic('edit')}이력 작성</button>
    <button type="button" class="btn xs" data-act="sl-sel" data-v="filed"${n ? '' : ' disabled'}>${ic('check')}정리됨</button>
    <button type="button" class="btn xs danger" data-act="sl-sel" data-v="del"${n ? '' : ' disabled'}>${ic('trash')}</button></div>`;
}
const visible = arr => (pref.hideFiled ? arr.filter(p => !p.filed_at || p.id === ui.openId) : arr);
function byDayHtml(arr) {
  let html = '', cur = '';
  for (const p of arr) {
    if (p.day !== cur) { if (cur) html += '</ul>'; cur = p.day; html += `<div class="tld"><span>${esc(dayLabel(cur))}</span></div><ul class="sllist">`; }
    html += cardHtml(p);
  }
  return html ? html + '</ul>' : '';
}
function sideHtml() {
  const mode = listMode();
  let head = '', body = '';
  if (mode === 'search') {
    const r = visible(searchSlips(ui.q));
    head = `<p class="slmode">검색 “${esc(ui.q.trim())}” · ${r.length}장</p>`;
    body = byDayHtml(r) || '<p class="empty">맞는 쪽지가 없습니다. 가린 내용은 찾지 않습니다.</p>';
  } else if (mode === 'target') {
    const { type, id } = ui.target;
    const r = visible(S.liveSlips(sd()).filter(p => p[KEY[type]].includes(id)).sort(S.compareSlipsAcross));
    head = `<div class="slmode">${type === 'task' ? `<button type="button" class="slchip k-task" data-act="open" data-id="${id}" title="Task 상세 열기">` : `<span class="slchip k-${type}">`}${chipIcon(type, id)}<span>${esc(targetName(type, id))}</span>${type === 'task' ? '</button>' : '</span>'}<span>${r.length}장</span>
      ${r.length ? `<button type="button" class="btn xs" data-act="sl-file" data-ids="${r.map(p => p.id).join(',')}" data-type="${type}" data-id="${id}">${ic('edit')}이력 작성</button>` : ''}
      <button type="button" class="icbtn sm" data-act="sl-target-off" aria-label="모아 보기 끝내기">${ic('x')}</button></div>`;
    body = byDayHtml(r) || '<p class="empty">연결된 쪽지가 없습니다.</p>';
  } else {
    const arr = visible(S.slipsOn(sd(), ui.day));
    head = dayNav() + bannerHtml();
    const canDrag = !ui.selecting;
    if (!arr.length) body = `<p class="empty">${ui.day === S.todayKST() ? '아직 오늘 쪽지가 없습니다.<br>위의 “새 쪽지”로 바로 적어 보세요.' : '이 날 쪽지가 없습니다.'}</p>`;
    else if (pref.view === 'group') body = groupsOf(arr).map(g => groupHtml(g, { grip: canDrag })).join('');
    else body = listHtml(arr, { grip: canDrag });
  }
  return head + toolsHtml(mode) + `<div class="slbody">${body}</div>` + selBarHtml();
}

// ---------- 그리기: 편집 ----------
function headHtml(p) {
  const prev = ui.prevId && slip(ui.prevId);
  const pv = prev ? previewOf(prev).title || '빈 쪽지' : '';
  return `<button type="button" class="icbtn sm slback" data-act="sl-back" aria-label="목록으로">${ic('chevL')}</button>
    ${prev ? `<button type="button" class="slprev" data-act="sl-prev" title="직전 쪽지로 (Alt+B)">${ic('back')}<span class="t">${esc(pv)}</span></button>` : '<span class="sp"></span>'}
    <span class="slwhen">${esc(md(p.day))} ${timeOf(p.created_at)}${p.filed_at ? ' · 정리됨' : ''}</span>
    <button type="button" class="icbtn sm" data-act="sl-menu" aria-label="쪽지 메뉴" aria-haspopup="menu">${ic('dots')}</button>`;
}
function linksHtml(p) {
  const chips = linksOf(p).map(({ type, id }) => `<span class="lkc sc k-${type}">${chipIcon(type, id)}${type === 'task' ? `<button type="button" class="t slopen" data-act="open" data-id="${id}" title="Task 상세 열기">${esc(targetName(type, id))}</button>` : `<span class="t">${esc(targetName(type, id))}</span>`}<button type="button" data-act="sl-unlink" data-type="${type}" data-id="${id}" aria-label="${esc(targetName(type, id))} 연결 해제">${ic('x')}</button></span>`).join('');
  return `${chips}<button type="button" class="btn xs sladd" data-act="sl-link">${ic('link')}${chips ? '연결 추가' : '연결'}</button>
    ${p.filed_at ? `<span class="slfiled">${ic('check')}이력으로 정리됨 ${md(S.kstDateOf(p.filed_at) || p.day)}<button type="button" class="lnk" data-act="sl-unfile">되돌리기</button></span>` : ''}`;
}
// 서식 버튼 (쪽지·Task 문서·보안메모 공용). v2.8.19: 글자 기호 대신 같은 규격의 아이콘, 성격별로 묶고 사이에 구분선
const BAR = [
  [['b', 'fB', '굵게'], ['hl', 'fHl', '하이라이트'], ['s', 'fS', '취소선']],
  [['li', 'fUl', '글머리'], ['ol', 'fOl', '번호'], ['out', 'fOut', '내어쓰기 (Shift+Tab)'], ['in', 'fIn', '들여쓰기 (Tab)']],
  [['q', 'fQ', '인용'], ['h', 'fH', '소주제 (줄 배경)']],
  [['code', 'fCode', '인라인 코드'], ['codeblock', 'fBlock', '코드 블록'], ['table', 'table', '표 (표 안에서는 열 추가 · Tab 칸 이동)']],
  [['blind', 'eyeOff', '블라인드 (가려서 암호화)']],
];
const barOf = groups => groups.map(g => g.map(([k, i, t]) => `<button type="button" data-act="sl-fmt" data-v="${k}" title="${t}" aria-label="${t}">${ic(i)}</button>`).join('')).join('<i class="sep" aria-hidden="true"></i>');
export const barHtml = () => barOf(BAR);
// 보안메모(V8.5)·작업 이력(v2.8.31)용: 블라인드 없음
export const BAR_MEMO = barOf(BAR.slice(0, -1));

// views.js의 renderPage에서 부른다
export function renderSlips(el) {
  if (!st.slips) return;
  if (el.dataset.key !== 'slips') {
    el.innerHTML = `<div class="pgh slpgh"><h2>${ic('slip')}쪽지</h2>
        <button type="button" class="btn sm sltask" data-act="sl-task" title="Task를 찾아 옆에 상세 열기 (Alt+T)">${ic('list')}Task 열기</button>
        <button type="button" class="icbtn" data-act="sl-search" aria-label="쪽지 검색" aria-expanded="${ui.searchOpen}">${ic('search')}</button>
        <button type="button" class="btn sm primary" data-act="sl-new" title="새 쪽지 (Alt+N)">${ic('plus')}새 쪽지</button></div>
      <div class="slsearch" id="slSearch"${ui.searchOpen ? '' : ' hidden'}><input class="in sm" type="search" id="slQ" placeholder="쪽지에서 찾기 (가린 내용 제외)" aria-label="쪽지 검색" value="${esc(ui.q)}" autocomplete="off"></div>
      <div class="slwrap" id="slWrap">
        <section class="slside" id="slSide" aria-label="쪽지 목록"></section>
        <section class="slmain" id="slMain" aria-label="쪽지 편집">
          <div class="sleh" id="slEh"></div>
          <div class="sllinks" id="slLinks"></div>
          <div class="sled" id="slEd"></div>
          <div class="slbar" id="slBar" role="toolbar" aria-label="서식">${barHtml()}</div>
          <div class="slempty" id="slEmpty"><p>왼쪽에서 쪽지를 고르거나<br><b>새 쪽지</b>로 바로 적으세요.</p><p class="hint">PC: Alt+N 새 쪽지 · Alt+B 직전 쪽지</p></div>
        </section>
      </div>`;
    el.dataset.key = 'slips';
    if (Ed.ed.owner !== 'log') Ed.ed.host = null; // 뼈대를 새로 만들었으니 편집기를 다시 붙인다
  }
  paintSide();
  paintMain();
}
function paintSide() {
  const side = $('#slSide');
  if (!side || dragging) return;
  const keep = side.querySelector('.slbody')?.scrollTop || 0;
  side.innerHTML = sideHtml();
  const b = side.querySelector('.slbody'); if (b) b.scrollTop = keep;
}
function paintMain() {
  const wrap = $('#slWrap');
  if (!wrap) return;
  let p = slip(ui.openId);
  if (ui.openId && !p) { ui.openId = null; if (Ed.ed.owner === 'slip') Ed.unmount(); }
  wrap.dataset.pane = p && ui.pane === 'edit' ? 'edit' : 'list';
  wrap.classList.toggle('has-open', !!p);
  $('#slEmpty').hidden = !!p;
  for (const id of ['slEh', 'slLinks', 'slEd', 'slBar']) $('#' + id).hidden = !p;
  if (!p) return;
  $('#slEh').innerHTML = headHtml(p);
  $('#slLinks').innerHTML = linksHtml(p);
  const host = $('#slEd');
  if (Ed.ed.owner === 'memo' && Ed.ed.host?.isConnected) return; // 보안메모 편집 창이 편집기를 쓰는 중
  // v2.8.17: Task 문서(v2.8.31: 옆에 붙인 작업 이력 창도)가 편집기를 쓰는 중이면 쪽지는 읽기 전용으로 그려 두고, 누르면 편집기를 가져온다
  if (LENT.includes(Ed.ed.owner) && Ed.ed.host?.isConnected) { if (host.dataset.ro !== p.id + ':' + p.updated_at) { host.innerHTML = Ed.renderHtml(p.body, { blind: true }); host.dataset.ro = p.id + ':' + p.updated_at; } return; }
  delete host.dataset.ro;
  if (Ed.ed.host !== host || Ed.ed.slipId !== p.id) Ed.mount(host, p, { onChange: b => saveBody(p.id, b), onLeaveLine: onLeaveLine });
  else if (!Ed.isEditing() && Ed.body() !== p.body) Ed.setBody(p.body); // 다른 기기에서 바뀐 본문
}
const refresh = () => { renderList(); renderSide(); };
// 목록·머리줄만 다시 (편집기는 그대로)
function softRefresh() {
  if (st.ui.page.kind !== 'slips') return;
  paintSide();
  const p = slip(ui.openId);
  if (p) { $('#slEh').innerHTML = headHtml(p); $('#slLinks').innerHTML = linksHtml(p); }
  renderSide();
}

// ---------- 열기·저장·새로 ----------
function saveBody(id, body) {
  const p = slip(id);
  if (!p || p.body === body) return;
  p.body = body; p.updated_at = now();
  persistSlips();
  softRefresh();
}
function onLeaveLine(raw) {
  if (!Blind.canEncrypt() && Blind.hasPending(raw || '') && !ui.noKeyWarned) {
    ui.noKeyWarned = true;
    toast(V.meta ? '가린 부분은 보안 영역을 한 번 열면 암호화됩니다. 그 전까지 이 기기 밖으로는 올리지 않습니다'
      : '가린 부분을 암호화하려면 보안 영역을 먼저 만들어야 합니다. 그 전까지 이 기기 밖으로는 올리지 않습니다', { act: 'v-open', label: '보안 영역' });
  }
}
// 쪽지에서 나갈 때: 편집 내용을 바로 저장하고, 빈 쪽지는 지운다
function leaveSlip() {
  const id = ui.openId;
  const p = slip(id);
  if (!p) return;
  if (Ed.ed.slipId === id) {
    const b = Ed.flush();
    if (Ed.ed.last) ui.cursors.set(id, Ed.ed.last);
    if (b !== null && b !== p.body) { p.body = b; p.updated_at = now(); }
  }
  if (isBlank(p) && !S.slipLinkCount(p)) { p.deleted_at = now(); p.updated_at = p.deleted_at; if (ui.prevId === id) ui.prevId = null; }
  persistSlips();
}
function openSlip(id, { focus = true } = {}) {
  const p = slip(id);
  if (!p) return;
  if (ui.openId && ui.openId !== id) {
    const from = ui.openId;
    leaveSlip();
    if (slip(from)) ui.prevId = from;
  }
  ui.openId = id; ui.pane = 'edit';
  if (listMode() === 'day' && p.day !== ui.day) ui.day = p.day;
  if (st.ui.page.kind !== 'slips') { st.ui.page = { kind: 'slips', id: null }; refresh(); }
  else { paintSide(); paintMain(); renderSide(); }
  if (focus) {
    takeEditor();
    const c = ui.cursors.get(id);
    Ed.activate(c ? c.line : Ed.lineCount() - 1, c ? { disp: c.disp } : 'end');
  }
}
export function newSlip() {
  const today = S.todayKST();
  leaveSlipKeepOpen(); // 편집 중인 내용을 먼저 반영해야 "빈 쪽지"를 바르게 판단한다
  const cur = slip(ui.openId);
  if (cur && isBlank(cur) && cur.day === today && !S.slipLinkCount(cur) && st.ui.page.kind === 'slips') { ui.pane = 'edit'; takeEditor(); paintMain(); Ed.activate(0, 'end'); return; } // 빈 쪽지가 열려 있으면 그것을 쓴다
  ui.q = ''; ui.target = null; ui.selecting = false; ui.sel.clear();
  const inp = $('#slQ'); if (inp) inp.value = '';
  const p = S.createSlip(sd(), { day: today });
  persistSlips();
  ui.day = today;
  openSlip(p.id);
}
// 편집기를 다른 곳(보안메모·Task 문서)에 빌려줄 때: 쪽지 편집 내용을 저장하고 내려놓는다 (V8.5)
// v2.8.17: Task 문서가 쓰고 있었으면 문서도 저장하고 내려놓는다
export function releaseEditor() {
  if (Ed.ed.host && Ed.ed.owner === 'slip') { leaveSlip(); Ed.unmount(); }
  else if (Ed.ed.host && LENT.includes(Ed.ed.owner)) Ed.release({ quiet: true });
}
// 쪽지 화면에서 편집하려는데 Task 문서나 작업 이력 창이 편집기를 쓰고 있으면 가져온다
const LENT = ['doc', 'log'];
function takeEditor() {
  if (!LENT.includes(Ed.ed.owner) || !Ed.ed.host) return;
  Ed.release({ quiet: true });
  if (st.ui.page.kind === 'slips') paintMain();
}
// 다른 화면으로 갈 때 (views.js에서 부른다)
export function leaveSlipsPage() {
  if (Ed.ed.owner === 'memo' || LENT.includes(Ed.ed.owner)) return; // 보안메모·Task 문서·작업 이력 편집 중이면 건드리지 않는다
  const bar = document.body.querySelector(':scope > #slBar');
  if (bar) { bar.remove(); document.body.classList.remove('sl-kb'); }
  if (Ed.ed.host) { leaveSlip(); Ed.unmount(); }
}
function goPrev() {
  const id = ui.prevId;
  if (id && slip(id)) openSlip(id);
}

// ---------- 연결 ----------
function addLink(ids, type, id) {
  let n = 0;
  for (const p of ids.map(slip).filter(Boolean)) {
    const k = KEY[type];
    if (!p[k].includes(id)) { p[k] = [...p[k], id]; p.updated_at = now(); n++; }
  }
  if (n) persistSlips();
  return n;
}
function removeLink(ids, type, id) {
  for (const p of ids.map(slip).filter(Boolean)) {
    const k = KEY[type];
    if (p[k].includes(id)) { p[k] = p[k].filter(x => x !== id); p.updated_at = now(); }
  }
  persistSlips();
}
const dlgIds = () => ($('#slLinkDlg')?.dataset.ids || '').split(',').filter(Boolean);
function unionLinks(ids) {
  const out = [], seen = new Set();
  for (const p of ids.map(slip).filter(Boolean)) for (const l of linksOf(p)) { const k = l.type + l.id; if (!seen.has(k)) { seen.add(k); out.push(l); } }
  return out;
}
function linkedHtml(ids) {
  const ls = unionLinks(ids);
  if (!ls.length) return '<p class="hint">아직 연결이 없습니다.</p>';
  return ls.map(({ type, id }) => `<span class="lkc sc k-${type}">${chipIcon(type, id)}<span class="t"><small>${{ task: 'Task', label: '라벨', topic: '주제' }[type]}</small>${esc(targetName(type, id))}</span><button type="button" data-act="sl-dlg-unlink" data-type="${type}" data-id="${id}" aria-label="연결 해제">${ic('x')}</button></span>`).join('');
}
const openTasks = n => st.doc.tasks.filter(t => !t.deleted_at && !S.isFin(t)).sort(S.compareDefault).slice(0, n);
function sugHtml(ids, q) {
  const have = unionLinks(ids);
  const ex = type => have.filter(l => l.type === type).map(l => l.id);
  const row = (type, id, sub = '') => `<button type="button" class="sug" data-act="sl-dlg-link" data-type="${type}" data-id="${id}">${chipIcon(type, id)}<span class="t">${esc(targetName(type, id))}</span><span class="sub">${sub || { task: id, label: '라벨', topic: '주제' }[type]}</span></button>`;
  if (!q.trim()) {
    // 같은 날 다른 쪽지에 붙인 것(자주 함께 쓰임) → 끝나지 않은 Task
    const days = new Set(ids.map(slip).filter(Boolean).map(p => p.day));
    const near = [];
    for (const p of S.liveSlips(sd()).filter(x => days.has(x.day) && !ids.includes(x.id))) for (const l of linksOf(p)) if (!near.some(n => n.type === l.type && n.id === l.id) && !ex(l.type).includes(l.id)) near.push(l);
    const tasks = openTasks(8).filter(t => !ex('task').includes(t.id) && !near.some(n => n.type === 'task' && n.id === t.id));
    return (near.length ? `<p class="hint">같은 날 쪽지에 붙인 것</p>${near.slice(0, 6).map(l => row(l.type, l.id)).join('')}` : '')
      + (tasks.length ? `<p class="hint">진행 중인 Task</p>${tasks.map(t => row('task', t.id)).join('')}` : '');
  }
  const sc = findScopes(q, { labelIds: ex('label'), topicIds: ex('topic') }).slice(0, 5);
  const ts = findTasks(q, ex('task')).slice(0, 10);
  return sc.map(({ type, x }) => row(type, x.id)).join('') + ts.map(({ t }) => row('task', t.id)).join('')
    + `<button type="button" class="sug add" data-act="sl-dlg-newtask">${ic('plus')}<span class="t">새 Task 만들기: “${esc(q.trim().slice(0, 200))}”</span></button>`;
}
function linkDialog(ids) {
  if (!ids.length) return;
  openDlg('sllink', ids.length > 1 ? `쪽지 ${ids.length}장에 연결` : '쪽지 연결', `<div id="slLinkDlg" data-ids="${ids.join(',')}" class="sllinkdlg">
    <div class="lktasks" id="slLinked">${linkedHtml(ids)}</div>
    <input class="in" type="search" id="slLinkQ" placeholder="Task·라벨·주제 찾기 (기억나는 단어 아무거나)" aria-label="연결할 Task·라벨·주제 찾기" autocomplete="off">
    <div class="sugs" id="slLinkSug">${sugHtml(ids, '')}</div>
    <div class="btns"><button type="button" class="btn primary" data-act="close-dlg">완료</button></div></div>`);
  requestAnimationFrame(() => $('#slLinkQ')?.focus());
}
function refreshLinkDlg() {
  if (!dlgIs('sllink')) return;
  const ids = dlgIds();
  $('#slLinked').innerHTML = linkedHtml(ids);
  $('#slLinkSug').innerHTML = sugHtml(ids, $('#slLinkQ').value);
  softRefresh();
}

// ---------- Task 찾아 옆에 열기 (PC: 쪽지와 Task 상세를 함께) ----------
function taskSugHtml(q) {
  const list = q.trim() ? findTasks(q, []).slice(0, 12).map(x => x.t) : (() => {
    // 빈 검색: 오늘 쪽지에 붙인 Task → 진행 중 Task
    const day = new Set(S.slipsOn(sd(), ui.day).flatMap(p => p.task_ids));
    const near = [...day].map(taskById).filter(Boolean);
    return [...near, ...openTasks(10).filter(t => !day.has(t.id))].slice(0, 12);
  })();
  if (!list.length) return '<p class="hint">맞는 Task가 없습니다.</p>';
  return list.map(t => `<button type="button" class="sug" data-act="sl-task-pick" data-id="${t.id}">${stIcon(S.displayStatus(t))}<span class="t">${esc(t.title)}</span><span class="sub">${t.id}</span></button>`).join('');
}
function taskDialog() {
  openDlg('sltask', 'Task 찾아서 열기', `<div class="sllinkdlg">
    <input class="in" type="search" id="slTaskQ" placeholder="Task 제목·ID·메모의 단어" aria-label="Task 찾기" autocomplete="off">
    <div class="sugs" id="slTaskSug">${taskSugHtml('')}</div></div>`);
  requestAnimationFrame(() => $('#slTaskQ')?.focus());
}
function openTaskBeside(id) {
  if (!taskById(id)) return;
  st.ui.selectedId = id;
  renderPanel(); renderList();
}

// ---------- 작업 이력으로 ----------
function fileSlips(ids, scope) {
  if (ui.openId && ids.includes(ui.openId)) leaveSlipKeepOpen();
  const list = ids.map(slip).filter(p => p && !isBlank(p)).sort((a, b) => (a.day !== b.day ? (a.day < b.day ? -1 : 1) : S.compareSlips(a, b))); // 날짜 오름차순 → 그날 순서
  if (!list.length) { toast('내용이 있는 쪽지가 없습니다'); return; }
  let target;
  if (scope) target = { taskIds: scope.type === 'task' ? [scope.id] : [], labelIds: scope.type === 'label' ? [scope.id] : [], topicIds: scope.type === 'topic' ? [scope.id] : [] };
  else {
    const ls = unionLinks(list.map(p => p.id));
    target = { taskIds: ls.filter(l => l.type === 'task').map(l => l.id), labelIds: ls.filter(l => l.type === 'label').map(l => l.id), topicIds: ls.filter(l => l.type === 'topic').map(l => l.id) };
  }
  const body = list.map(p => Blind.plainOf(p.body).replace(/\s+$/, '')).filter(Boolean).join('\n\n');
  openComposer(target, null, { body, date: list[0].day, slipIds: list.map(p => p.id) });
}
// 열려 있는 쪽지의 편집 내용을 저장만 하고 그대로 둔다
function leaveSlipKeepOpen() {
  const p = slip(ui.openId);
  if (!p || Ed.ed.slipId !== p.id) return;
  const b = Ed.flush();
  if (b !== null && b !== p.body) { p.body = b; p.updated_at = now(); persistSlips(); }
}
// ---------- 이력을 쓰면서 함께 정리 (v2.8.22) ----------
// 새 이력 창에 "함께 정리할 쪽지"를 보인다: 작업일과 같은 날, 이 이력의 연결 대상에 붙어 있고 아직 정리되지 않은 쪽지
//   + 쪽지 화면에서 지금 열어 둔 쪽지(아직 아무 데도 붙이지 않았어도). 쪽지에 붙은 Task가 모두 이 이력에 있을 때만 미리 켜 둔다
//   (다른 Task 내용이 남은 쪽지가 조용히 정리되지 않게)
function slipsForLog(cp, date) {
  if (cp.editId || cp.kind === 'plan' || cp.slipIds.length || !sd()) return [];
  const inLog = l => ({ task: cp.taskIds, label: cp.labelIds, topic: cp.topicIds })[l.type].includes(l.id);
  const openId = st.ui.page.kind === 'slips' ? ui.openId : null;
  if (openId) leaveSlipKeepOpen(); // 방금 적은 내용이 제목으로 보이게
  return S.liveSlips(sd()).filter(p => !p.filed_at).map(p => {
    const ls = linksOf(p), hit = ls.some(inLog), open = p.id === openId;
    if (!(hit && (p.day === date || open)) && !(open && !ls.length)) return null;
    if (!open && isBlank(p)) return null;
    const ts = ls.filter(l => l.type === 'task');
    return { p, on: cp.slipPick.get(p.id) ?? (hit && ts.every(inLog)), linked: ls.length > 0 };
  }).filter(Boolean).sort((a, b) => S.compareSlipsAcross(a.p, b.p));
}
export const lgSlipIds = (cp, date) => slipsForLog(cp, date).filter(x => x.on).map(x => x.p.id);
export function refreshLgSlips(cp, date) {
  const row = $('#lgSlRow');
  if (!row) return;
  const list = slipsForLog(cp, date);
  row.hidden = !list.length;
  row.innerHTML = list.length ? `<span class="fl">함께 정리할 쪽지 <small>(저장하면 “정리됨”)</small></span>${list.map(({ p, on, linked }) => `<label class="lgslp"><input type="checkbox" data-lgslip="${p.id}"${on ? ' checked' : ''}><span class="t">${esc(previewOf(p).title || '빈 쪽지')}</span><small>${md(p.day)} ${timeOf(p.created_at)}${linked ? '' : ' · 이 이력의 대상에 연결'}</small></label>`).join('')}` : '';
}
// main.js의 이력 저장에서 부른다. links를 주면 아무 데도 붙지 않은 쪽지를 그 이력의 대상에 붙인다
export function markFiled(ids, logId, links = null) {
  leaveSlipKeepOpen();
  if (links) for (const p of ids.map(slip).filter(Boolean)) if (!linksOf(p).length) for (const k of Object.values(KEY)) p[k] = [...links[k]];
  const ts = now();
  let n = 0;
  for (const p of ids.map(slip).filter(Boolean)) { Object.assign(p, { filed_at: ts, log_id: logId, updated_at: ts }); n++; }
  if (!n) return 0;
  persistSlips();
  ui.selecting = false; ui.sel.clear();
  if (st.ui.page.kind === 'slips') softRefresh();
  return n;
}
function setFiled(ids, on) {
  const ts = now();
  for (const p of ids.map(slip).filter(Boolean)) Object.assign(p, on ? { filed_at: p.filed_at || ts } : { filed_at: null, log_id: null }, { updated_at: ts });
  persistSlips(); softRefresh();
}

// ---------- 삭제 ----------
function deleteSlips(ids) {
  const ts = now();
  const list = ids.map(slip).filter(Boolean);
  if (list.some(p => p.id === ui.openId)) { if (Ed.ed.owner === 'slip') Ed.unmount(); ui.openId = null; ui.pane = 'list'; }
  for (const p of list) Object.assign(p, { deleted_at: ts, updated_at: ts });
  if (ui.prevId && ids.includes(ui.prevId)) ui.prevId = null;
  ui.sel.clear();
  persistSlips(); paintSide(); paintMain(); renderSide();
  toast(list.length > 1 ? `쪽지 ${list.length}장을 삭제했습니다` : '쪽지를 삭제했습니다', { act: 'sl-restore', id: list.map(p => p.id).join(','), label: '실행 취소' });
}

// ---------- 메뉴·대화상자 ----------
function dayDialog(p) {
  openDlg('slday', '날짜 바꾸기', `<form id="slDayForm" data-sid="${p.id}" class="dlg-b" style="padding:0" autocomplete="off">
    <p class="hint">새벽에 쓴 쪽지를 전날 업무로 옮길 때 씁니다.</p>
    <input class="in" type="date" name="day" max="${S.todayKST()}" value="${p.day}" aria-label="쪽지 날짜" required>
    <button class="btn primary" type="submit">옮기기</button></form>`);
  dlg.querySelector('input[type=date]')?.focus();
}
function slipMenu(anchor, p) {
  let armedDel = false;
  openMenu(anchor, () => [
    { label: '연결…', icon: ic('link'), onPick: () => linkDialog([p.id]) },
    { label: '작업 이력으로…', icon: ic('edit'), onPick: () => fileSlips([p.id]) },
    p.filed_at ? { label: '정리 되돌리기', onPick: () => setFiled([p.id], false) } : { label: '정리됨으로 표시', icon: ic('check'), onPick: () => setFiled([p.id], true) },
    { label: '날짜 바꾸기…', sub: md(p.day), onPick: () => dayDialog(p) },
    { label: '전체 복사', icon: ic('copy'), note: Blind.canDecrypt() ? '' : '가린 부분은 [가림]으로 복사됩니다', onPick: async () => { leaveSlipKeepOpen(); toast((await copyText(Blind.plainOf(slip(p.id)?.body || '', { reveal: true }))) ? '복사했습니다' : '복사하지 못했습니다'); } },
    { label: armedDel ? '한 번 더 누르면 삭제' : '삭제', icon: ic('trash'), armed: armedDel, onPick: () => { if (!armedDel) { armedDel = true; return 'keep'; } deleteSlips([p.id]); } },
  ]);
}

// ---------- 블라인드 ----------
async function toggleBlind(tok) {
  if (Ed.ed.revealed.has(tok)) { Ed.ed.revealed.delete(tok); Ed.rerender(); return; }
  if (!V.meta) { toast('보안 영역이 없어 가린 내용을 볼 수 없습니다'); return; }
  if (!Blind.canDecrypt()) { ui.reveal = tok; unlockHere(); return; }
  try { await Blind.decrypt(tok); Ed.ed.revealed.add(tok); Ed.rerender(); }
  catch { toast('이 가림은 풀 수 없습니다 (다른 보안 영역에서 만든 것일 수 있습니다)'); }
}
// 보안 영역을 열면: 가림 키가 없으면 만들고, 기다리던 ||…||를 모두 암호화하고, 누른 가림을 보여 준다
async function encryptAllPending() {
  if (!st.slips || !Blind.canEncrypt()) return;
  let n = 0;
  for (const p of S.liveSlips(sd())) {
    if (!Blind.hasPending(p.body)) continue;
    if (Ed.ed.slipId === p.id && Ed.ed.host) continue; // 편집기에 열린 쪽지는 편집기가 처리
    const before = p.body;
    const r = await Blind.encryptBody(before);
    if (r.changed && slip(p.id)?.body === before) { p.body = r.body; p.updated_at = now(); n++; }
  }
  if (Ed.ed.host) await Ed.lockAll();
  if (n) { persistSlips(); softRefresh(); }
}
onVaultChange(async what => {
  if (what === 'unlock') {
    try { await Blind.ensureKey(); } catch { /* 무시 */ }
    await encryptAllPending();
    const tok = ui.reveal; ui.reveal = null;
    if (tok) { try { await Blind.decrypt(tok); Ed.ed.revealed.add(tok); } catch { /* 무시 */ } }
    if (Ed.ed.host) Ed.rerender();
  } else if (what === 'meta') {
    encryptAllPending(); // 다른 기기에서 가림 키가 들어왔을 수 있다
  } else if (what === 'lock') {
    Ed.ed.revealed.clear();
    if (Ed.ed.host) Ed.rerender();
  }
});
export function initSlips() { encryptAllPending(); }

// ---------- Task 상세: 쪽지 N장 ----------
export function slipsPanelHtml(t) {
  if (!st.slips) return '';
  const n = S.slipsOfTask(sd(), t.id).length;
  if (!n) return '';
  return `<section class="psec slsec"><button type="button" class="slpl" data-act="sl-of" data-type="task" data-id="${t.id}">${ic('slip')}<span>쪽지 ${n}장</span><span class="sub">모아 보기</span>${ic('chevR')}</button></section>`;
}

// ---------- 사용자 동작 ----------
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act^="sl-"]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  switch (act) {
    case 'sl-new': newSlip(); break;
    case 'sl-card': {
      const id = el.dataset.sid;
      if (ui.selecting) { ui.sel.has(id) ? ui.sel.delete(id) : ui.sel.add(id); paintSide(); break; }
      if (id === ui.openId) { ui.pane = 'edit'; takeEditor(); paintMain(); const c = ui.cursors.get(id) || Ed.ed.last; Ed.activate(c ? c.line : Ed.lineCount() - 1, c ? { disp: c.disp } : 'end'); break; }
      openSlip(id);
      break;
    }
    case 'sl-back': leaveSlipKeepOpen(); ui.pane = 'list'; paintMain(); paintSide(); break;
    case 'sl-prev': goPrev(); break;
    case 'sl-day': {
      const d = el.dataset.d;
      if (!d) break;
      ui.day = d; ui.target = null;
      if (el.dataset.group) { pref.view = 'group'; savePref(); }
      paintSide();
      break;
    }
    case 'sl-view': pref.view = el.dataset.v === 'group' ? 'group' : 'time'; savePref(); paintSide(); break;
    case 'sl-hidefiled': pref.hideFiled = !pref.hideFiled; savePref(); paintSide(); break;
    case 'sl-select': ui.selecting = !ui.selecting; ui.sel.clear(); paintSide(); break;
    case 'sl-sel': {
      const ids = [...ui.sel].filter(id => slip(id));
      if (!ids.length) break;
      const v = el.dataset.v;
      if (v === 'link') linkDialog(ids);
      else if (v === 'file') fileSlips(ids);
      else if (v === 'filed') { const all = ids.every(id => slip(id).filed_at); setFiled(ids, !all); toast(all ? '정리를 되돌렸습니다' : `${ids.length}장을 정리됨으로 표시했습니다`); }
      else if (v === 'del') deleteSlips(ids);
      break;
    }
    case 'sl-file': {
      const ids = (el.dataset.ids || '').split(',').filter(Boolean);
      fileSlips(ids, el.dataset.type ? { type: el.dataset.type, id: el.dataset.id } : null);
      break;
    }
    case 'sl-menu': { const p = slip(ui.openId); if (p) slipMenu(el, p); break; }
    case 'sl-link': if (ui.openId) { leaveSlipKeepOpen(); linkDialog([ui.openId]); } break;
    case 'sl-unlink': { if (ui.openId) { removeLink([ui.openId], el.dataset.type, el.dataset.id); softRefresh(); } break; }
    case 'sl-unfile': if (ui.openId) setFiled([ui.openId], false); break;
    case 'sl-dlg-link': { addLink(dlgIds(), el.dataset.type, el.dataset.id); const q = $('#slLinkQ'); if (q) q.value = ''; refreshLinkDlg(); q?.focus(); break; }
    case 'sl-dlg-unlink': removeLink(dlgIds(), el.dataset.type, el.dataset.id); refreshLinkDlg(); break;
    case 'sl-dlg-newtask': {
      const title = ($('#slLinkQ')?.value || '').trim().slice(0, 200);
      if (!title) break;
      const t = S.createTask(st.doc, { title });
      persist();
      addLink(dlgIds(), 'task', t.id);
      $('#slLinkQ').value = '';
      refreshLinkDlg(); renderSide();
      toast(`Task “${t.title}”를 만들어 연결했습니다`, { act: 'open', id: t.id, label: '열기' });
      break;
    }
    case 'sl-fmt': if (el.closest('#slBar')) takeEditor(); else if (el.closest('#lgBar')) takeLogEditor(); Ed.format(el.dataset.v); break;
    case 'sl-task': leaveSlipKeepOpen(); taskDialog(); break;
    case 'sl-task-pick': if (dlg.open) dlg.close(); openTaskBeside(el.dataset.id); break;
    case 'sl-blind': e.preventDefault(); e.stopPropagation(); toggleBlind(el.dataset.tok); break;
    case 'sl-search': {
      ui.searchOpen = !ui.searchOpen;
      if (!ui.searchOpen) ui.q = '';
      $('#slSearch').hidden = !ui.searchOpen;
      el.setAttribute('aria-expanded', String(ui.searchOpen));
      if (ui.searchOpen) $('#slQ').focus(); else { $('#slQ').value = ''; paintSide(); }
      break;
    }
    case 'sl-target-off': ui.target = null; paintSide(); break;
    case 'sl-of': {
      ui.target = { type: el.dataset.type, id: el.dataset.id };
      ui.q = ''; ui.searchOpen = false; ui.pane = 'list';
      if (detailMode() !== 'side') { st.ui.selectedId = null; renderPanel(); }
      if (st.ui.page.kind !== 'slips') { st.ui.page = { kind: 'slips', id: null }; refresh(); } else { paintSide(); paintMain(); }
      break;
    }
    case 'sl-restore': {
      const ids = (el.dataset.id || '').split(',');
      const ts = now();
      for (const p of sd().slips.filter(x => ids.includes(x.id))) Object.assign(p, { deleted_at: null, updated_at: ts });
      persistSlips(); softRefresh(); paintMain();
      $('#toast').hidden = true;
      break;
    }
  }
});
// v2.8.17: 읽기 전용으로 그려 둔 쪽지(Task 문서가 편집기를 쓰는 중)를 누르면 편집기를 가져와 그 자리에서 이어 쓴다
document.addEventListener('click', e => {
  const host = e.target.closest?.('#slEd');
  if (!host || !LENT.includes(Ed.ed.owner) || !Ed.ed.host || Ed.ed.host === host) return;
  if (e.target.closest('a, [data-act]')) return;
  e.stopPropagation();
  takeEditor();
  Ed.clickAt(e.clientX, e.clientY);
}, true);
document.addEventListener('click', e => { if (e.target.id === 'slDayIn') { try { e.target.showPicker(); } catch { /* 지원 안 함 */ } } });
// 서식 버튼을 눌러도 입력칸 포커스를 잃지 않게
document.addEventListener('mousedown', e => { if (e.target.closest('.slbar button')) e.preventDefault(); });
document.addEventListener('input', e => {
  if (e.target.id === 'slQ') { ui.q = e.target.value; paintSide(); }
  if (e.target.id === 'slDayIn' && e.target.value) { ui.day = e.target.value > S.todayKST() ? S.todayKST() : e.target.value; ui.target = null; paintSide(); }
});
document.addEventListener('keydown', e => {
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === 'KeyN' || e.code === 'KeyB' || e.code === 'KeyT')) {
    if (dlg.open) return;
    if (e.code === 'KeyT' && st.ui.page.kind !== 'slips') return;
    e.preventDefault();
    if (e.code === 'KeyN') newSlip();
    else if (e.code === 'KeyT') { leaveSlipKeepOpen(); taskDialog(); }
    else if (st.ui.page.kind === 'slips') goPrev();
  }
  if (e.key === 'Escape' && e.target.id === 'slQ') { ui.searchOpen = false; ui.q = ''; e.target.value = ''; $('#slSearch').hidden = true; paintSide(); }
});
dlg.addEventListener('input', e => {
  if (e.target.id === 'slLinkQ') $('#slLinkSug').innerHTML = sugHtml(dlgIds(), e.target.value);
  if (e.target.id === 'slTaskQ') $('#slTaskSug').innerHTML = taskSugHtml(e.target.value);
});
dlg.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing) return;
  if (e.target.id === 'slLinkQ') { e.preventDefault(); $('#slLinkSug .sug')?.click(); }
  if (e.target.id === 'slTaskQ') { e.preventDefault(); $('#slTaskSug .sug')?.click(); }
});
dlg.addEventListener('submit', e => {
  if (e.target.id !== 'slDayForm') return;
  e.preventDefault();
  const p = slip(e.target.dataset.sid);
  const day = String(new FormData(e.target).get('day') || '');
  if (!p || !day || day > S.todayKST()) { toast('오늘 이전 날짜를 고르세요'); return; }
  S.moveSlipDay(sd(), p, day);
  persistSlips();
  dlg.close();
  if (listMode() === 'day') ui.day = day;
  softRefresh();
  toast(`${md(day)} 쪽지로 옮겼습니다`);
});
dlg.addEventListener('close', () => { if (st.ui.page.kind === 'slips') softRefresh(); });
// 앱을 내리거나 닫을 때 편집 중인 내용을 바로 저장
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && st.slips) { leaveSlipKeepOpen(); persistSlips(true); } });
addEventListener('pagehide', () => { if (st.slips) { leaveSlipKeepOpen(); persistSlips(true); } });

// ---------- 키보드 위 서식 버튼 줄 (V8.4, 휴대폰) ----------
// 키보드가 올라오면 서식 버튼 줄을 키보드 바로 위에 고정한다. 키보드가 없으면 지금처럼 편집 상자 아래(sticky)
// - viewport 메타의 interactive-widget=resizes-content를 지원하는 브라우저는 화면 자체가 줄어 sticky로 해결된다
// - 지원하지 않으면(키보드가 화면 위에 덮이기만 하면) visualViewport로 키보드 높이를 재서 fixed로 띄운다
const vv = globalThis.visualViewport;
let barRaf = 0;
function placeBar() {
  barRaf = 0;
  const bar = $('#slBar');
  if (!bar) { document.body.classList.remove('sl-kb'); return; }
  if (st.ui.page.kind !== 'slips' && bar.parentElement === document.body) { bar.remove(); document.body.classList.remove('sl-kb'); return; }
  const cover = vv ? Math.round(innerHeight - vv.height - vv.offsetTop) : 0; // 키보드가 가린 높이
  const on = st.ui.page.kind === 'slips' && Ed.ed.owner === 'slip' && Ed.isEditing() && cover > 80 && !bar.hidden;
  // 쪽지 영역(.slwrap)은 컨테이너 쿼리 때문에 fixed의 기준이 되므로, 띄울 때는 body로 옮겼다가 되돌린다
  const home = $('#slMain');
  if (on && bar.parentElement !== document.body) document.body.append(bar);
  if (!on && home && bar.parentElement !== home) home.insertBefore(bar, $('#slEmpty'));
  bar.classList.toggle('kb', on);
  bar.style.bottom = on ? cover + 'px' : '';
  document.body.classList.toggle('sl-kb', on);
  document.body.style.setProperty('--kb', on ? cover + 'px' : '0px');
  if (on) keepCaretVisible(bar);
}
// 쓰고 있는 줄이 키보드·버튼 줄 뒤로 숨지 않게 본문을 올린다
function keepCaretVisible(bar) {
  const ta = Ed.ed.ta, sc = $('#page');
  if (!ta || !sc || !vv) return;
  const r = ta.getBoundingClientRect();
  const limit = vv.offsetTop + vv.height - bar.offsetHeight - 8;
  if (r.bottom > limit) sc.scrollTop += Math.ceil(r.bottom - limit);
}
const queueBar = () => { if (!barRaf) barRaf = requestAnimationFrame(placeBar); };
vv?.addEventListener('resize', queueBar);
vv?.addEventListener('scroll', queueBar);
document.addEventListener('focusin', queueBar);
document.addEventListener('focusout', () => setTimeout(queueBar, 50));
document.addEventListener('input', e => { if (document.body.classList.contains('sl-kb') && e.target.classList?.contains('slin')) queueBar(); });

// ---------- 끌어서 순서 변경 (그날 목록 안에서, 손잡이로) ----------
document.addEventListener('pointerdown', e => {
  const grip = e.target.closest('#slSide [data-slgrip]');
  if (!grip || e.button > 0) return;
  e.preventDefault();
  const li = grip.closest('.slc'), list = li.parentElement, scroller = $('#slSide .slbody') || $('#page');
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
    for (const sc of [scroller, $('#page')]) {
      const r = sc.getBoundingClientRect();
      const d = lastY < r.top + 48 ? -8 : lastY > r.bottom - 48 ? 8 : 0;
      if (d && sc.scrollHeight > sc.clientHeight) { sc.scrollTop += d; place(lastY); break; }
    }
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
    if (ids.join() !== startIds && S.reorderSlips(sd(), ui.day, ids)) persistSlips();
    paintSide();
  };
  document.addEventListener('pointermove', move, { passive: false });
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
});
