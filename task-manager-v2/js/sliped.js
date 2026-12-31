// 쪽지 편집기 (V8): 줄 단위 실시간 미리보기
// - 본문은 마크다운 텍스트 한 덩어리. 화면에서는 줄마다 나눠 그리고, 커서가 있는 줄만 입력칸(textarea)으로 바꿔 문법을 그대로 보여 준다
// - 한글 조합은 브라우저 기본 입력칸이 처리한다 (외부 편집기 라이브러리 없음)
// - 편집 중인 줄의 암호문(||!…||)은 짧은 자리 표시(||🔒n||)로 바꿔 보여 주고, 줄을 벗어날 때 되돌린다
import { esc } from './util.js';
import * as Blind from './blind.js';

// owner: 'slip'(쪽지) | 'memo'(보안메모, V8.5). blind: 블라인드(||…||) 사용 여부 — 보안메모는 이미 암호화되므로 끈다
// v2.8.17: owner 'doc'(Task 문서)도. onRelease: 다른 곳이 편집기를 가져갈 때 그 주인이 저장하고 내려놓는 함수
export const ed = { host: null, slipId: null, owner: 'slip', blind: true, lines: [''], active: -1, ta: null, tokens: [], revealed: new Set(), last: null, onChange: null, onEdit: null, onLeaveLine: null, onRelease: null, ph: '' };
// v2.8.31: owner 'log'(작업 이력 창)도. onEdit: 글이 바뀔 때마다 바로 부른다(onChange는 0.2초 모아서). ph: 한 줄짜리 빈 글의 안내 문구
// 다시 그릴 때 알림 (편집기가 붙지 않은 읽기 전용 문서도 가린 내용 보이기·숨기기를 따라가도록)
const paintListeners = new Set();
export const onRepaint = fn => paintListeners.add(fn);
let infos = [];
let locking = false;

