// V5.6 마일스톤: Task마다 선택해서 쓰는 단계 목록. 아는 단계까지만 적어 두고 순서·추가·삭제는 자유
// 지금 단계 = 완료도 pass도 아닌 첫 단계. 단계를 완료하면 작업 이력("작업")이 자동으로 남는다
// v2.8.25 pass: 방향이 바뀌어 하지 않고 넘긴 단계. passed에 날짜만 남기고(완료 아님) 작업 이력·Task 상태는 건드리지 않는다. 진행 수(n/m)에서는 뺀다
import * as S from './store.js';
import { st, persistLogs, selTask, liveTasks, taskById } from './state.js';
import { $, esc, ic, toast, dlg, openDlg, armed } from './util.js';
import { touch, renderPanel } from './render.js';
import { openMsComposer } from './logs.js';
import { finSnap, finishChecks } from './ns.js';

const md = d => { const [y, m, dd] = d.split('-'); return `${y === S.todayKST().slice(0, 4) ? '' : y.slice(2) + '/'}${+m}/${+dd}`; };
const newId = () => 'M' + Math.random().toString(36).slice(2, 8);
const NAME_MAX = 60;

// ---------- 데이터 ----------
export const msOf = t => (Array.isArray(t.milestones) ? t.milestones : []);
export const msCurIndex = t => msOf(t).findIndex(m => !m.done && !m.passed);
const msCount = ms => { const pass = ms.filter(m => m.passed).length; return { done: ms.filter(m => m.done).length, pass, all: ms.length - pass }; };
// 지금 단계에 머문 날: 바로 앞 단계를 완료하거나 넘긴 날(없으면 단계를 적은 날)부터
function curSince(t, i) {
  const ms = msOf(t);
  for (let k = i - 1; k >= 0; k--) if (ms[k].done || ms[k].passed) return ms[k].done || ms[k].passed;
  return ms[i].added || S.kstDateOf(t.created_at);
}
function stayText(t, i, today) {
  const n = S.dayDiff(curSince(t, i), today);
  return n <= 0 ? '오늘부터' : `${n + 1}일째`;
}
function addMs(t, names) {
  const today = S.todayKST();
  const have = new Set(msOf(t).map(m => m.name.toLowerCase()));
  let n = 0;
  for (const raw of names) {
    const name = String(raw || '').trim().slice(0, NAME_MAX);
    if (!name || have.has(name.toLowerCase())) continue;
    have.add(name.toLowerCase());
    t.milestones = [...msOf(t), { id: newId(), name, done: null, added: today, log_id: null }];
    n++;
  }
  return n;
}
const find = (t, mid) => msOf(t).find(m => m.id === mid);

// ---------- 목록 카드 ----------
// extra: 같은 줄 오른쪽에 붙일 조각(V7.7 다음 스텝). 폭이 모자라면 아래 줄로 내려간다
export function msCardHtml(t, now, extra = '') {
  const ms = msOf(t);
  if (!ms.length) return extra ? `<div class="msline">${extra}</div>` : '';
  const i = msCurIndex(t), { done, pass, all } = msCount(ms), passTx = pass ? ` · pass ${pass}` : '';
  const fin = S.isFin(t);
  const dots = ms.length <= 12 ? `<span class="msdots" aria-hidden="true">${ms.map((m, k) => `<i class="${m.done ? 'd' : m.passed ? 'p' : k === i ? 'c' : ''}"></i>`).join('')}</span>` : `<span class="msfrac">${done}/${all}</span>`;
  let text;
  if (i >= 0) text = `<span class="msn">${esc(ms[i].name)}</span>${fin ? '' : `<span class="msd">${stayText(t, i, now.date)}</span>`}`;
  else text = fin ? `<span class="msd">${all ? '모든 단계 완료' : '모든 단계 pass'}</span>` : '<span class="msn nx">다음 단계 미정</span>';
  return `<div class="msline${fin ? ' fin' : ''}"><span class="msmain" title="마일스톤 ${done}/${all}${passTx}${i >= 0 ? ` · 지금: ${esc(ms[i].name)}` : ''}">${dots}${text}</span>${extra}</div>`;
}

