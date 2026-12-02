// 쪽지 편집기 (V8): 줄 단위 실시간 미리보기
// - 본문은 마크다운 텍스트 한 덩어리. 화면에서는 줄마다 나눠 그리고, 커서가 있는 줄만 입력칸(textarea)으로 바꿔 문법을 그대로 보여 준다
// - 한글 조합은 브라우저 기본 입력칸이 처리한다 (외부 편집기 라이브러리 없음)
// - 편집 중인 줄의 암호문(||!…||)은 짧은 자리 표시(||🔒n||)로 바꿔 보여 주고, 줄을 벗어날 때 되돌린다
import { esc } from './util.js';
import * as Blind from './blind.js';

// owner: 'slip'(쪽지) | 'memo'(보안메모, V8.5). blind: 블라인드(||…||) 사용 여부 — 보안메모는 이미 암호화되므로 끈다
export const ed = { host: null, slipId: null, owner: 'slip', blind: true, lines: [''], active: -1, ta: null, tokens: [], revealed: new Set(), last: null, onChange: null, onLeaveLine: null };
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
function analyze(lines) {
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
// 읽기 전용으로 그리기 (보안메모 내용 보기 등). 편집기와 같은 모양
export function renderHtml(text, { blind = false } = {}) {
  const lines = String(text || '').split('\n');
  const inf = analyze(lines);
  return lines.map((_, i) => lineHtml(i, lines, inf, blind)).join('');
}
function paint() {
  if (!ed.host) return;
  infos = analyze(ed.lines);
  ed.host.innerHTML = ed.lines.map((_, i) => lineHtml(i)).join('');
  shownBlk = activeBlk();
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
}
let emitTimer;
function emit() {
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
  ed.lines[i] = raw;
  ed.last = { line: i, disp: ta.selectionStart };
  ed.ta = null; ed.active = -1; ed.tokens = [];
  if (repaint) paint();
  else { infos = analyze(ed.lines); const box = ta.parentElement; if (box?.isConnected) { const t = document.createElement('div'); t.innerHTML = lineHtml(i); box.replaceWith(t.firstElementChild); } }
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
    insertText(text);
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
export function indent(dir) {
  if (!ed.host) return false;
  if (!ed.ta) activate(ed.lines.length - 1, 'end');
  const ta = ed.ta;
  if (!ta) return false;
  const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
  if (!canIndent(v)) return false;
  const lead = v.match(/^ */)[0].length;
  if (dir > 0 && lead >= MAX_IND * 2) return false;
  if (dir < 0 && !lead) return false;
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

export function mount(host, slip, { onChange, onLeaveLine, owner = 'slip', blind = true } = {}) {
  ed.owner = owner; ed.blind = blind;
  if (ed.host && ed.host !== host) ed.host.removeEventListener('click', onHostClick);
  if (ed.host !== host) host.addEventListener('click', onHostClick);
  ed.host = host;
  ed.slipId = slip.id;
  ed.lines = String(slip.body || '').split('\n');
  ed.active = -1; ed.ta = null; ed.tokens = [];
  ed.onChange = onChange; ed.onLeaveLine = onLeaveLine;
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
  ed.host = null; ed.slipId = null; ed.lines = ['']; ed.active = -1; ed.ta = null; ed.owner = 'slip'; ed.blind = true;
  return b;
}
// 다른 기기에서 바뀐 본문 반영 (편집 중이 아닐 때만)
export function setBody(text) {
  if (!ed.host || ed.ta) return false;
  ed.lines = String(text || '').split('\n');
  paint();
  return true;
}
export const lineCount = () => ed.lines.length;
