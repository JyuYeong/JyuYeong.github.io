// v2.8.17 Task 문서: Task마다 하나, 계속 고쳐 쓰는 참조 자료 (크래시 서버 목록, 반복하는 명령어 절차 등)
// - 작업 이력(시간순으로 쌓는 기록)·쪽지(현장 임시 메모)와 달리 "지금 상태"를 고쳐 쓰는 문서
// - 상세 화면: 기본 접힘(머리 목차만), 펼치면 그 자리에서 편집. "크게 보기"는 넓은 화면이면 상세 옆에 나란히,
//   좁은 화면(휴대폰·폴드 접힘·반쪽 창)이면 전체 화면으로
// - 편집기는 쪽지 편집기(sliped.js)를 함께 쓴다(한 번에 한 곳). 붙지 않은 곳은 같은 모양의 읽기 전용으로 그려 두고,
//   누르면 편집기를 가져와 누른 자리에서 바로 이어 쓴다
// - 블라인드(||…||)는 쪽지와 같다. Drive에는 문서마다 파일 하나(tm2-doc-<id>.json), 두 기기에서 함께 고치면 이 기기 내용을 남기고
//   다른 기기 내용은 conflict로 보관해 고르게 한다 (sync.js mergeDoc)
// - 구조는 kind('task' | 나중에 'topic')로 넓힐 수 있게 해 두었다
import * as S from './store.js';
import { st, selTask, taskById, persistDocs, detailMode, clampPanelW } from './state.js';
import { $, esc, ic, toast, openMenu, armed, copyText, openDlg, dlg } from './util.js';
import * as Ed from './sliped.js';
import * as Blind from './blind.js';
import { onVaultChange } from './vault.js';
import { releaseEditor as releaseSlipEditor, barHtml } from './slips.js';
import { renderList, renderPanel, fmtTs } from './render.js';

const KIND = 'task';
const du = { open: new Set(), pane: false, warned: false };
const nowIso = () => new Date().toISOString();
const docOf = id => S.docOf(st.docs, KIND, id);
const docById = id => st.docs?.docs.find(d => d.id === id) || null;

