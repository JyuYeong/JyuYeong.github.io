// 공용 도구: DOM, 이스케이프, 아이콘, 토스트, 다이얼로그, 팝오버 메뉴, 복사·내려받기
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const wide = () => matchMedia('(min-width:700px)').matches;

// ---------- 아이콘 ----------
const P = {
  finger: '<path d="M6.5 5.5A8 8 0 0120 12v1M4 9.5A8 8 0 004 12v2M8 20a10 10 0 001-5v-3a3 3 0 016 0v1.5M12 12v3a13 13 0 01-1.6 6.2M16 16.5a17 17 0 01-.8 3.8M7.5 12a4.5 4.5 0 019 0v1"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  chev: '<path d="M7 10l5 5 5-5"/>',
  chevR: '<path d="M10 7l5 5-5 5"/>',
  chevL: '<path d="M14 7l-5 5 5 5"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v5M13.5 11v5"/>',
  copy: '<rect x="8.5" y="8.5" width="10" height="10" rx="2"/><path d="M5.5 14.5V7a2 2 0 012-2h7"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  gear: '<path d="M5 8h9M18 8h1M5 16h1M10 16h9"/><circle cx="16" cy="8" r="2"/><circle cx="8" cy="16" r="2"/>',
  label: '<path d="M3.5 6.5a2 2 0 012-2h9.2l5.8 7.5-5.8 7.5H5.5a2 2 0 01-2-2z"/>',
  bell: '<path d="M4 10v4h3l6 4V6l-6 4z"/><path d="M16.5 9.5a3.5 3.5 0 010 5M19 7a7 7 0 010 10"/>',
  link: '<path d="M10 14a4 4 0 005.66 0l3-3a4 4 0 00-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 00-5.66 0l-3 3a4 4 0 005.66 5.66l1-1"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  flow: '<circle cx="6" cy="5.5" r="2.3"/><circle cx="18" cy="18.5" r="2.3"/><path d="M8.3 5.5H15a3.25 3.25 0 010 6.5H9a3.25 3.25 0 000 6.5h6.7"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M4 7.5l8 6 8-6"/>',
  pass: '<path d="M3.5 14.5a8.5 8.5 0 0115.6-3"/><path d="M20.2 5.8v6h-6"/><circle cx="12" cy="17.5" r="2.2" fill="currentColor" stroke="none"/>',
  wait: '<path d="M7 4h10M7 20h10M8 4v3.2c0 1.6 4 3.2 4 4.8s-4 3.2-4 4.8V20M16 4v3.2c0 1.6-4 3.2-4 4.8s4 3.2 4 4.8V20"/>',
  play: '<path d="M8.5 6v12l9-6z"/>',
  tag: '<path d="M3.5 12.5V4.5a1 1 0 011-1h8l8 8.5-8.5 8.5z"/><circle cx="8" cy="8" r="1.6"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  up: '<path d="M7 14l5-5 5 5"/>',
  down: '<path d="M7 10l5 5 5-5"/>',
  dash: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="4" rx="1.5"/><rect x="13" y="10" width="7" height="10" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M4 4l16 16"/><path d="M9.9 5.8A9.7 9.7 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 01-3 3.8M6.3 7.5A15.6 15.6 0 002.5 12S6 18.5 12 18.5a9.5 9.5 0 004.2-.9"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>',
  folder: '<path d="M4 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H6a2 2 0 01-2-2z"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 018 0v2.5"/>',
  dots: '<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>',
  today: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M8 12.3l2.7 2.7L16 9.5"/>',
  grip: '<circle cx="9" cy="6.5" r="1.3"/><circle cx="15" cy="6.5" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="17.5" r="1.3"/><circle cx="15" cy="17.5" r="1.3"/>',
  rep: '<path d="M17 3.5l3 3-3 3M4 11.5v-1a4 4 0 014-4h12M7 20.5l-3-3 3-3M20 12.5v1a4 4 0 01-4 4H4"/>',
  top: '<path d="M6 5h12M12 20V9.5M7.5 13.5L12 9l4.5 4.5"/>',
  note: '<path d="M6 4h9l3 3v13H6z"/><path d="M9 10h6M9 14h6M9 18h3"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.7h17M3.5 14.6h17M10 4.5v15"/>',
  expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>',
  shrink: '<path d="M20 4l-6 6M14 5v5h5M4 20l6-6M10 19v-5H5"/>',
  slip: '<path d="M5 4.5h14v11l-4.5 4.5H5z"/><path d="M19 15.5h-4.5V20"/><path d="M8.5 9h7M8.5 12.5h4"/>',
  search: '<circle cx="11" cy="11" r="6.2"/><path d="M20 20l-4.6-4.6"/>',
  back: '<path d="M9.5 14.5L4.5 9.5l5-5"/><path d="M4.5 9.5H14a5.5 5.5 0 010 11h-3"/>',
  // 오늘 할 일 메뉴 (v2.8.28)
  cal: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10.3h16M8.5 3.5v4M15.5 3.5v4"/>',
  next: '<path d="M4 12h11M10.8 7.5l4.5 4.5-4.5 4.5M19.5 5.5v13"/>',
  skip: '<path d="M5 7l6.5 5L5 17zM13 7l6.5 5-6.5 5z"/>',
  range: '<path d="M4 6v12M20 6v12M7.3 12h9.4M9.8 9.3L7.1 12l2.7 2.7M14.2 9.3l2.7 2.7-2.7 2.7"/>',
  box: '<rect x="3.5" y="4.5" width="17" height="4.7" rx="1.3"/><path d="M5.5 9.2V18a2 2 0 002 2h9a2 2 0 002-2V9.2M10 13h4"/>',
  hist: '<path d="M4.6 9.2A8 8 0 114 12.4M4.2 4.6v4.8H9M12 8v4.3l3 1.8"/>',
  home: '<path d="M4 11.2L12 4.5l8 6.7M6 9.8V19.5h12V9.8M10 19.5v-5.3h4v5.3"/>',
  work: '<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5V6a1.7 1.7 0 011.7-1.7h2.6A1.7 1.7 0 0115 6v1.5M3.5 13h17"/>',
  unlink: '<path d="M13.6 16.8l-1.9 1.9a4 4 0 01-5.7-5.6l1.9-1.9M10.4 7.2l1.9-1.9a4 4 0 015.7 5.6l-1.9 1.9M4 7.6l2.2.6M7.6 4l.6 2.2M20 16.4l-2.2-.6M16.4 20l-.6-2.2"/>',
  // 서식 버튼 (v2.8.19)
  fB: '<path d="M7.5 5h5.3a3.4 3.4 0 010 6.8H7.5zM7.5 11.8h6.2a3.6 3.6 0 010 7.2H7.5z" stroke-width="2.5"/>',
  fHl: '<path d="M9 13.2L16.2 5a1.6 1.6 0 012.3-.1l1 .9a1.6 1.6 0 01.1 2.3L12.4 16H9z"/><path d="M4 20.2h16" stroke="var(--sl-pen)" stroke-width="3.4"/>',
  fS: '<path d="M16.2 7.6C15.5 6 13.9 5 12 5 9.6 5 7.7 6.3 7.7 8.3c0 1 .5 1.8 1.3 2.4M7.6 16c.7 1.9 2.4 3 4.5 3 2.5 0 4.4-1.3 4.4-3.4 0-.6-.1-1.1-.4-1.6"/><path d="M4 12.3h16"/>',
  fUl: '<path d="M10 6.5h10M10 12h10M10 17.5h10"/><g fill="currentColor" stroke="none"><circle cx="5" cy="6.5" r="1.7"/><circle cx="5" cy="12" r="1.7"/><circle cx="5" cy="17.5" r="1.7"/></g>',
  fOl: '<path d="M11 6.5h9M11 12h9M11 17.5h9"/><path d="M4 5.3L5.7 4.2v5.3M3.9 15.3a1.5 1.5 0 012.9.5c0 1.2-2.9 2-2.9 3.9h3.1" stroke-width="1.7"/>',
  fOut: '<path d="M4 5.5h16M12 10h8M12 14h8M4 18.5h16M7.5 9.3L4.5 12l3 2.7"/>',
  fIn: '<path d="M4 5.5h16M12 10h8M12 14h8M4 18.5h16M4.5 9.3l3 2.7-3 2.7"/>',
  fQ: '<path d="M10 7C7 7.8 5 10 5 13.5V17h5.2v-5H7.4M19 7c-3 .8-5 3-5 6.5V17h5.2v-5h-2.8"/>',
  fH: '<path d="M4 5v14" stroke-width="3"/><path d="M9 6.5h11M14.5 6.5V18"/>',
  fCode: '<path d="M8 7.5L3.5 12 8 16.5M16 7.5l4.5 4.5-4.5 4.5M13.5 5.5l-3 13"/>',
  fBlock: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M10 9.3L7.3 12l2.7 2.7M14 9.3l2.7 2.7-2.7 2.7"/>',
};
export const ic = (name, style = '', cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true"${style ? ` style="${style}"` : ''}>${P[name]}</svg>`;

export function stIcon(s) {
  const c = v => `var(--st-${v})`;
  const base = (stroke, fill = 'var(--surface)') => `<circle cx="12" cy="12" r="9" style="fill:${fill};stroke:${stroke}" stroke-width="2"/>`;
  const body = {
    todo: base(c('todo')),
    in_progress: base(c('prog')) + `<path d="M12 3a9 9 0 010 18z" style="fill:${c('prog')}"/>`,
    done: base(c('done'), c('done')) + `<path d="M7.8 12.4l3 3 5.4-5.8" fill="none" style="stroke:${c('on')}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
    canceled: base(c('cancel'), c('cancel')) + `<path d="M9 9l6 6M15 9l-6 6" style="stroke:${c('on')}" stroke-width="2.2" stroke-linecap="round"/>`,
    review: `<circle cx="12" cy="12" r="9" style="fill:var(--surface);stroke:${c('review')}" stroke-width="2" stroke-dasharray="3.3 2.35"/><path d="M7.8 12.4l3 3 5.4-5.8" fill="none" style="stroke:${c('review')}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
    paused: `<circle cx="12" cy="12" r="9" style="fill:var(--surface);stroke:${c('review')}" stroke-width="2" stroke-dasharray="3.3 2.35"/><path d="M9.6 8.4v7.2M14.4 8.4v7.2" style="stroke:${c('review')}" stroke-width="2.4" stroke-linecap="round"/>`,
    delayed: base(c('late')) + `<path d="M12 7.5v5" style="stroke:${c('late')}" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="16.3" r="1.4" style="fill:${c('late')}"/>`,
  }[s];
  return `<svg class="st" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

// ---------- 토스트 ----------
let toastTimer;
export function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button data-act="${action.act}" data-id="${esc(action.id)}">${esc(action.label)}</button>` : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? 6000 : 2200);
}