// ---------- 상세 ----------
let editFor = null; // 편집 모드인 Task ID
export function msPanelHtml(t) {
  const ms = msOf(t);
  const editing = editFor === t.id && ms.length > 0;
  const i = msCurIndex(t), { done, pass, all } = msCount(ms), passTx = pass ? ` · pass ${pass}` : '';
  const today = S.todayKST();
  const head = `<div class="shrow"><span class="sh0">마일스톤${ms.length ? ` <span class="n">${done}/${all}${passTx}</span>` : ''}</span>
    ${ms.length ? `<button type="button" class="btn xs" data-act="ms-edit" aria-pressed="${editing}">${editing ? '편집 끝' : '편집'}</button>` : ''}</div>`;
  let rows = '';
  if (editing) {
    rows = ms.map((m, k) => `<li class="ms ed${m.done ? ' done' : m.passed ? ' passed' : ''}" draggable="true" data-mid="${m.id}">
      <span class="msgrip" title="끌어서 순서 바꾸기" aria-hidden="true">${ic('dots')}</span>
      <input class="in xs" data-ms-name="${m.id}" value="${esc(m.name)}" maxlength="${NAME_MAX}" aria-label="${k + 1}단계 이름" enterkeyhint="done">
      <button type="button" class="icbtn xs" data-act="ms-up" data-mid="${m.id}" aria-label="위로"${k === 0 ? ' disabled' : ''}>${ic('up')}</button>
      <button type="button" class="icbtn xs" data-act="ms-down" data-mid="${m.id}" aria-label="아래로"${k === ms.length - 1 ? ' disabled' : ''}>${ic('down')}</button>
      <button type="button" class="icbtn xs" data-act="ms-del" data-mid="${m.id}" aria-label="${esc(m.name)} 삭제">${ic('trash')}</button></li>`).join('');
  } else {
    rows = ms.map((m, k) => {
      const cls = m.done ? 'done' : m.passed ? 'passed' : k === i ? 'cur' : 'todo';
      const sub = m.done ? `${md(m.done)} 완료` : m.passed ? `${md(m.passed)} pass` : k === i && !S.isFin(t) ? stayText(t, k, today) : '';
      const lbl = m.done ? `${m.name}: ${md(m.done)} 완료됨. 완료를 취소하려면 선택` : m.passed ? `${m.name}: ${md(m.passed)} pass로 넘김. 되돌리려면 선택` : `${m.name}: 완료로 표시하려면 선택`;
      return `<li class="ms ${cls}"><button type="button" class="msb" data-act="ms-tap" data-mid="${m.id}" aria-label="${esc(lbl)}"><i>${m.done ? ic('check') : m.passed ? ic('pass') : ''}</i><span class="msn">${esc(m.name)}</span>${sub ? `<span class="msm">${sub}</span>` : ''}</button>${m.done || m.passed || S.isFin(t) ? '' : `<button type="button" class="icbtn xs mspass" data-act="ms-pass" data-mid="${m.id}" title="pass로 넘기기" aria-label="${esc(m.name)}: pass로 넘기기">${ic('pass')}</button>`}</li>`;
    }).join('');
  }
  const next = ms.length && i < 0 && !S.isFin(t) ? '<p class="hint msnext">남은 단계가 없습니다. 다음 단계가 정해지면 추가하세요.</p>' : '';
  const empty = !ms.length ? '<p class="hint">아는 단계까지만 적어 두고, 끝날 때마다 눌러 완료하세요. 순서·추가·삭제는 언제든 바꿀 수 있습니다.</p>' : '';
  const others = liveTasks().some(x => x.id !== t.id && msOf(x).length);
  return `${head}${empty}${ms.length ? `<ol class="mslist${editing ? ' editing' : ''}">${rows}</ol>` : ''}${next}
    <div class="msadd"><input class="in xs" id="msAdd" maxlength="${NAME_MAX}" placeholder="+ 단계 추가 (Enter)" aria-label="마일스톤 단계 추가" enterkeyhint="done">
    ${others && (!ms.length || editing) ? `<button type="button" class="btn xs" data-act="ms-import">다른 Task에서 가져오기</button>` : ''}</div>`;
}
const refreshSec = focusSel => {
  const t = selTask(), sec = $('#msSec');
  if (!t || !sec) return renderPanel();
  sec.innerHTML = msPanelHtml(t);
  if (focusSel) $(`#msSec ${focusSel}`)?.focus();
};
const save = (t, focusSel) => { touch(t); refreshSec(focusSel); };