// ---------- 줄 해석 ----------
const FENCE_RE = /^\s*```/;
const UL_RE = /^(\s*)([-*+])\s(\[[ xX]\]\s)?(.*)$/;
const OL_RE = /^(\s*)(\d+)([.)])\s(.*)$/;
const Q_RE = /^(\s*)>\s?(.*)$/; // V8.9: 들여 쓴 인용도
const H_RE = /^(#{1,4})\s+(.*)$/;
const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;
// 줄 앞 기호 (서식 버튼·Enter 이어 쓰기용)
const PFX_RE = /^(\s*)(?:([-*+])\s(?:\[[ xX]\]\s)?|(\d+)([.)])\s|>\s?|#{1,4}\s+)/;
// V8.9: 코드 블록은 여는 ``` 줄의 들여쓰기를 블록 전체에 적용하고(줄마다 그만큼 걷어 내 그린다), blk 번호로 묶는다
//       (커서가 그 블록 안에 있을 때만 ``` 줄이 글자로 보이고, 밖이면 코드 상자의 위·아래 테두리로만 보인다)
const leadOf = raw => raw.match(/^\s*/)[0].replace(/\t/g, '  ').length;
// v2.8.17 표: `|`로 시작하는 줄이 두 줄 이상 이어지고 둘째 줄이 구분 줄(| --- | :-: |)이면 표 블록(tb 번호로 묶음)
//   커서가 그 표 안에 있으면 블록 전체를 원문으로, 밖이면 칸을 맞춘 표로 그린다 (코드 블록의 ``` 줄과 같은 방식)
const ROW_RE = /^\s*\|.*\|/;
const DEL_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const isRowLine = raw => ROW_RE.test(raw) || /^\s*\|\s*\S/.test(raw);
// 칸 나누기: 원문 위치 [{ s, e }] (앞뒤 공백 제외). \| 와 블라인드 ||…||, 인라인 코드 안의 |는 칸 구분이 아니다
export function cellsOf(raw, blind = ed.blind) {
  const skip = [];
  if (blind) for (const p of Blind.scan(raw)) if (p.type !== 'text') skip.push([p.start, p.end]);
  raw.replace(/`[^`\n]+`/g, (m, off) => { skip.push([off, off + m.length]); return m; });
  const inSkip = k => skip.find(([a, b]) => k >= a && k < b);
  const pipes = [];
  for (let k = 0; k < raw.length; k++) {
    const sk = inSkip(k);
    if (sk) { k = sk[1] - 1; continue; }
    if (raw[k] === '\\') { k++; continue; }
    if (raw[k] === '|') pipes.push(k);
  }
  if (!pipes.length) return [];
  const bounds = [];
  const first = raw.slice(0, pipes[0]).trim() ? -1 : pipes[0];
  const cuts = first === -1 ? [-1, ...pipes] : pipes;
  for (let n = 0; n < cuts.length; n++) {
    const a = cuts[n] + 1, b = n + 1 < cuts.length ? cuts[n + 1] : raw.length;
    if (n + 1 === cuts.length && !raw.slice(a).trim()) break; // 끝 | 뒤 빈칸
    let s = a, e = b;
    while (s < e && /\s/.test(raw[s])) s++;
    while (e > s && /\s/.test(raw[e - 1])) e--;
    bounds.push({ s, e, a, b });
  }
  return bounds;
}
const alignOf = c => { const l = c.startsWith(':'), r = c.endsWith(':'); return l && r ? 'center' : r ? 'right' : ''; };
function tablePass(lines, out) {
  let tb = 0;
  for (let i = 0; i < lines.length; i++) {
    const ok = k => k < lines.length && out[k].kind !== 'code' && out[k].kind !== 'fence' && isRowLine(lines[k]);
    if (!ok(i) || !ok(i + 1) || !DEL_RE.test(lines[i + 1])) continue;
    let e = i + 1;
    while (ok(e + 1)) e++;
    tb++;
    const cols = cellsOf(lines[i]).length;
    const al = cellsOf(lines[i + 1]).map(c => alignOf(lines[i + 1].slice(c.s, c.e)));
    for (let k = i; k <= e; k++) out[k] = { kind: 'tr', pl: 0, tb, row: k - i, head: k === i, del: k === i + 1, cols, al };
    i = e;
  }
  return out;
}
function analyze(lines) {
  return tablePass(lines, analyzeBase(lines));
}
function analyzeBase(lines) {
  let code = null, blk = 0;
  return lines.map(raw => {
    if (FENCE_RE.test(raw)) {
      if (!code) { const lead = leadOf(raw); code = { lead, ind: Math.floor(lead / 2), blk: ++blk }; return { kind: 'fence', pl: 0, ind: code.ind, blk: code.blk, open: true, lang: raw.trim().slice(3).trim() }; }
      const c = code; code = null;
      return { kind: 'fence', pl: 0, ind: c.ind, blk: c.blk, open: false };
    }
    if (code) return { kind: 'code', pl: Math.min(code.lead, leadOf(raw)), ind: code.ind, blk: code.blk };
    if (!raw.trim()) return { kind: 'empty', pl: 0 };
    let m;
    if ((m = raw.match(H_RE))) return { kind: 'h', pl: raw.length - m[2].length };
    if (HR_RE.test(raw)) return { kind: 'hr', pl: raw.length };
    if ((m = raw.match(UL_RE))) return { kind: 'ul', pl: raw.length - m[4].length, ind: Math.floor(m[1].replace(/\t/g, '  ').length / 2), cb: m[3] ? (/[xX]/.test(m[3]) ? 'on' : 'off') : '' };
    if ((m = raw.match(OL_RE))) return { kind: 'ol', pl: raw.length - m[4].length, ind: Math.floor(m[1].replace(/\t/g, '  ').length / 2), num: m[2] + m[3] };
    if ((m = raw.match(Q_RE))) return { kind: 'q', pl: raw.length - m[2].length, ind: Math.floor(m[1].replace(/\t/g, '  ').length / 2) };
    return { kind: 'p', pl: 0 };
  });
}
// 편집 중인 줄이 들어 있는 코드 블록 번호 (없으면 0)
const activeBlk = () => (ed.active >= 0 ? infos[ed.active]?.blk || 0 : 0);
// 편집 중인 줄이 들어 있는 표 번호 (없으면 0)
const activeTb = () => (ed.active >= 0 ? infos[ed.active]?.tb || 0 : 0);

// ---------- 그리기 ----------
// 인라인 서식: 코드 → 링크 → 굵게 → 하이라이트 → 취소선 → 기울임 (원문 HTML은 모두 이스케이프)
function mdInline(src) {
  const codes = [];
  let s = src.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s);
  const links = [];
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => { links.push(`<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`); return `\u0001${links.length - 1}\u0001`; });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, p, u) => { links.push(`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`); return `${p}\u0001${links.length - 1}\u0001`; });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/==([^=\n]+)==/g, '<mark>$1</mark>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => links[+i]);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
}
// 블라인드 조각: 글자는 CSS(::before)로만 보여서, 클릭 위치 계산(글자 수 세기)에 끼어들지 않는다
function blindHtml(p) {
  if (p.type === 'tok') {
    const plain = ed.revealed.has(p.tok) ? Blind.cached(p.tok) : null;
    return plain !== null
      ? `<button type="button" class="blind on" data-act="sl-blind" data-tok="${p.tok}" data-plain="${esc(plain)}" aria-label="가린 내용 ${esc(plain)}, 누르면 다시 가림"></button>`
      : `<button type="button" class="blind" data-act="sl-blind" data-tok="${p.tok}" aria-label="가린 내용 보기"></button>`;
  }
  if (p.type === 'wait') return '<span class="blind wait" title="다른 기기에서 암호화를 기다리는 중입니다"></span>';
  return '<span class="blind pend" title="아직 암호화되지 않았습니다. 보안 영역을 한 번 열면 암호화됩니다"></span>';
}
export function inlineHtml(text, { code = false, blind = ed.blind } = {}) {
  if (!blind) return code ? esc(text) : mdInline(text);
  return Blind.scan(text).map(p => (p.type === 'text' ? (code ? esc(p.text) : mdInline(p.text)) : blindHtml(p))).join('');
}
function lineHtml(i, lines = ed.lines, inf = infos, blind = ed.blind) {
  const raw = lines[i], f = inf[i];
  const inlineHtml = (t, o = {}) => inlineHtmlOf(t, { ...o, blind });
  const c = raw.slice(f.pl);
  let inner;
  switch (f.kind) {
    case 'fence': { // 블록 밖이면 기호를 숨기고 상자 테두리만 (여는 줄에 언어 이름이 있으면 작게)
      const show = lines === ed.lines && f.blk === activeBlk();
      if (!show) return `<div class="sln k-fence fold ${f.open ? 'fo' : 'fc'}" data-i="${i}"${f.ind ? ` style="--ind:${f.ind}"` : ''}><span class="slt">${f.lang ? esc(f.lang) : ''}</span></div>`;
      inner = `<span class="slt">${esc(raw.slice(Math.min(leadOf(raw), (f.ind || 0) * 2)))}</span>`; break;
    }
    case 'tr': {
      if (lines === ed.lines && f.tb === activeTb()) return `<div class="sln k-traw" data-i="${i}"><span class="slt">${esc(raw) || '​'}</span></div>`;
      if (f.del) return `<div class="sln k-tr tdl" data-i="${i}"><span class="slt"></span></div>`;
      const cells = cellsOf(raw, blind);
      const tds = [];
      for (let n = 0; n < Math.max(cells.length, f.cols); n++) {
        const cl = cells[n], txt = cl ? raw.slice(cl.s, cl.e).replace(/\\\|/g, '|') : '';
        const al = f.al[n] ? ` style="text-align:${f.al[n]}"` : '';
        const body = /^\[[ xX]\]$/.test(txt) ? `<span class="tcb${/[xX]/.test(txt) ? ' on' : ''}" data-ci="${n}" role="checkbox" aria-checked="${/[xX]/.test(txt)}" aria-label="체크"></span>` : inlineHtml(txt);
        tds.push(`<span class="tc"${al}>${body}</span>`);
      }
      return `<div class="sln k-tr${f.head ? ' th' : ''}" data-i="${i}"><span class="slt">${tds.join('')}</span></div>`;
    }
    case 'code': inner = `<span class="slt">${inlineHtml(c, { code: true }) || '​'}</span>`; break;
    case 'hr': case 'empty': inner = '<span class="slt"></span>'; break;
    case 'ol': inner = `<span class="slb">${esc(f.num)}</span><span class="slt">${inlineHtml(c)}</span>`; break;
    case 'ul': inner = `${f.cb ? `<span class="slbox${f.cb === 'on' ? ' on' : ''}" aria-hidden="true"></span>` : ''}<span class="slt">${inlineHtml(c)}</span>`; break;
    default: inner = `<span class="slt">${inlineHtml(c)}</span>`;
  }
  const ind = f.ind ? ` style="--ind:${f.ind}" data-d="${f.ind % 3}"` : '';
  return `<div class="sln k-${f.kind}${f.cb ? ' cb' : ''}" data-i="${i}"${ind}>${inner}</div>`;
}
const inlineHtmlOf = (t, o) => inlineHtml(t, o);
// 줄들을 그린다. 표 블록은 가로 스크롤 상자(.sltb)로 감싼다 (편집 중인 표는 .raw — 원문 줄)
function linesHtml(lines, inf, blind) {
  const live = lines === ed.lines, at = live ? activeTb() : 0;
  let html = '';
  for (let i = 0; i < lines.length; i++) {
    const f = inf[i];
    if (f.tb && inf[i - 1]?.tb !== f.tb) html += `<div class="sltb${f.tb === at ? ' raw' : ''}" data-tb="${f.tb}"><div class="sltbi">`;
    html += lineHtml(i, lines, inf, blind);
    if (f.tb && inf[i + 1]?.tb !== f.tb) html += '</div></div>';
  }
  return html;
}
// 읽기 전용으로 그리기 (보안메모 내용 보기 등). 편집기와 같은 모양
export function renderHtml(text, { blind = false } = {}) {
  const lines = String(text || '').split('\n');
  return linesHtml(lines, analyze(lines), blind);
}
function paint() {
  if (!ed.host) return;
  infos = analyze(ed.lines);
  ed.host.innerHTML = linesHtml(ed.lines, infos, ed.blind);
  shownBlk = activeBlk();
  shownTb = activeTb();
  syncDepth();
}
// 커서가 다른 표로 들어가거나 나오면 그 표의 줄만 다시 그린다 (원문 ↔ 표)
let shownTb = 0;
function refreshTables() {
  if (!ed.host) return;
  const b = activeTb();
  if (b === shownTb) return false;
  const prev = shownTb;
  shownTb = b;
  for (const tb of [prev, b]) {
    if (!tb) continue;
    const box = ed.host.querySelector(`.sltb[data-tb="${tb}"]`);
    if (!box) { rerender(); return true; }
    box.classList.toggle('raw', tb === b);
    box.querySelectorAll('.sln[data-i]').forEach(el => {
      const i = +el.dataset.i;
      if (i === ed.active || !infos[i]) return;
      const t = document.createElement('div'); t.innerHTML = lineHtml(i);
      el.replaceWith(t.firstElementChild);
    });
  }
  return true;
}
// 커서가 다른 코드 블록으로 들어가거나 나오면 ``` 줄만 다시 그린다
let shownBlk = 0;
function refreshFences() {
  if (!ed.host) return;
  const b = activeBlk();
  if (b === shownBlk) return;
  shownBlk = b;
  ed.host.querySelectorAll('.sln.k-fence').forEach(el => {
    const i = +el.dataset.i;
    if (i === ed.active || !infos[i]) return;
    const t = document.createElement('div'); t.innerHTML = lineHtml(i);
    el.replaceWith(t.firstElementChild);
  });
}
export function rerender() {
  paintListeners.forEach(f => f());
  if (!ed.host) return;
  if (ed.ta) { const pos = caret(); const i = ed.active; paintKeep(); activate(i, { disp: pos }); return; }
  paint();
}
// 편집 중인 줄을 빼고 다시 그린다 (입력칸은 그대로 다시 끼운다)
function paintKeep() {
  const ta = ed.ta;
  if (!ta) { paint(); return; }
  const i = ed.active;
  ed.lines[i] = restore(ta.value);
  ed.ta = null; ed.active = -1;
  paint();
}

// ---------- 자리 표시 (편집 중인 줄의 암호문) ----------
function toDisplay(raw) {
  const tokens = [];
  if (!ed.blind) return { value: raw, tokens };
  const value = Blind.scan(raw).map(p => (p.type === 'tok' ? (tokens.push(p.tok), `||🔒${tokens.length}||`) : raw.slice(p.start, p.end))).join('');
  return { value, tokens };
}
function restore(disp) {
  if (!ed.blind) return disp;
  return Blind.scan(disp).map(p => (p.type === 'ph' ? (ed.tokens[p.n - 1] ? `||!${ed.tokens[p.n - 1]}||` : '') : disp.slice(p.start, p.end))).join('');
}
// 원문 위치 → 입력칸 위치 (암호문이 자리 표시 ||🔒n||로 줄어든 만큼 당긴다. 🔒는 UTF-16 두 칸)
function rawToDisp(raw, off) {
  if (!ed.blind) return off;
  let d = 0, n = 0;
  for (const p of Blind.scan(raw)) {
    if (p.start >= off) break;
    if (p.type === 'tok') {
      const ph = 6 + String(++n).length;
      if (off < p.end) return p.start + d + ph;
      d += ph - (p.end - p.start);
    }
  }
  return off + d;
}

// ---------- 편집 줄 ----------
const caret = () => (ed.ta ? ed.ta.selectionStart : 0);
function grow(ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
function kindClass() {
  if (!ed.ta) return;
  infos = analyze(ed.lines);
  const f = infos[ed.active] || { kind: 'p' };
  const box = ed.ta.parentElement;
  box.className = `sln editing k-${f.kind}`;
  if (f.ind) box.style.setProperty('--ind', f.ind); else box.style.removeProperty('--ind');
  hang(f);
  syncDepth();
}
// ---------- 단계 표시 (v2.8.19) ----------
// 편집 줄을 제자리에: 글머리·번호·인용 줄은 편집 중에도 본문 글자가 그려질 때와 같은 자리에 오게 한다.
// 원문의 들여쓰기 공백과 기호(`  - `)는 입력칸 왼쪽 여백 안으로 내어 건다(text-indent 음수). 원문·커서 위치 계산은 그대로
const hangCtx = document.createElement('canvas').getContext('2d');
function hang(f) {
  const ta = ed.ta, m = isDeep(f) || f.kind === 'q' ? ta.value.match(PFX_RE) : null;
  if (!m) { ta.style.paddingLeft = ta.style.textIndent = ''; return; }
  const cs = getComputedStyle(ta);
  hangCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const w = s => hangCtx.measureText(s.replace(/\t/g, '  ')).width;
  const base = 8 + (f.ind || 0) * 20;
  // 그려진 줄의 본문 시작 자리 (style.css의 .sln.k-ul / .k-ol / .k-q와 같은 값)
  const x = f.kind === 'ul' ? base + 18 : f.kind === 'q' ? base + 15 : base + Math.max(parseFloat(cs.fontSize) * 1.3, w(f.num)) + 6;
  ta.style.paddingLeft = `${x}px`;
  ta.style.textIndent = `${Math.max(-w(m[0]), 6 - x - w(m[1]))}px`; // 기호가 왼쪽 밖으로 잘리지 않게
}
const isDeep = f => f?.kind === 'ul' || f?.kind === 'ol';
// 지금 줄과 같은 묶음(윗단계가 같은 줄들)에 파란 안내선. 옅은 안내선은 CSS가 그린다
function syncDepth() {
  if (!ed.host) return;
  const f = ed.ta ? infos[ed.active] : null;
  let s = 0, e = -1;
  if (isDeep(f) && f.ind) {
    const inside = k => infos[k] && ['ul', 'ol', 'q', 'code', 'fence'].includes(infos[k].kind) && (infos[k].ind || 0) >= f.ind;
    s = e = ed.active;
    while (inside(s - 1)) s--;
    while (inside(e + 1)) e++;
  }
  ed.host.querySelectorAll('.sln').forEach((el, i) => {
    const on = i >= s && i <= e && isDeep(infos[i]);
    if (on) { el.classList.add('gon'); el.style.setProperty('--gk', f.ind - 1); }
    else if (el.classList.contains('gon')) { el.classList.remove('gon'); el.style.removeProperty('--gk'); }
  });
  syncBar();
}
// 서식 버튼 상태: 지금 줄의 종류는 눌린 모양, 더 못 옮기는 들여쓰기·내어쓰기는 흐리게
// (disabled로 하면 누를 때 휴대폰 키보드가 내려가므로 aria-disabled만)
export function syncBar() {
  const mine = !ed.host ? null : ed.owner === 'memo' ? '#vmBar' : ed.owner === 'log' ? '#lgBar' : ed.owner === 'doc' ? `.docbar[data-where="${ed.host.dataset.where}"]` : '#slBar';
  const f = ed.ta ? infos[ed.active] : null;
  const now = f && { ul: 'li', ol: 'ol', q: 'q', h: 'h' }[f.kind];
  document.querySelectorAll('.slbar').forEach(bar => {
    const on = !!f && bar.matches(mine);
    for (const v of ['li', 'ol', 'q', 'h']) bar.querySelector(`[data-v="${v}"]`)?.setAttribute('aria-pressed', String(on && now === v));
    for (const [v, dir] of [['out', -1], ['in', 1]]) bar.querySelector(`[data-v="${v}"]`)?.setAttribute('aria-disabled', String(on && !canShift(ed.ta.value, dir)));
  });
}
let emitTimer;
function emit() {
  ed.onEdit?.();
  clearTimeout(emitTimer);
  emitTimer = setTimeout(() => ed.onChange?.(body()), 200);
}
export const body = () => ed.lines.join('\n');
// at: 'end' | 'start' | { disp: 입력칸 위치 } | { raw: 원문 위치 }
export function activate(i, at = 'end') {
  if (!ed.host) return;
  i = Math.max(0, Math.min(ed.lines.length - 1, i));
  if (ed.ta && ed.active !== i) commit(false);
  if (ed.ta && ed.active === i) { setCaret(at); ed.ta.focus(); return; }
  const el = ed.host.querySelector(`.sln[data-i="${i}"]`);
  if (!el) { paint(); return activate(i, at); }
  const { value, tokens } = toDisplay(ed.lines[i]);
  ed.tokens = tokens; ed.active = i;
  const box = document.createElement('div');
  const ta = document.createElement('textarea');
  ta.className = 'slin';
  ta.rows = 1;
  ta.value = value;
  ta.setAttribute('aria-label', `쪽지 ${i + 1}번째 줄`);
  ta.setAttribute('enterkeyhint', 'enter');
  if (ed.ph && ed.lines.length === 1) ta.placeholder = ed.ph;
  box.append(ta);
  el.replaceWith(box);
  ed.ta = ta;
  kindClass();
  bindTa(ta);
  grow(ta);
  ta.focus({ preventScroll: true });
  setCaret(at);
  ta.scrollIntoView({ block: 'nearest' });
  refreshFences();
  if (refreshTables()) grow(ta);
}
function setCaret(at) {
  const ta = ed.ta;
  if (!ta) return;
  let p = ta.value.length;
  if (at === 'start') p = 0;
  else if (at && typeof at === 'object') p = 'disp' in at ? at.disp : rawToDisp(ed.lines[ed.active], at.raw);
  p = Math.max(0, Math.min(ta.value.length, p));
  ta.setSelectionRange(p, p);
}
// 편집 줄을 끝낸다 (줄을 벗어남). repaint=false면 다시 그리지 않는다 (곧 다른 줄을 열 때)
export function commit(repaint = true) {
  const ta = ed.ta;
  if (!ta) return false;
  const i = ed.active;
  const raw = restore(ta.value);
  const changed = raw !== ed.lines[i];
  // 표 줄을 고쳤거나 표가 생기고 없어질 수 있는 줄이면 전체를 다시 그린다 (칸 맞춤·묶음이 바뀌므로)
  if (!repaint && (infos[i]?.tb || (changed && (isRowLine(raw) || isRowLine(ed.lines[i]))))) repaint = true;
  ed.lines[i] = raw;
  ed.last = { line: i, disp: ta.selectionStart };
  ed.ta = null; ed.active = -1; ed.tokens = [];
  if (repaint) paint();
  else { infos = analyze(ed.lines); const box = ta.parentElement; if (box?.isConnected) { const t = document.createElement('div'); t.innerHTML = lineHtml(i); box.replaceWith(t.firstElementChild); } syncDepth(); }
  if (repaint) refreshFences(); else setTimeout(() => { if (!ed.ta) refreshFences(); }, 0);
  if (changed) emit();
  lockLine(i);
  ed.onLeaveLine?.(raw);
  return true;
}
// 편집하지 않는 줄의 ||…||를 암호화한다 (그 사이 줄이 바뀌었거나 다시 편집 중이면 건드리지 않는다)
function repaintLine(i) {
  const el = ed.host?.querySelector(`.sln[data-i="${i}"]`);
  if (!el) return;
  infos = analyze(ed.lines);
  const t = document.createElement('div'); t.innerHTML = lineHtml(i);
  el.replaceWith(t.firstElementChild);
  syncDepth();
}
async function lockLine(i) {
  const raw = ed.lines[i];
  if (!ed.blind || !Blind.canEncrypt() || !Blind.hasPending(raw)) return;
  let r;
  try { r = await Blind.encryptBody(raw); } catch { return; }
  if (ed.lines[i] !== raw || ed.active === i || !r.changed) return;
  ed.lines[i] = r.body;
  repaintLine(i);
  emit();
}
export async function lockAll() {
  for (let i = 0; i < ed.lines.length; i++) if (i !== ed.active) await lockLine(i);
  if (ed.ta) lockPairs();
}
export const isEditing = () => !!ed.ta;
export function cursor() { return ed.ta ? { line: ed.active, disp: caret() } : null; }

function replaceLines(lines, focusLine, at) {
  ed.lines = lines.length ? lines : [''];
  ed.ta = null; ed.active = -1;
  paint();
  emit();
  activate(focusLine, at);
}
// Enter: 줄 나누기 (글머리·번호·인용은 다음 줄에 기호 이어 붙이기, 기호만 있는 줄이면 기호 지우기)
function split(value, pos) {
  const i = ed.active;
  const before = value.slice(0, pos), after = value.slice(pos);
  const f = infos[i] || { kind: 'p' };
  if (f.kind === 'tr') { tableEnter(i, f, value); return; }
  // 표 머리 줄(| a | b |)을 쓰고 줄 끝에서 Enter → 구분 줄과 빈 줄을 붙여 표로 만든다
  if (f.kind === 'p' && pos === value.length && ROW_RE.test(value) && !DEL_RE.test(ed.lines[i + 1] || '')) {
    const n = cellsOf(value).length;
    if (n) {
      const lines = [...ed.lines];
      lines[i] = restore(value);
      lines.splice(i + 1, 0, '| ' + new Array(n).fill('---').join(' | ') + ' |', blankRow(n));
      replaceLines(lines, i + 2, { disp: 2 });
      return;
    }
  }
  let cont = '';
  if (f.kind !== 'code' && f.kind !== 'fence') {
    const m = value.match(PFX_RE);
    if (m && pos >= m[0].length) {
      const isEmpty = !before.slice(m[0].length).trim() && !after.trim();
      const um = value.match(UL_RE), om = value.match(OL_RE);
      const qm = value.match(/^(\s*)>\s?/);
      if (isEmpty && (um || om || qm)) { // 기호만 있는 줄 → 기호 지우기
        ed.lines[i] = '';
        ed.ta.value = ''; ed.tokens = [];
        kindClass(); grow(ed.ta); emit();
        return;
      }
      if (um) cont = um[1] + um[2] + ' ' + (um[3] ? '[ ] ' : '');
      else if (om) cont = om[1] + (+om[2] + 1) + om[3] + ' ';
      else if (qm) cont = qm[1] + '> ';
    }
  }
  const lines = [...ed.lines];
  lines[i] = restore(before);
  lines.splice(i + 1, 0, restore(cont + after));
  replaceLines(lines, i + 1, { disp: cont.length });
}
// ---------- 표 편집 (v2.8.17) ----------
const blankRow = n => '| ' + new Array(Math.max(1, n)).fill('').join(' | ') + ' |';
// 표 줄에서 Enter: 아래에 빈 줄 추가(머리 줄이면 구분 줄 다음). 마지막 줄이 비어 있으면 그 줄을 지우고 표 밖으로
function tableEnter(i, f, value) {
  const lines = [...ed.lines];
  lines[i] = restore(value);
  const cells = cellsOf(value);
  const empty = !f.head && !f.del && cells.every(c => !value.slice(c.s, c.e).trim());
  const last = infos[i + 1]?.tb !== f.tb;
  if (empty && last) { lines[i] = ''; replaceLines(lines, i, 'start'); return; }
  const at = f.head ? i + 2 : i + 1;
  lines.splice(at, 0, blankRow(f.cols || cells.length));
  replaceLines(lines, at, { disp: 2 });
}
function selectCell(c) {
  const ta = ed.ta;
  if (!ta || !c) return;
  if (c.s === c.e) { const p = Math.min(c.a + 1, c.b); ta.setSelectionRange(p, p); }
  else ta.setSelectionRange(c.s, c.e);
}
// Tab / Shift+Tab: 다음·이전 칸으로 (줄 끝이면 다음 줄 첫 칸, 마지막 줄이면 새 줄)
function tabCell(dir) {
  const ta = ed.ta;
  if (!ta) return;
  const i = ed.active, f = infos[i];
  const v = ta.value, c = ta.selectionStart;
  const cells = cellsOf(v);
  let k = cells.findIndex(x => c >= x.a && c <= x.b);
  if (k < 0) k = dir > 0 ? -1 : cells.length;
  const nk = k + dir;
  if (nk >= 0 && nk < cells.length) { selectCell(cells[nk]); return; }
  let j = i + dir;
  if (infos[j]?.del && infos[j].tb === f.tb) j += dir;
  if (infos[j]?.tb === f.tb && infos[j].kind === 'tr') {
    activate(j, 'start');
    const cs = cellsOf(ed.ta.value);
    selectCell(dir > 0 ? cs[0] : cs[cs.length - 1]);
    return;
  }
  if (dir > 0) {
    const lines = [...ed.lines];
    lines[i] = restore(v);
    const at = f.head ? i + 2 : i + 1;
    lines.splice(at, 0, blankRow(f.cols || cells.length));
    replaceLines(lines, at, { disp: 2 });
  }
}
// 체크 칸 누르기: 글머리 체크(- [ ])와 표 칸의 [ ] / [x]를 편집 줄로 바꾸지 않고 바로 켜고 끈다
function toggleCheck(i, ci) {
  if (i === ed.active) return;
  const raw = ed.lines[i];
  let nr = raw;
  if (ci === undefined) {
    const m = raw.match(UL_RE);
    if (!m || !m[3]) return;
    const k = m[1].length + m[2].length + 1;
    nr = raw.slice(0, k) + (/[xX]/.test(m[3]) ? '[ ] ' : '[x] ') + raw.slice(k + m[3].length);
  } else {
    const c = cellsOf(raw)[+ci];
    if (!c) return;
    const t = raw.slice(c.s, c.e);
    nr = raw.slice(0, c.s) + (/[xX]/.test(t) ? '[ ]' : '[x]') + raw.slice(c.e);
  }
  ed.lines[i] = nr;
  repaintLine(i);
  emit();
}
// 표 붙여 넣기: 탭으로 나뉜 여러 줄(엑셀·위키 표 복사)이면 마크다운 표로 바꾼다. 첫 줄이 머리
export function tsvToMd(text) {
  const rows = text.replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim());
  if (rows.length < 2 || !rows.every(l => l.includes('\t'))) return null;
  const cells = rows.map(l => l.split('\t').map(c => c.trim().replace(/\|/g, '\\|')));
  const n = Math.max(...cells.map(r => r.length));
  const row = cs => '| ' + Array.from({ length: n }, (_, k) => cs[k] || '').join(' | ') + ' |';
  return [row(cells[0]), row(new Array(n).fill('---')), ...cells.slice(1).map(row)].join('\n');
}

function mergeUp() {
  const i = ed.active;
  if (i <= 0) return;
  const lines = [...ed.lines];
  const cur = restore(ed.ta.value);
  const prev = lines[i - 1];
  lines[i - 1] = prev + cur;
  lines.splice(i, 1);
  replaceLines(lines, i - 1, { disp: toDisplay(prev).value.length });
}
function mergeDown() {
  const i = ed.active;
  if (i >= ed.lines.length - 1) return;
  const lines = [...ed.lines];
  const cur = restore(ed.ta.value);
  const pos = ed.ta.value.length;
  lines[i] = cur + lines[i + 1];
  lines.splice(i + 1, 1);
  replaceLines(lines, i, { disp: pos });
}
function insertText(text) {
  const ta = ed.ta, v = ta.value;
  const a = ta.selectionStart, b = ta.selectionEnd;
  const parts = text.replace(/\r\n?/g, '\n').split('\n');
  if (parts.length === 1) { ta.setRangeText(text, a, b, 'end'); onInput(); return; }
  const i = ed.active;
  const lines = [...ed.lines];
  const first = restore(v.slice(0, a) + parts[0]);
  const lastDisp = parts[parts.length - 1];
  const last = restore(lastDisp + v.slice(b));
  lines.splice(i, 1, first, ...parts.slice(1, -1), last);
  replaceLines(lines, i + parts.length - 1, { disp: toDisplay(restore(lastDisp)).value.length });
}
function lineStartPrefix(v) { const m = v.match(PFX_RE); return m ? m[0].length : 0; }

function onInput() {
  const ta = ed.ta;
  if (!ta) return;
  if (ta.value.includes('\n')) { // 휴대폰 키보드가 줄바꿈을 직접 넣은 경우
    const v = ta.value, k = v.indexOf('\n');
    if (v.indexOf('\n', k + 1) < 0) { split(v.slice(0, k) + v.slice(k + 1), k); return; }
    ta.value = v.replace(/\n/g, ' ');
  }
  ed.lines[ed.active] = restore(ta.value);
  kindClass(); grow(ta); emit();
  lockPairs();
}
// 커서가 밖에 있는 ||…|| 짝은 바로 암호화해 자리 표시로 바꾼다 (입력 중인 짝은 그대로 둔다)
async function lockPairs() {
  const ta = ed.ta;
  if (!ta || locking || !ed.blind || !Blind.canEncrypt()) return;
  const v = ta.value, c = ta.selectionStart;
  const jobs = Blind.scan(v).filter(p => p.type === 'pend' && !(c > p.start && c < p.end));
  if (!jobs.length) return;
  locking = true;
  let toks;
  try { toks = await Promise.all(jobs.map(j => Blind.encrypt(j.inner))); } catch { toks = null; }
  locking = false;
  if (!toks || ed.ta !== ta || ta.value !== v) { if (toks && ed.ta === ta) lockPairs(); return; }
  let nv = v, nc = ta.selectionStart;
  for (let k = jobs.length - 1; k >= 0; k--) {
    const j = jobs[k];
    ed.tokens.push(toks[k]);
    const ph = `||🔒${ed.tokens.length}||`;
    nv = nv.slice(0, j.start) + ph + nv.slice(j.end);
    if (nc >= j.end) nc += ph.length - (j.end - j.start);
  }
  ta.value = nv; ta.setSelectionRange(nc, nc);
  ed.lines[ed.active] = restore(nv);
  grow(ta); emit();
}

function bindTa(ta) {
  ta.addEventListener('input', onInput);
  ta.addEventListener('keyup', e => { if (!e.isComposing) lockPairs(); });
  ta.addEventListener('click', () => lockPairs());
  ta.addEventListener('beforeinput', e => {
    if (ed.ta !== ta) return;
    const a = ta.selectionStart, b = ta.selectionEnd;
    if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
      e.preventDefault();
      split(ta.value.slice(0, a) + ta.value.slice(b), a);
    } else if (e.inputType === 'deleteContentBackward' && a === b) {
      const pl = lineStartPrefix(ta.value);
      if (a === 0 && ed.active > 0) { e.preventDefault(); mergeUp(); }
      else if (pl && a === pl && !/^\s+$/.test(ta.value.slice(0, pl))) { e.preventDefault(); ta.value = ta.value.slice(pl); ta.setSelectionRange(0, 0); onInput(); }
    } else if (e.inputType === 'deleteContentForward' && a === b && a === ta.value.length && ed.active < ed.lines.length - 1) {
      e.preventDefault(); mergeDown();
    }
  });
  ta.addEventListener('keydown', e => {
    // 표 줄의 Tab은 칸 이동
    if ((e.key === 'Tab' || e.code === 'Tab') && !e.altKey && !e.ctrlKey && !e.metaKey && infos[ed.active]?.kind === 'tr') {
      e.preventDefault();
      const dir = e.shiftKey ? -1 : 1;
      if (e.isComposing || e.keyCode === 229) setTimeout(() => tabCell(dir), 0); else tabCell(dir);
      return;
    }
    // Tab은 한글 조합 중에도 처리한다 (조합 중이면 key가 'Process'일 수 있어 code로 본다)
    if ((e.key === 'Tab' || e.code === 'Tab') && !e.altKey && !e.ctrlKey && !e.metaKey && canIndent(ta.value)) {
      e.preventDefault();
      const dir = e.shiftKey ? -1 : 1;
      if (e.isComposing || e.keyCode === 229) setTimeout(() => indent(dir), 0); else indent(dir);
      return;
    }
    if (e.isComposing || e.keyCode === 229) return;
    const a = ta.selectionStart, b = ta.selectionEnd, n = ta.value.length;
    const plain = !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); split(ta.value.slice(0, a) + ta.value.slice(b), a); return; }
    if (e.key === 'Backspace' && plain && a === b && a === 0 && ed.active > 0) { e.preventDefault(); mergeUp(); return; }
    if (e.key === 'Delete' && plain && a === b && a === n && ed.active < ed.lines.length - 1) { e.preventDefault(); mergeDown(); return; }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowLeft') && plain && a === b && a === 0 && ed.active > 0) { e.preventDefault(); activate(ed.active - 1, 'end'); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && plain && a === b && a === n && ed.active < ed.lines.length - 1) { e.preventDefault(); activate(ed.active + 1, 'start'); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); commit(); ta.blur(); }
  });
  ta.addEventListener('paste', e => {
    const text = e.clipboardData?.getData('text') || '';
    if (!/[\r\n]/.test(text)) return;
    e.preventDefault();
    const tbl = tsvToMd(text);
    if (!tbl) { insertText(text); return; }
    const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    insertText((v.slice(0, a).trim() ? '\n' : '') + tbl + (v.slice(b).trim() ? '\n' : ''));
  });
  ta.addEventListener('blur', () => {
    setTimeout(() => {
      if (ed.ta !== ta || document.activeElement === ta) return;
      if (document.activeElement?.closest?.('.slbar')) return; // 서식 버튼을 누르는 중
      commit();
    }, 0);
  });
}