// ---------- 다이얼로그 ----------
export const dlg = document.getElementById('dlg');
// dock: 화면 오른쪽에 붙는 비모달 창 (V8.2: 쪽지를 보면서 작업 이력 쓰기). 다른 창(연결·PIN 등)이 열리면
// 잠시 접어 두었다가(입력값 포함) 그 창이 닫히면 다시 편다
let ignoreClose = 0, stash = null;
const isDocked = () => dlg.open && dlg.classList.contains('dock');
function dockOn() {
  const b = document.body;
  const side = b.classList.contains('dm-side') && !b.classList.contains('no-sel');
  const w = side ? Math.round(document.querySelector('#panel')?.getBoundingClientRect().width || 0) : 0;
  b.style.setProperty('--dockw', (w >= 360 ? w : 460) + 'px');
  b.classList.add('log-dock');
  b.classList.toggle('dock-pad', !(side && w >= 360)); // 오른쪽 상세가 없으면 본문을 밀어 가리지 않게
}
function dockOff() { document.body.classList.remove('log-dock', 'dock-pad'); }
function closeQuiet() { ignoreClose++; dlg.close(); }
function snapshot() {
  return { kind: dlg.dataset.kind, html: dlg.innerHTML, vals: [...dlg.querySelectorAll('input,textarea,select')].map(x => (x.type === 'checkbox' || x.type === 'radio' ? x.checked : x.value)) };
}
function unstash(s) {
  dlg.dataset.kind = s.kind;
  dlg.innerHTML = s.html;
  [...dlg.querySelectorAll('input,textarea,select')].forEach((x, i) => { const v = s.vals[i]; if (v === undefined) return; if (x.type === 'checkbox' || x.type === 'radio') x.checked = v; else x.value = v; });
  dlg.classList.add('dock'); dockOn(); dlg.show();
  dlg.dispatchEvent(new Event('unstash'));
}
export function openDlg(kind, title, bodyHtml, { dock = false } = {}) {
  if (isDocked() && !dock) { stash = snapshot(); dlg.classList.remove('dock'); dockOff(); closeQuiet(); }
  else if (dlg.open && !isDocked() && dock) { stash = null; closeQuiet(); }
  dlg.dataset.kind = kind;
  dlg.innerHTML = `<div class="dlg-h"><h2>${esc(title)}</h2><button class="icbtn" data-act="close-dlg" aria-label="닫기">${ic('x')}</button></div><div class="dlg-b">${bodyHtml}</div>`;
  dlg.classList.toggle('dock', dock);
  if (dock) dockOn();
  if (!dlg.open) dock ? dlg.show() : dlg.showModal();
}
export const dlgIs = kind => dlg.open && dlg.dataset.kind === kind;
export function setDlgBody(html, focusSel) {
  const b = dlg.querySelector('.dlg-b');
  if (!b) return;
  const st = b.scrollTop;
  b.innerHTML = html;
  b.scrollTop = st;
  if (focusSel) dlg.querySelector(focusSel)?.focus();
}
dlg.addEventListener('click', e => { if (e.target === dlg && !dlg.classList.contains('dock')) dlg.close(); });
dlg.addEventListener('close', () => {
  if (ignoreClose) { ignoreClose--; return; }
  dlg.dataset.kind = '';
  if (dlg.classList.contains('dock')) { dlg.classList.remove('dock'); dockOff(); }
  if (stash) { const s = stash; stash = null; setTimeout(() => { if (!dlg.open) unstash(s); }, 0); }
});
// 붙은 창이 열린 채 창 크기가 줄면(Windows 창 나누기 등) 입력값은 그대로 두고 가운데 창으로 바꾼다
addEventListener('resize', () => {
  if (!isDocked()) return;
  if (innerWidth < 1000) { closeQuiet(); dlg.classList.remove('dock'); dockOff(); dlg.showModal(); }
  else dockOn();
});
// 오른쪽에 붙은 창은 비모달이라 Esc를 직접 처리한다 (창 안에 포커스가 있을 때만)
document.addEventListener('keydown', e => { if (e.key === 'Escape' && isDocked() && dlg.contains(document.activeElement) && !document.querySelector('#menuRoot .pop')) { e.preventDefault(); dlg.close(); } });