// ---------- 완료·취소 ----------
// v2.8.26: 완료는 작업 이력 창에서 한다(새로 쓰기 / 이미 쓴 이력에 연결). 이력에는 ms: [{ tid, mid, name }]로 어느 단계를 끝냈는지 남긴다
// 내용 없이 완료하면 본문은 예전처럼 "**단계 완료** · 이름"
export const msAutoBody = name => `**단계 완료** · ${name}`;
const isAuto = l => l.body.trimStart().startsWith('**단계 완료**');
export const msLinks = l => (Array.isArray(l.ms) ? l.ms.filter(x => x && l.task_ids.includes(x.tid)) : []);
const msName = x => { const t = taskById(x.tid); return (t && find(t, x.mid)?.name) || x.name; };
// 이력에 보이는 "단계 완료 · 이름" 줄. 본문에 이미 같은 글이 있으면(내용 없이 완료한 이력) 겹쳐 보이지 않게 뺀다
export function msBadgeHtml(l, tid = null) {
  const xs = msLinks(l).filter(x => (!tid || x.tid === tid) && !l.body.includes(msAutoBody(x.name)));
  return xs.length ? `<div class="tlms">${xs.map(x => `<span>${ic('check')}<b>단계 완료</b> · ${esc(msName(x))}</span>`).join('')}</div>` : '';
}
// 완료 창에서 쓸 단계 (창을 연 사이 지워졌거나 이미 처리됐으면 null)
export function msTarget(ref) {
  const t = ref && taskById(ref.tid), m = t && find(t, ref.mid);
  return m && !m.done && !m.passed ? { t, m } : null;
}
// 연결할 수 있는 이력: 이 Task의 작업·이벤트 (계획 제외). fresh = 오늘 쓴, 아직 어느 단계와도 잇지 않은 작업
export function msLogChoices(t) {
  const list = S.logsOfTask(st.logs, t.id).filter(l => !S.isPlan(l));
  const day = S.workToday();
  return { list, fresh: list.filter(l => l.work_date >= day && S.logKind(l) === 'work' && !msLinks(l).some(x => x.tid === t.id) && !isAuto(l)) };
}
// 이력 저장·연결 뒤 호출: 단계를 완료하고 이력에 단계를 적는다. linked = 이미 쓴 이력에 연결, extra = 알림 뒤에 붙일 글
export function finishMs(t, m, date, l, { linked = false, extra = '' } = {}) {
  S.updateLog(st.logs, l, { ms: [...(Array.isArray(l.ms) ? l.ms : []).filter(x => x.mid !== m.id || x.tid !== t.id), { tid: t.id, mid: m.id, name: m.name }] });
  m.done = date; m.log_id = l.id;
  t.milestones = [...msOf(t)];
  // 작업 이력과 같은 규칙: 대기 중이면 진행 중으로
  const moved = t.status === 'todo';
  if (moved) { t.status = 'in_progress'; t.completed_at = null; }
  persistLogs(); touch(t); renderPanel();
  const i = msCurIndex(t), how = linked ? ' · 이력에 연결' : '';
  if (i < 0 && !S.isFin(t)) toast(`마지막 단계까지 완료했습니다${how}${extra}`, { act: 'ms-finish', id: t.id, label: 'Task도 완료' });
  else toast(`‘${m.name}’ 완료${how}${i >= 0 ? ` · 다음: ${msOf(t)[i].name}` : ''}${moved ? ' · “진행 중”으로 바꿈' : ''}${extra}`);
}
function undoMs(t, m) {
  // 내용 없이 자동으로 남은 이력만 함께 지운다. 직접 쓴 이력이나 연결한 이력은 단계 표시만 뗀다
  const l = m.log_id ? S.logById(st.logs, m.log_id) : null;
  let note = '';
  if (l) {
    const all = Array.isArray(l.ms) ? l.ms : [], mine = all.find(x => x.tid === t.id && x.mid === m.id), rest = all.filter(x => x !== mine);
    // mine이 없으면 v2.8.25까지의 자동 이력(한 줄 메모 포함)
    const auto = mine ? l.body.trim() === msAutoBody(mine.name) : isAuto(l);
    if (auto && !rest.length && S.logLinkCount(l) === 1 && l.task_ids[0] === t.id) { S.deleteLog(st.logs, l); note = ' (자동 이력도 삭제)'; }
    else {
      if (mine) S.updateLog(st.logs, l, { ms: rest, ...(auto && rest.length ? { body: msAutoBody(rest[0].name) } : {}) });
      note = ' (작업 이력은 그대로)';
    }
    persistLogs();
  }
  m.done = null; m.log_id = null;
  t.milestones = [...msOf(t)];
  touch(t); renderPanel();
  toast(`‘${m.name}’ 완료를 취소했습니다${note}`);
}