// ---------- 들여쓰기 (글머리·번호 줄) ----------
const MAX_IND = 6;
// V8.9: 인용 줄도 들여 쓸 수 있고, ``` 줄에서 들여 쓰면 코드 블록 전체(여는 줄~닫는 줄)가 함께 움직인다
const canIndent = v => UL_RE.test(v) || OL_RE.test(v) || Q_RE.test(v) || FENCE_RE.test(v);
const shiftLine = (v, dir) => (dir > 0 ? '  ' + v : v.slice(Math.min(2, v.match(/^ */)[0].length)));
// 글머리·번호는 윗줄(인용·코드·빈 줄은 건너뜀)보다 한 단계까지만 깊어진다 (v2.8.19). 이미 더 깊은 줄은 그대로 두고 내어쓰기만 된다
function maxInd(v) {
  if (!UL_RE.test(v) && !OL_RE.test(v)) return MAX_IND;
  for (let k = ed.active - 1; k >= 0; k--) {
    const f = infos[k];
    if (isDeep(f)) return Math.min(MAX_IND, f.ind + 1);
    if (!['q', 'code', 'fence', 'empty'].includes(f?.kind)) break;
  }
  return 0;
}
function canShift(v, dir) {
  if (!canIndent(v)) return false;
  const lead = v.match(/^ */)[0].length;
  return dir > 0 ? lead < maxInd(v) * 2 : lead > 0;
}
export function indent(dir) {
  if (!ed.host) return false;
  if (!ed.ta) activate(ed.lines.length - 1, 'end');
  const ta = ed.ta;
  if (!ta) return false;
  const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
  if (!canShift(v, dir)) return false;
  const lead = v.match(/^ */)[0].length;
  if (FENCE_RE.test(v)) { // 코드 블록 통째로
    const i = ed.active;
    const f = infos[i] || {};
    const lines = [...ed.lines];
    lines[i] = restore(v);
    let s0 = i, e0 = i;
    for (let k = 0; k < lines.length; k++) if (k !== i && infos[k]?.blk && infos[k].blk === f.blk) { s0 = Math.min(s0, k); e0 = Math.max(e0, k); }
    for (let k = s0; k <= e0; k++) lines[k] = shiftLine(lines[k], dir);
    const nd = dir > 0 ? 2 : -Math.min(2, lead);
    replaceLines(lines, i, { disp: Math.max(0, a + nd) });
    return true;
  }
  if (dir > 0) { ta.value = '  ' + v; ta.setSelectionRange(a + 2, b + 2); }
  else { const k = Math.min(2, lead); ta.value = v.slice(k); ta.setSelectionRange(Math.max(0, a - k), Math.max(0, b - k)); }
  ta.focus();
  onInput();
  return true;
}