// ---------- 조회 (render.js에서 씀) ----------
export const hasDoc = t => !!t && S.hasDocBody(docOf(t.id));
export function docBadge(t) {
  if (!hasDoc(t)) return '';
  return `<button type="button" class="docb" data-act="doc-open" data-id="${t.id}" title="문서 열기" aria-label="문서 열기">${ic('note')}</button>`;
}
// 검색용 글자 (가린 내용·서식 기호 제외)
export function docSearchText(t) {
  const d = docOf(t.id);
  if (!S.hasDocBody(d)) return '';
  return Blind.plainOf(d.body).replace(/[#>*_=~`|-]+/g, ' ');
}

// ---------- 보기 방식 ----------
// 'side': 오른쪽 상세 패널 왼쪽에 나란히 / 'pair': 가운데 창을 반으로 나눠 나란히 / 'full': 전체 화면
// 'side'에서는 목록 위에 겹쳐 띄운다(목록 폭을 줄이지 않음): 상세 패널 바로 왼쪽, 사이드바 오른쪽까지
const DOC_MIN = 400, DOC_MAX = 880, PAIR_MIN = 840;
const sideW = () => $('#side')?.getBoundingClientRect().width || 0;
function paneMode() {
  const m = detailMode();
  if (m === 'side') return innerWidth - sideW() - clampPanelW(st.ui.panelW) >= DOC_MIN ? 'side' : 'full';
  if (m === 'center' && innerWidth >= PAIR_MIN) return 'pair';
  return 'full';
}
function applyPaneLayout(on) {
  const b = document.body, mode = on ? paneMode() : '';
  for (const k of ['side', 'pair', 'full']) b.classList.toggle('dp-' + k, mode === k);
  b.classList.toggle('doc-pane', !!on);
  const r = document.documentElement.style;
  if (mode === 'side') {
    const pw = clampPanelW(st.ui.panelW);
    const avail = innerWidth - sideW() - pw;
    // 쪽지 화면에서는 쪽지를 보면서 쓰도록 남는 폭의 절반 남짓만
    const want = st.ui.page.kind === 'slips' ? avail * 0.55 : avail;
    r.setProperty('--dw', Math.round(Math.max(DOC_MIN, Math.min(DOC_MAX, want, avail))) + 'px');
  } else if (mode === 'pair') {
    const tw = Math.min(1500, innerWidth - 32);
    const pwc = Math.round(Math.max(380, Math.min(560, tw * 0.42)));
    r.setProperty('--dpl', Math.round((innerWidth - tw) / 2) + 'px');
    r.setProperty('--dpw', pwc + 'px');
    r.setProperty('--dpd', (tw - pwc - 12) + 'px');
  }
}
addEventListener('resize', () => { if (document.body.classList.contains('doc-pane')) applyPaneLayout(true); });

// ---------- 그리기 ----------
const PLACEHOLDER = `<div class="dph"><p>서버 목록·명령어 절차처럼 이 Task를 하는 동안 계속 고쳐 쓰는 자료를 적어 두세요.</p>
  <p class="hint">표: 아래 ${ic('table')} 버튼, 또는 <code>| 서버 | IP |</code> 입력 후 Enter · 엑셀·위키 표를 붙여 넣으면 표로 바뀝니다 · <code>[ ]</code> 칸은 눌러서 체크</p></div>`;
const viewHtml = d => (S.hasDocBody(d) ? Ed.renderHtml(d.body, { blind: true }) : PLACEHOLDER);
const shortTs = iso => fmtTs(iso);
function outlineHtml(d, { max = 5 } = {}) {
  const o = S.docOutline(d?.body);
  if (!o.length) return '';
  const top = Math.min(...o.map(x => x.level));
  const list = o.filter(x => x.level <= top + 1).slice(0, max);
  return list.map(x => `<button type="button" class="doc-h${x.level > top ? ' sub' : ''}" data-act="doc-goto" data-line="${x.line}" title="${esc(x.text)}">${esc(x.text)}</button>`).join('')
    + (o.length > list.length ? `<span class="doc-more">+${o.length - list.length}</span>` : '');
}
function firstLine(d) {
  const l = String(d?.body || '').split('\n').find(x => x.trim() && !/^\s*(```|\|?\s*:?-{3})/.test(x));
  return l ? Blind.plainOf(l).replace(/[#>*_=~`|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
}
function conflictHtml(d) {
  if (!d?.conflict) return '';
  return `<div class="doccf" role="alert"><span>다른 기기에서 고친 내용과 겹쳐, 이 기기 내용을 남기고 다른 기기 내용(${esc(shortTs(d.conflict.at) || '시각 모름')})은 따로 보관했습니다.</span>
    <button type="button" class="btn xs" data-act="doc-cf-view" data-id="${d.id}">보관본 보기</button></div>`;
}
const hostHtml = (t, d, where) => `<div class="sled dochost" data-act-host="doc" data-ref="${t.id}" data-id="${S.docId(KIND, t.id)}" data-where="${where}" aria-label="${esc(t.title)} 문서">${viewHtml(d)}</div>`;
const barBox = where => `<div class="slbar docbar" data-where="${where}" role="toolbar" aria-label="문서 서식">${barHtml().replaceAll('data-act="sl-fmt"', 'data-act="doc-fmt"')}</div>`;

// 상세 화면의 문서 칸 (render.js panelHtml에서 부른다)
export function docSecHtml(t) {
  if (!st.docs) return '';
  const d = docOf(t.id), has = S.hasDocBody(d);
  const open = du.open.has(t.id);
  const inPane = du.pane && paneMode() !== 'full';
  const meta = has ? `<span class="dmeta" data-doc-meta="${t.id}">수정 ${esc(shortTs(d.updated_at))}</span>` : '';
  const sum = !open ? (has ? (outlineHtml(d) ? `<span class="doutl">${outlineHtml(d, { max: 4 })}</span>` : `<span class="dsum1">${esc(firstLine(d))}</span>`) : '<span class="dsum1 none">없음</span>') : '';
  return `<section class="psec docsec" id="docSec">
    <div class="shrow"><button type="button" class="sh" data-act="doc-toggle" data-id="${t.id}" aria-expanded="${open}">${ic('chev')}문서</button>
      ${d?.conflict ? '<span class="dcfb" title="다른 기기 내용과 겹침">겹침</span>' : ''}${sum}${meta}
      <button type="button" class="icbtn sm dexp" data-act="doc-pane" data-id="${t.id}" title="${inPane ? '상세 안에서 보기' : '크게 보기'}" aria-label="${inPane ? '상세 안에서 보기' : '문서 크게 보기'}">${ic(inPane ? 'shrink' : 'expand')}</button></div>
    ${open ? (inPane ? `<p class="hint dinp">옆 창에서 보고 있습니다. <button type="button" class="lnk" data-act="doc-pane" data-id="${t.id}">여기서 보기</button></p>`
      : `<div class="docwrap" data-where="inline">${conflictHtml(d)}${hostHtml(t, d, 'inline')}${barBox('inline')}</div>`) : ''}
  </section>`;
}

// 옆 창 / 전체 화면
function paneHtml(t, d) {
  const full = paneMode() === 'full';
  const o = outlineHtml(d, { max: 12 });
  return `<div class="dph2">
      <button type="button" class="icbtn" data-act="doc-pane-close" aria-label="${full ? '상세로 돌아가기' : '문서 창 닫기'}">${ic(full ? 'chevL' : 'x')}</button>
      <div class="dpt"><span class="k">${ic('note')}문서</span><span class="tt">${esc(t.title || '(제목 없음)')}</span></div>
      <span class="dmeta" data-doc-meta="${t.id}">${S.hasDocBody(d) ? '수정 ' + esc(shortTs(d.updated_at)) : ''}</span>
      <button type="button" class="icbtn" data-act="doc-menu" data-id="${t.id}" aria-label="문서 메뉴" aria-haspopup="menu">${ic('dots')}</button></div>
    ${o ? `<div class="doutl pane" id="docOutl">${o}</div>` : ''}
    <div class="dpb"><div class="docwrap" data-where="pane">${conflictHtml(d)}${hostHtml(t, d, 'pane')}</div></div>
    ${barBox('pane')}`;
}
export function renderDocPane() {
  const el = $('#docpane');
  if (!el) return;
  const t = selTask();
  if (!t || !st.docs) du.pane = false;
  if (!du.pane) {
    if (mounted('pane')) release();
    el.hidden = true; el.innerHTML = ''; delete el.dataset.ref;
    applyPaneLayout(false);
    return;
  }
  applyPaneLayout(true);
  el.hidden = false;
  const d = docOf(t.id);
  if (el.dataset.ref === t.id && mounted('pane')) { refreshMeta(t.id); return; } // 편집 중이면 그대로
  if (mounted('pane')) release();
  el.innerHTML = paneHtml(t, d);
  el.dataset.ref = t.id;
}

// ---------- 편집기 붙이기·내려놓기 ----------
const mounted = where => Ed.ed.owner === 'doc' && !!Ed.ed.host && Ed.ed.host.dataset.where === where && Ed.ed.host.isConnected;
function mountHost(host, x, y) {
  if (!st.docs || Ed.ed.host === host) return;
  if (Ed.ed.owner === 'memo' && Ed.ed.host?.isConnected) { toast('보안메모 창을 닫은 뒤 편집할 수 있습니다'); return; }
  const t = taskById(host.dataset.ref);
  if (!t) return;
  if (Ed.ed.owner === 'doc') release({ quiet: true }); else releaseSlipEditor();
  const d = S.ensureDoc(st.docs, KIND, t.id);
  host.innerHTML = ''; // 안내 문구 지우기 (빈 문서)
  Ed.mount(host, d, { owner: 'doc', blind: true, onChange: b => saveBody(d.id, b), onLeaveLine, onRelease: release });
  host.closest('.docwrap')?.classList.add('ed');
  document.querySelectorAll(`.docbar[data-where="${host.dataset.where}"]`).forEach(b => b.classList.add('on'));
  if (x == null) Ed.activate(Ed.lineCount() - 1, 'end');
  else Ed.clickAt(x, y);
}
// 저장하고 내려놓는다. quiet: 다른 곳이 바로 가져가는 중(쪽지 화면을 다시 그리지 않음)
function release({ quiet = false } = {}) {
  if (Ed.ed.owner !== 'doc' || !Ed.ed.host) return;
  const id = Ed.ed.slipId, host = Ed.ed.host;
  const b = Ed.unmount();
  if (b !== null) saveBody(id, b, { now: true, quiet: true });
  host.closest('.docwrap')?.classList.remove('ed');
  document.querySelectorAll(`.docbar[data-where="${host.dataset.where}"]`).forEach(x => x.classList.remove('on'));
  if (host.isConnected) host.innerHTML = viewHtml(docById(id));
  if (!quiet && st.ui.page.kind === 'slips') renderList(); // 쪽지 화면이면 쪽지 편집기를 다시 붙인다
}
export const releaseDocEditor = () => release();
function onLeaveLine(raw) {
  if (!Blind.canEncrypt() && Blind.hasPending(raw || '') && !du.warned) {
    du.warned = true;
    toast('가린 부분은 보안 영역을 한 번 열면 암호화됩니다. 그 전까지 이 기기 밖으로는 올리지 않습니다', { act: 'v-open', label: '보안 영역' });
  }
}
function saveBody(id, body, { now = false, quiet = false } = {}) {
  const d = docById(id);
  if (!d || d.body === body) return;
  if (body.length > S.DOC_MAX && !d._big) { d._big = true; toast(`문서가 깁니다 (${S.DOC_MAX.toLocaleString()}자 넘음). 상세 자료는 Obsidian Wiki로 옮기는 것을 권합니다`); }
  const hadBody = S.hasDocBody(d);
  d.body = body; d.updated_at = nowIso();
  persistDocs(now);
  refreshMeta(d.ref);
  if (!quiet && hadBody !== S.hasDocBody(d)) renderList(); // 카드의 문서 표시
}
function refreshMeta(ref) {
  const d = docOf(ref);
  document.querySelectorAll(`[data-doc-meta="${ref}"]`).forEach(el => { el.textContent = S.hasDocBody(d) ? '수정 ' + shortTs(d.updated_at) : ''; });
  const o = $('#docOutl');
  if (o && $('#docpane')?.dataset.ref === ref) o.innerHTML = outlineHtml(d, { max: 12 });
}

// 동기화 전에: 편집 중인 내용(아직 저장 예약 전)을 문서에 반영해 두어야 "이 기기도 고침"을 바르게 판단한다
export function pullEditor() {
  if (Ed.ed.owner !== 'doc' || !Ed.ed.host) return;
  const d = docById(Ed.ed.slipId);
  const b = Ed.body();
  if (d && d.body !== b) { d.body = b; d.updated_at = nowIso(); persistDocs(); }
}
// 다른 기기 변경이 들어온 뒤: 붙어 있는 편집기·읽기 전용 화면을 새 내용으로
export function onDocsMerged() {
  if (Ed.ed.owner === 'doc' && Ed.ed.host) {
    const d = docById(Ed.ed.slipId);
    if (d && d.body !== Ed.body()) {
      const c = Ed.cursor();
      if (c) { Ed.commit(false); Ed.setBody(d.body); Ed.activate(Math.min(c.line, Ed.lineCount() - 1), { disp: c.disp }); }
      else Ed.setBody(d.body);
    }
  }
  repaintViews();
  if (du.pane) { const el = $('#docpane'); if (el && !mounted('pane')) delete el.dataset.ref; renderDocPane(); }
}
// 편집기가 붙지 않은 문서 화면 다시 그리기 (가린 내용 보이기·숨기기, 동기화)
function repaintViews() {
  document.querySelectorAll('.dochost').forEach(h => {
    if (h === Ed.ed.host) return;
    const d = docById(h.dataset.id);
    h.innerHTML = viewHtml(d);
    const cf = h.closest('.docwrap')?.querySelector('.doccf');
    if (cf && !d?.conflict) cf.remove();
  });
}
Ed.onRepaint(repaintViews);

// 상세 패널을 다시 그릴 때(render.js) 펼친 문서에서 쓰던 편집기를 잃지 않게: 그리기 전에 떼어 두었다가 새 자리에 다시 끼운다
export function beforePanelRender() {
  if (!mounted('inline') || !$('#panel').contains(Ed.ed.host)) return null;
  const ta = Ed.ed.ta, focused = !!ta && document.activeElement === ta;
  const keep = { host: Ed.ed.host, focused, sel: focused ? [ta.selectionStart, ta.selectionEnd] : null };
  keep.host.remove();
  return keep;
}
export function afterPanelRender(keep) {
  if (!keep) {
    if (Ed.ed.owner === 'doc' && Ed.ed.host && !Ed.ed.host.isConnected) release();
    renderDocPane();
    return;
  }
  const ph = $('#panel .dochost[data-where="inline"]');
  if (ph && ph.dataset.id === Ed.ed.slipId) {
    ph.replaceWith(keep.host);
    keep.host.closest('.docwrap')?.classList.add('ed');
    document.querySelectorAll('.docbar[data-where="inline"]').forEach(b => b.classList.add('on'));
    const ta = Ed.ed.ta;
    if (keep.focused && ta) { ta.focus({ preventScroll: true }); ta.setSelectionRange(...keep.sel); }
    Ed.syncBar(); // 서식 버튼 줄이 새로 그려졌다
  } else release();
  renderDocPane();
}

// ---------- 보관본 (겹침) ----------
function conflictDialog(id) {
  const d = docById(id);
  if (!d?.conflict) return;
  openDlg('doccf', '다른 기기에서 고친 내용 (보관본)', `<p class="hint">지금 문서는 이 기기에서 고친 내용입니다. 보관본을 보고 필요한 부분을 옮겨 적거나, 보관본으로 바꿀 수 있습니다.</p>
    <div class="sled static doccfv">${Ed.renderHtml(d.conflict.body, { blind: true })}</div>
    <div class="btns"><button type="button" class="btn danger" data-act="doc-cf-drop" data-id="${id}">버리기</button>
      <button type="button" class="btn" data-act="doc-cf-copy" data-id="${id}">복사</button>
      <button type="button" class="btn primary" data-act="doc-cf-take" data-id="${id}" title="지금 내용은 보관본으로 남깁니다">이 내용으로 바꾸기</button></div>`);
}
function resolveConflict(id, take) {
  const d = docById(id);
  if (!d?.conflict) return;
  if (Ed.ed.owner === 'doc' && Ed.ed.slipId === id) release({ quiet: true });
  if (take) { const mine = d.body; d.body = d.conflict.body; d.conflict = { body: mine, at: d.updated_at }; }
  else d.conflict = null;
  d.updated_at = nowIso();
  persistDocs(true);
  dlg.close();
  renderPanel();
  if (du.pane) { const el = $('#docpane'); if (el) delete el.dataset.ref; renderDocPane(); }
  toast(take ? '보관본으로 바꿨습니다. 원래 내용은 보관본으로 남겨 두었습니다' : '보관본을 버렸습니다');
}

// ---------- 문서 안 머리로 이동 ----------
function gotoLine(ref, line) {
  const host = document.querySelector(`#docpane .dochost[data-ref="${ref}"]`) || document.querySelector(`#panel .dochost[data-ref="${ref}"]`);
  const el = host?.querySelector(`.sln[data-i="${line}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1200);
}

// ---------- 사용자 동작 ----------
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="doc-"]');
  if (!el || el.disabled) return;
  const id = el.dataset.id;
  switch (el.dataset.act) {
    case 'doc-toggle': {
      if (du.open.has(id)) { du.open.delete(id); if (mounted('inline')) release(); } else du.open.add(id);
      renderPanel('[data-act="doc-toggle"]');
      break;
    }
    case 'doc-open': { // 카드의 문서 표시: 상세를 열고 문서 펼치기 (넓은 화면은 옆 창)
      e.stopPropagation();
      st.ui.selectedId = id;
      du.open.add(id);
      du.pane = paneMode() !== 'full';
      renderPanel(); renderList();
      break;
    }
    case 'doc-pane': {
      const t = taskById(id) || selTask();
      if (!t) break;
      const inPane = du.pane && paneMode() !== 'full';
      if (inPane) { du.pane = false; du.open.add(t.id); }
      else { if (mounted('inline')) release({ quiet: true }); du.pane = true; du.open.add(t.id); }
      renderPanel();
      if (du.pane && paneMode() === 'full') setTimeout(() => $('#docpane .dochost') && $('#docpane .dpb')?.scrollTo(0, 0), 0);
      break;
    }
    case 'doc-pane-close': du.pane = false; renderPanel(); break;
    case 'doc-goto': {
      const ref = el.closest('[data-ref]')?.dataset.ref || $('#docpane')?.dataset.ref || selTask()?.id;
      if (!ref) break;
      if (el.closest('#panel') && !du.open.has(ref)) { du.open.add(ref); renderPanel(); }
      requestAnimationFrame(() => gotoLine(ref, el.dataset.line));
      break;
    }
    case 'doc-fmt': {
      const where = el.closest('.docbar')?.dataset.where;
      const host = where === 'pane' ? $('#docpane .dochost') : $('#panel .dochost');
      if (host && Ed.ed.host !== host) mountHost(host);
      if (Ed.ed.host === host) Ed.format(el.dataset.v);
      break;
    }
    case 'doc-menu': {
      const d = docOf(id);
      openMenu(el, [
        { label: 'Markdown으로 복사', icon: ic('copy'), disabled: !S.hasDocBody(d), onPick: async () => { pullEditor(); toast((await copyText(Blind.redact(docOf(id)?.body || ''))) ? '문서를 복사했습니다 (가린 부분은 빼고)' : '복사하지 못했습니다'); } },
        { label: '상세 안에서 보기', icon: ic('shrink'), onPick: () => { du.pane = false; du.open.add(id); renderPanel(); } },
        { label: '문서 비우기', icon: ic('trash'), disabled: !S.hasDocBody(d), onPick: () => clearDialog(id) },
      ]);
      break;
    }
    case 'doc-clear': {
      if (!armed(el, '한 번 더 누르면 비웁니다')) break;
      const d = docOf(id);
      if (!d) break;
      if (Ed.ed.owner === 'doc' && Ed.ed.slipId === d.id) release({ quiet: true });
      const old = d.body;
      d.body = ''; d.updated_at = nowIso();
      persistDocs(true); dlg.close(); renderPanel(); renderList();
      if (du.pane) { const p = $('#docpane'); if (p) delete p.dataset.ref; renderDocPane(); }
      du.undo = { id: d.id, body: old };
      toast('문서를 비웠습니다', { act: 'doc-undo', id: d.id, label: '되돌리기' });
      break;
    }
    case 'doc-undo': {
      const d = docById(id);
      if (!d || du.undo?.id !== id) break;
      if (Ed.ed.owner === 'doc' && Ed.ed.slipId === id) release({ quiet: true });
      d.body = du.undo.body; d.updated_at = nowIso(); du.undo = null;
      persistDocs(true); renderPanel(); renderList();
      if (du.pane) { const p = $('#docpane'); if (p) delete p.dataset.ref; renderDocPane(); }
      $('#toast').hidden = true;
      break;
    }
    case 'doc-cf-view': conflictDialog(id); break;
    case 'doc-cf-take': resolveConflict(id, true); break;
    case 'doc-cf-drop': if (armed(el, '한 번 더 누르면 버립니다')) resolveConflict(id, false); break;
    case 'doc-cf-copy': copyText(docById(id)?.conflict?.body || '').then(ok => toast(ok ? '보관본을 복사했습니다' : '복사하지 못했습니다')); break;
  }
});
function clearDialog(id) {
  const t = taskById(id);
  openDlg('docclear', '문서 비우기', `<p>“${esc(t?.title || '')}” 문서 내용을 모두 지웁니다. 바로 뒤에는 토스트에서 되돌릴 수 있습니다.</p>
    <div class="btns"><button type="button" class="btn" data-act="close-dlg">취소</button><button type="button" class="btn danger" data-act="doc-clear" data-id="${id}">비우기</button></div>`);
}
// 읽기 전용 문서를 누르면 편집기를 가져와 그 자리에서 편집 (링크·버튼·가린 내용은 그대로 동작)
document.addEventListener('click', e => {
  const host = e.target.closest?.('.dochost');
  if (!host || Ed.ed.host === host) return;
  if (e.target.closest('a, [data-act]')) return;
  e.stopPropagation();
  mountHost(host, e.clientX, e.clientY);
}, true);
// Esc: 전체 화면 문서는 편집 중이 아니면 닫기
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !du.pane || dlg.open) return;
  if (!$('#docpane')?.contains(document.activeElement) && document.activeElement !== document.body) return;
  if (Ed.isEditing() && Ed.ed.owner === 'doc') return; // 편집기의 Esc는 줄 편집 끝내기
  e.stopImmediatePropagation(); // 상세 창까지 닫지 않게
  du.pane = false; renderPanel();
});
// 보안 영역을 열면 기다리던 블라인드를 암호화하고, 잠그면 보이던 가린 내용을 다시 가린다
onVaultChange(async what => {
  if (!st.docs) return;
  if (what === 'unlock' || what === 'meta') {
    if (!Blind.canEncrypt()) return;
    let n = 0;
    for (const d of st.docs.docs) {
      if (!Blind.hasPending(d.body) || (Ed.ed.owner === 'doc' && Ed.ed.slipId === d.id)) continue;
      const before = d.body;
      let r;
      try { r = await Blind.encryptBody(before); } catch { continue; }
      if (r.changed && d.body === before) { d.body = r.body; d.updated_at = nowIso(); n++; }
    }
    if (Ed.ed.owner === 'doc' && Ed.ed.host) await Ed.lockAll();
    if (n) persistDocs();
  }
  repaintViews();
});
// 앱을 내리거나 닫을 때 편집 중인 문서를 바로 저장
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && st.docs) { pullEditor(); persistDocs(true); } });
addEventListener('pagehide', () => { if (st.docs) { pullEditor(); persistDocs(true); } });
// 상세가 닫히면(선택 없음) 옆 창도 닫는다
export function onPanelClosed() { du.pane = false; }