// ---------- pass (v2.8.25) ----------
function passDialog(t, m) {
  openDlg('mspass', 'pass로 넘기기', `<form id="msPassForm" data-tid="${t.id}" data-mid="${m.id}" class="vform" autocomplete="off">
    <p class="msdn ps">${ic('pass')}<b>${esc(m.name)}</b></p>
    <p class="hint">완료로 세지 않고 다음 단계로 넘어갑니다. 작업 이력은 남기지 않으며, 넘긴 단계를 누르면 되돌릴 수 있습니다.</p>
    <div class="btns"><button type="button" class="btn" data-act="close-dlg">취소</button><button type="submit" class="btn primary">pass</button></div></form>`);
  $('#msPassForm [type=submit]').focus();
}
function setPass(t, m, on) {
  m.passed = on ? S.workToday() : null;
  t.milestones = [...msOf(t)];
  touch(t); renderPanel();
  if (!on) { toast(`‘${m.name}’ pass를 취소했습니다`); return; }
  const i = msCurIndex(t);
  toast(`‘${m.name}’ pass${i >= 0 ? ` · 지금: ${msOf(t)[i].name}` : ' · 남은 단계 없음'}`);
}

// ---------- 다른 Task에서 가져오기 ----------
function importDialog(t) {
  const list = liveTasks().filter(x => x.id !== t.id && msOf(x).length).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)).slice(0, 40);
  openDlg('msimport', '마일스톤 가져오기', `<p class="hint">고른 Task의 단계 이름만 복사해 이 Task 뒤에 붙입니다 (완료 표시는 가져오지 않음, 같은 이름은 건너뜀).</p>
    <div class="msimp">${list.map(x => `<button type="button" class="sug" data-act="ms-import-from" data-id="${x.id}"><span class="t">${esc(x.title)}<small>${msOf(x).map(m => esc(m.name)).join(' → ')}</small></span><span class="sub">${msOf(x).length}단계</span></button>`).join('')}</div>`);
}