// ---------- 서식 버튼 ----------
const WRAP = { b: '**', hl: '==', s: '~~', code: '`', blind: '||' };
const LINE = { li: '- ', ol: '1. ', q: '> ', h: '## ' };
function prefixKind(m) { if (!m) return null; if (m[2]) return 'li'; if (m[3]) return 'ol'; return m[0].trim().startsWith('>') ? 'q' : 'h'; }
export function format(kind) {
  if (!ed.host) return;
  if (kind === 'in' || kind === 'out') { indent(kind === 'in' ? 1 : -1); return; }
  if (!ed.ta) activate(ed.lines.length - 1, 'end');
  const ta = ed.ta;
  if (!ta) return;
  const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
  if (WRAP[kind]) {
    const w = WRAP[kind];
    if (a >= w.length && v.slice(a - w.length, a) === w && v.slice(b, b + w.length) === w) { // 이미 감싸져 있으면 풀기
      ta.value = v.slice(0, a - w.length) + v.slice(a, b) + v.slice(b + w.length);
      ta.setSelectionRange(a - w.length, b - w.length);
    } else {
      ta.value = v.slice(0, a) + w + v.slice(a, b) + w + v.slice(b);
      if (a === b) ta.setSelectionRange(a + w.length, a + w.length);
      else if (kind === 'blind') ta.setSelectionRange(b + 2 * w.length, b + 2 * w.length); // 고른 글자를 가리면 바로 암호화되도록 커서를 밖으로
      else ta.setSelectionRange(a + w.length, b + w.length);
    }
  } else if (LINE[kind]) {
    const m = v.match(PFX_RE);
    const cur = prefixKind(m);
    const rest = m ? v.slice(m[0].length) : v;
    const indent = m && (cur === 'li' || cur === 'ol') ? m[1] : '';
    let pfx = LINE[kind];
    if (kind === 'ol') { // 바로 윗줄이 번호 목록이면 다음 번호
      const pm = (ed.lines[ed.active - 1] || '').match(OL_RE);
      if (pm) pfx = `${+pm[2] + 1}${pm[3]} `;
    }
    const nv = cur === kind ? rest : (kind === 'li' || kind === 'ol' ? indent : '') + pfx + rest;
    const d = nv.length - v.length;
    ta.value = nv;
    ta.setSelectionRange(Math.max(0, a + d), Math.max(0, b + d));
  } else if (kind === 'table') { // 표 넣기. 표 안에서는 열 추가
    const i = ed.active, f = infos[i];
    const lines = [...ed.lines];
    lines[i] = restore(v);
    if (f?.kind === 'tr') {
      for (let k = 0; k < lines.length; k++) {
        if (infos[k]?.tb !== f.tb) continue;
        const add = infos[k].del ? ' --- |' : infos[k].head ? ' 새 열 |' : '  |';
        lines[k] = /\|\s*$/.test(lines[k]) ? lines[k].replace(/\s*$/, '') + add : lines[k] + ' |' + add;
      }
      replaceLines(lines, i, 'end');
      return;
    }
    const tpl = ['| 항목 | 내용 | 비고 |', '| --- | --- | --- |', blankRow(3)];
    const has = !!lines[i].trim();
    const at = has ? i + 1 : i;
    lines.splice(at, has ? 0 : 1, ...tpl);
    replaceLines(lines, at, 'start');
    ed.ta?.setSelectionRange(2, 4);
    return;
  } else if (kind === 'codeblock') {
    const i = ed.active;
    const lines = [...ed.lines];
    const cur = restore(v);
    if (!cur.trim()) { lines.splice(i, 1, '```', '', '```'); replaceLines(lines, i + 1, 'start'); }
    else { lines.splice(i, 1, '```', cur, '```'); replaceLines(lines, i + 1, 'end'); }
    return;
  }
  ta.focus();
  onInput();
}