// ---------- 팝오버 메뉴 ----------
// items: [{ label, sub, icon, cur, add, head, check, note, onPick }] 또는 그것을 돌려주는 함수
// onPick이 'keep'을 돌려주면 메뉴를 닫지 않고 다시 그린다 (여러 개 고르기)
let closeMenuFn = () => {};
let menuOpen = false;
// 다이얼로그 안 메뉴가 열려 있을 때 Esc는 메뉴만 닫는다
dlg.addEventListener('cancel', e => { if (menuOpen) { e.preventDefault(); closeMenu(); } });
export const closeMenu = () => closeMenuFn();
export function openMenu(anchor, items) {
  closeMenu();
  const getItems = typeof items === 'function' ? items : () => items;
  // 모달 다이얼로그 안에서 열 때는 다이얼로그 안에 그린다 (밖에 그리면 다이얼로그 뒤에 가려 누를 수 없다)
  const host = anchor.closest('dialog[open]');
  let root = $('#menuRoot');
  if (host) { root = host.querySelector(':scope > .menuRootDlg') || host.appendChild(Object.assign(document.createElement('div'), { className: 'menuRootDlg' })); }
  let list = getItems();
  const draw = () => {
    root.innerHTML = `<div class="pop" role="menu">${list.map((it, i) => it.head
      ? `<div class="mh">${it.icon || ''}${esc(it.label)}</div>`
      : `<button class="mi${it.cur ? ' cur' : ''}${it.add ? ' add' : ''}${it.check !== undefined ? ' mck' : ''}${it.armed ? ' armed' : ''}" role="${it.check !== undefined ? 'menuitemcheckbox' : 'menuitem'}"${it.check !== undefined ? ` aria-checked="${!!it.check}"` : ''} data-i="${i}"${it.disabled ? ' disabled' : ''}>${it.check !== undefined ? `<span class="cb">${it.check ? ic('check') : ''}</span>` : ''}${it.icon || ''}<span class="ml">${esc(it.label)}${it.note ? `<small>${esc(it.note)}</small>` : ''}</span>${it.sub ? `<span class="sub">${esc(it.sub)}</span>` : ''}${it.cur ? ic('check', '', 'ck') : ''}</button>`).join('')}</div>`;
    return root.firstElementChild;
  };
  let pop = draw();
  const place = () => {
    const r = anchor.getBoundingClientRect();
    const isSel = anchor.matches('.sel, .pv');
    if (isSel) pop.style.width = Math.max(r.width, 240) + 'px';
    const w = pop.offsetWidth;
    let top = r.bottom + 4;
    if (top + pop.offsetHeight > innerHeight - 8) top = Math.max(8, r.top - pop.offsetHeight - 4);
    pop.style.top = top + 'px';
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  };
  place();
  const onDown = e => { if (!root.contains(e.target)) closeMenu(); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); anchor.focus(); } };
  root.onclick = e => {
    const b = e.target.closest('.mi');
    if (!b || b.disabled) return;
    const i = +b.dataset.i;
    const r = list[i].onPick?.();
    if (r === 'keep') {
      list = getItems();
      pop = draw(); place();
      root.querySelector(`.mi[data-i="${i}"]`)?.focus();
    } else closeMenu();
  };
  setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
  document.addEventListener('keydown', onKey, true);
  addEventListener('resize', closeMenu, { once: true });
  menuOpen = true;
  closeMenuFn = () => {
    document.removeEventListener('pointerdown', onDown);
    document.removeEventListener('keydown', onKey, true);
    root.innerHTML = ''; root.onclick = null;
    menuOpen = false;
    closeMenuFn = () => {};
  };
  pop.querySelector('.mi.cur, .mi')?.focus();
}