// ---------- 이벤트 ----------
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="ms-"]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  if (act === 'ms-finish') {
    const t = taskById(el.dataset.id);
    $('#toast').hidden = true;
    if (t && !S.isFin(t)) {
      const snap = finSnap(t);
      t.status = 'done'; t.completed_at = new Date().toISOString();
      if (!finishChecks(t, snap)) toast('Task를 완료했습니다'); // v2.8.29
      touch(t); renderPanel();
    }
    return;
  }
  if (act === 'ms-import-from') {
    const t = selTask(), src = taskById(el.dataset.id);
    if (!t || !src) return;
    const n = addMs(t, msOf(src).map(m => m.name));
    dlg.close(); save(t);
    toast(n ? `${n}단계를 가져왔습니다` : '새로 가져올 단계가 없습니다 (같은 이름은 건너뜀)');
    return;
  }
  const t = selTask();
  if (!t) return;
  const m = el.dataset.mid ? find(t, el.dataset.mid) : null;
  const ms = msOf(t);
  switch (act) {
    case 'ms-tap':
      if (!m) break;
      if (m.passed) { if (armed(el, '한 번 더 누르면 pass 취소')) setPass(t, m, false); }
      else if (!m.done) openMsComposer(t, m);
      else if (armed(el, '한 번 더 누르면 완료 취소')) undoMs(t, m);
      break;
    case 'ms-pass': if (m && !m.done && !m.passed) passDialog(t, m); break;
    case 'ms-edit': editFor = editFor === t.id ? null : t.id; refreshSec(); break;
    case 'ms-up': case 'ms-down': {
      const k = ms.indexOf(m), j = k + (act === 'ms-up' ? -1 : 1);
      if (k < 0 || j < 0 || j >= ms.length) break;
      const a = [...ms]; [a[k], a[j]] = [a[j], a[k]];
      t.milestones = a; save(t, `[data-act="${act}"][data-mid="${m.id}"]`);
      break;
    }
    case 'ms-del':
      if (!m) break;
      if (!armed(el, '한 번 더 누르면 삭제')) break;
      t.milestones = ms.filter(x => x !== m);
      if (!t.milestones.length) editFor = null;
      save(t); toast(`‘${m.name}’ 단계를 삭제했습니다${m.log_id ? ' (작업 이력은 그대로)' : ''}`);
      break;
    case 'ms-import': importDialog(t); break;
  }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing) return;
  if (e.target.id === 'msAdd') {
    e.preventDefault();
    const t = selTask();
    if (!t || !e.target.value.trim()) return;
    if (!addMs(t, [e.target.value])) { toast('이미 있는 단계입니다'); return; }
    save(t, '#msAdd');
  } else if (e.target.dataset?.msName) { e.preventDefault(); e.target.blur(); }
});
document.addEventListener('change', e => {
  const mid = e.target.dataset?.msName;
  if (!mid) return;
  const t = selTask(), m = t && find(t, mid);
  if (!m) return;
  const v = e.target.value.trim().slice(0, NAME_MAX);
  if (!v) { e.target.value = m.name; return; }
  if (v === m.name) return;
  m.name = v; t.milestones = [...msOf(t)]; touch(t);
});
// pass 확인 창
document.addEventListener('submit', e => {
  if (e.target.id !== 'msPassForm') return;
  e.preventDefault();
  const t = taskById(e.target.dataset.tid), m = t && find(t, e.target.dataset.mid);
  dlg.close();
  if (m && !m.done && !m.passed) setPass(t, m, true);
});
// 편집 모드: 끌어서 순서 바꾸기 (마우스). 휴대폰은 ↑↓ 버튼
let dragId = null;
document.addEventListener('dragstart', e => {
  const li = e.target.closest?.('.mslist.editing .ms');
  if (!li) return;
  dragId = li.dataset.mid; li.classList.add('drag');
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', dragId); } catch { /* 무시 */ }
});
document.addEventListener('dragover', e => {
  if (!dragId) return;
  const li = e.target.closest?.('.mslist.editing .ms');
  if (!li) return;
  e.preventDefault();
  document.querySelectorAll('.mslist .ms.over').forEach(x => x.classList.remove('over'));
  if (li.dataset.mid !== dragId) li.classList.add('over');
});
document.addEventListener('drop', e => {
  if (!dragId) return;
  const li = e.target.closest?.('.mslist.editing .ms');
  e.preventDefault();
  const t = selTask();
  if (li && t && li.dataset.mid !== dragId) {
    const a = [...msOf(t)];
    const from = a.findIndex(m => m.id === dragId), to = a.findIndex(m => m.id === li.dataset.mid);
    const [x] = a.splice(from, 1); a.splice(to, 0, x);
    t.milestones = a; save(t);
  }
  dragId = null;
});
document.addEventListener('dragend', () => { dragId = null; document.querySelectorAll('.mslist .ms.drag, .mslist .ms.over').forEach(x => x.classList.remove('drag', 'over')); });