// ---------- 붙이기·떼기 ----------
function greedy(content, prefix) {
  let p = 0;
  for (const ch of prefix) {
    const k = content.indexOf(ch, p);
    if (k < 0) break;
    p = k + ch.length;
  }
  return p;
}
function offsetAt(lineEl, x, y) {
  const i = +lineEl.dataset.i, f = infos[i];
  const slt = lineEl.querySelector('.slt');
  if (!slt || !f || f.kind === 'hr') return 'end';
  let r = null;
  if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
  else if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { r = document.createRange(); r.setStart(p.offsetNode, p.offset); } }
  const sr = slt.getBoundingClientRect();
  if (!r || !slt.contains(r.startContainer)) return x < sr.left ? { raw: f.pl } : 'end';
  const pre = document.createRange();
  pre.setStart(slt, 0);
  pre.setEnd(r.startContainer, r.startOffset);
  const raw = ed.lines[i];
  return { raw: f.pl + greedy(raw.slice(f.pl), pre.toString()) };
}
function onHostClick(e) {
  const cb = e.target.closest('.slbox, .tcb');
  if (cb && ed.host.contains(cb)) {
    const ln = cb.closest('.sln[data-i]');
    if (ln && !ln.classList.contains('editing')) { toggleCheck(+ln.dataset.i, cb.dataset.ci); return; }
  }
  if (e.target.closest('[data-act], a, textarea, .sln.editing')) return;
  const sel = getSelection();
  if (sel && !sel.isCollapsed && ed.host.contains(sel.anchorNode)) return; // 글자를 드래그해 고르는 중이면 편집으로 바꾸지 않는다 (복사용)
  const ln = e.target.closest('.sln[data-i]');
  if (ln) { activate(+ln.dataset.i, offsetAt(ln, e.clientX, e.clientY)); return; }
  // 줄 아래 빈 곳: 마지막 줄 끝 (마지막 줄에 글이 있으면 새 줄)
  const last = ed.lines.length - 1;
  if (ed.lines[last].trim() && !ed.ta) { ed.lines.push(''); paint(); emit(); activate(last + 1, 'start'); }
  else activate(last, 'end');
}