// 실수 방지: 한 번 더 눌러야 실행 (3초 안에)
// 아이콘만 있는 버튼은 aria-label만, 글자가 있는 버튼은 글자를 바꿔 보여 준다
export function armed(el, armedLabel = '한 번 더 누르면 실행') {
  if (el.dataset.armed === '1') return true;
  const iconOnly = !el.textContent.trim();
  const orig = iconOnly ? el.getAttribute('aria-label') : el.innerHTML;
  el.dataset.armed = '1'; el.classList.add('armed');
  if (iconOnly) el.setAttribute('aria-label', armedLabel); else el.textContent = armedLabel;
  setTimeout(() => {
    if (!el.isConnected || el.dataset.armed !== '1') return;
    el.dataset.armed = ''; el.classList.remove('armed');
    if (iconOnly) el.setAttribute('aria-label', orig || ''); else el.innerHTML = orig;
  }, 3000);
  return false;
}

// ---------- 복사·내려받기 ----------
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* 무시 */ }
    ta.remove();
    return ok;
  }
}
export function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- 휴대폰·폴드: 쓰고 있는 줄을 키보드·서식 버튼 줄보다 위에 (v2.8.12) ----------
// 작업 이력·쪽지·보안메모에서 화면 맨 아래 줄을 쓰면 키보드 위 툴바나 서식 버튼 줄에 가려지던 문제.
// 입력할 때마다 커서 줄이 보이는 영역 바닥에서 CARET_GAP 이상 떨어지도록 스크롤한다 (터치 기기만)
const coarsePointer = matchMedia('(pointer: coarse)');
const CARET_GAP = 96;
// textarea 안 커서 줄의 아래쪽 위치(화면 기준). 같은 글꼴·폭의 보이지 않는 복제 상자로 잰다
function caretBottom(ta) {
  const cs = getComputedStyle(ta), m = document.createElement('div');
  for (const k of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'textIndent', 'tabSize'])
    m.style[k] = cs[k];
  Object.assign(m.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
  m.textContent = ta.value.slice(0, ta.selectionEnd);
  const mk = document.createElement('span');
  mk.textContent = '​';
  m.append(mk);
  document.body.append(m);
  const y = mk.offsetTop + mk.offsetHeight + parseFloat(cs.borderTopWidth);
  m.remove();
  const r = ta.getBoundingClientRect();
  return Math.min(r.top + y - ta.scrollTop, r.bottom);
}
function scrollBox(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
}
export function keepCaretUp() {
  const ta = document.activeElement;
  if (!coarsePointer.matches || !ta || ta.tagName !== 'TEXTAREA') return;
  const vv = globalThis.visualViewport;
  const bottom = vv ? Math.min(innerHeight, vv.offsetTop + vv.height) : innerHeight;
  let limit = bottom - CARET_GAP;
  // 서식 버튼 줄(쪽지·보안메모)이 쓰는 줄과 같은 높이이거나 아래에 떠 있으면 그 위로
  const tr = ta.getBoundingClientRect();
  for (const bar of document.querySelectorAll('#slBar, #vmBar, #lgBar')) {
    if (bar.hidden || !bar.offsetParent) continue;
    const br = bar.getBoundingClientRect();
    if (br.top >= tr.top && br.top < bottom) limit = Math.min(limit, br.top - 16);
  }
  let over = Math.ceil(caretBottom(ta) - limit);
  for (let box = scrollBox(ta); box && over > 0; box = scrollBox(box)) {
    const before = box.scrollTop;
    box.scrollTop += over;
    over -= box.scrollTop - before;
  }
}
let caretRaf = 0;
const queueCaret = () => { if (!caretRaf) caretRaf = requestAnimationFrame(() => { caretRaf = 0; keepCaretUp(); }); };
document.addEventListener('input', e => { if (e.target.tagName === 'TEXTAREA') queueCaret(); });
document.addEventListener('focusin', e => { if (e.target.tagName === 'TEXTAREA') setTimeout(queueCaret, 300); }); // 키보드가 다 올라온 뒤
globalThis.visualViewport?.addEventListener('resize', queueCaret);