export function mount(host, slip, { onChange, onEdit = null, onLeaveLine, onRelease = null, owner = 'slip', blind = true, ph = '' } = {}) {
  ed.owner = owner; ed.blind = blind; ed.onRelease = onRelease;
  if (ed.host && ed.host !== host) ed.host.removeEventListener('click', onHostClick);
  if (ed.host !== host) host.addEventListener('click', onHostClick);
  ed.host = host;
  ed.slipId = slip.id;
  ed.lines = String(slip.body || '').split('\n');
  ed.active = -1; ed.ta = null; ed.tokens = [];
  ed.onChange = onChange; ed.onEdit = onEdit; ed.onLeaveLine = onLeaveLine; ed.ph = ph;
  paint();
}
// 다른 쪽지로 옮기거나 화면을 벗어나기 전: 편집 줄을 끝내고, 미뤄 둔 변경을 바로 알린다
export function flush() {
  if (!ed.host) return null;
  commit(false);
  clearTimeout(emitTimer);
  return body();
}
export function unmount() {
  const b = flush();
  if (ed.host) ed.host.removeEventListener('click', onHostClick);
  ed.host = null; ed.slipId = null; ed.lines = ['']; ed.active = -1; ed.ta = null; ed.owner = 'slip'; ed.blind = true; ed.onRelease = null; ed.onEdit = null; ed.ph = '';
  syncBar();
  return b;
}
// 편집기를 다른 곳이 가져갈 때: 지금 주인에게 저장하고 내려놓게 한다 (주인이 onRelease를 주지 않았으면 그냥 내려놓기)
export function release(opts) {
  if (!ed.host) return;
  if (ed.onRelease) ed.onRelease(opts); else unmount();
}
// 화면의 (x, y)를 누른 것처럼: 막 붙인 편집기에서 그 줄·위치로 커서를 놓거나 체크 칸을 켜고 끈다
export function clickAt(x, y) {
  if (!ed.host) return;
  const target = document.elementFromPoint(x, y);
  if (target && ed.host.contains(target)) onHostClick({ target, clientX: x, clientY: y });
  else activate(ed.lines.length - 1, 'end');
}
// 다른 기기에서 바뀐 본문 반영 (편집 중이 아닐 때만)
export function setBody(text) {
  if (!ed.host || ed.ta) return false;
  ed.lines = String(text || '').split('\n');
  paint();
  return true;
}
export const lineCount = () => ed.lines.length;
