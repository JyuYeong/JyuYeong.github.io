// V5.7: 오늘 할 일 — 오늘 지금 할 일과 처리 순서. 빠른 입력(# 으로 Task 연결), 끌어서 순서 변경, Keep(나중으로 미루기)
// v2.8.20: Work | Home 탭, 기간 안에 할 일, 반복
// v2.8.21: 반복을 "주기 관리"로 넓힘 — 기록만, 횟수 세기, 며칠째·평균, 지난 기록 고치기
// v2.8.22: '오늘'은 07시에 넘어간다(S.workToday). 회신 대기 중인 Next step 줄이면 며칠째 기다리는지와 "더 기다리기"
// v2.8.23: 주기 관리에 "기간 안에 한 번"(매주 목~일, 매월 11~15일). 시작일이 공휴일이면 직전 근무일에 올라온다
// v2.8.30: 직전 근무일에 미리 올리는 규칙을 Work의 모든 매주·매월로 (매월은 토·일도). Home은 당기지 않는다
// v2.8.24: Task를 연결하면 그 Task의 Next step에도 줄을 만들어 잇는다
// v2.8.29: 완료·완료 취소의 데이터 처리(applyDone)를 떼어 Next step에서 체크할 때도 같이 쓴다
// 데이터는 core 문서의 checks (store.js). 화면은 #page에 그리되, 입력칸은 다시 그려도 지워지지 않도록 뼈대를 유지한다
import * as S from './store.js';
import { st, taskById, persist } from './state.js';
import { $, esc, ic, stIcon, toast, openDlg, dlg, openMenu } from './util.js';
import { findTasks, dayLabel } from './logs.js';
import { flowToday } from './flow.js';
import { renderList, renderSide, renderPanel, touch } from './render.js';
import { syncStepFromCheck, relinkStep, renameStepFromCheck, relDay, checkWaitHtml, waitStepOf, waitDialog } from './ns.js';

const doc = () => st.doc;
const now = () => new Date().toISOString();
const md = d => { const [, m, dd] = d.split('-'); return `${+m}/${+dd}`; };
// 이번 세션만 기억하는 접힘 상태. space: 보고 있는 탭(다른 화면에서 들어오면 항상 Work)
const ui = { space: 'work', doneOpen: true, keepOpen: true, repworkOpen: false, rephomeOpen: true, soonOpen: false, histOpen: false };
const SPACES = [['work', 'Work'], ['home', 'Home']];
const mine = c => S.spaceOf(c) === ui.space;
export function leaveToday() { ui.space = 'work'; }
export function openHome() { ui.space = 'home'; } // 앱 아이콘 바로가기(?go=home)
// "# 으로 Task 찾기"가 붙는 입력칸: 위쪽 빠른 입력, 기간·반복 창의 제목
const pick = {
  tdInput: { sugBox: 'tdSug', linkBox: 'tdLink', sug: [], idx: 0, taskId: null },
  tdDTitle: { sugBox: 'tdDSug', linkBox: 'tdDLink', sug: [], idx: 0, taskId: null },
};
let dragging = false;

// 사이드바·상단 아이콘의 남은 개수·빨간 점에 쓴다. v2.8.14: 첫 화면이 쪽지라 오늘 할 일 화면을 열지 않아도
// 날짜가 된 항목(미리 정한 할 일·Keep)이 오늘로 올라와야 하므로 여기서 먼저 올린다 (앱 시작·동기화 후·1분마다·앱 복귀 때 불림)
export function remainingCount() {
  if (!st.doc) return 0;
  if (!dragging && S.rollChecks(st.doc)) persist();
  return S.dueCount(st.doc, 'work') + S.dueCount(st.doc, 'home');
}

// ---------- 그리기 ----------
function taskChip(c) {
  if (!c.task_id) return '';
  const t = taskById(c.task_id);
  if (!t) return '<span class="tdtask gone">삭제된 Task</span>';
  return labelChips(t) + `<button type="button" class="tdtask" data-act="open" data-id="${t.id}" title="${esc(t.title)} (${t.id})">${stIcon(S.displayStatus(t))}<span>${esc(t.title)}</span></button>`;
}
// v2.8.16: 연결 Task의 라벨을 Task 칩 앞에 작게 (어느 고객사·프로젝트 일인지 한눈에). 누르면 라벨 보기
function labelChips(t) {
  return S.taskLabels(doc(), t).map(l => `<button type="button" class="tdlb" data-act="label-view" data-id="${l.id}" title="${esc(l.name)} 라벨 보기"><span class="dot" style="background:${esc(l.color || 'var(--dot)')}"></span><span>${esc(l.name)}</span></button>`).join('');
}
// ---------- 기간 안에 · 반복 표시 (v2.8.20) ----------
const WD = '일월화수목금토';
const mdw = d => `${md(d)}(${WD[S.weekdayOf(d)]})`;
// 남은 날: 오늘을 포함해 센다 (수요일까지면 화요일에 "내일까지", 월요일에 "3일 남음")
function winLeft(w, today) {
  const n = S.dayDiff(today, w.to);
  if (n < 0) return `<span class="tdw over">${-n}일 지남</span>`;
  if (n === 0) return '<span class="tdw last">오늘까지</span>';
  if (n === 1) return '<span class="tdw near">내일까지</span>';
  return `<span class="tdw" title="오늘 포함">${n + 1}일 남음</span>`;
}
// v2.8.23 "기간 안에 한 번" 주기: 언제까지 하면 되는지
function spanLeft(c, today) {
  const end = S.repEnd(c);
  if (!end) return '';
  return S.dayDiff(today, end) >= 2 ? `<span class="tdw" title="${mdw(end)}까지">${S.dayDiff(today, end) < 7 ? `${WD[S.weekdayOf(end)]}요일` : md(end)}까지</span>` : winLeft({ to: end }, today);
}
function winDays(w, today) {
  const t = `${mdw(w.from)}~${mdw(w.to)}`;
  if (S.dayDiff(w.from, w.to) > 6) return `<span class="tdwr">${md(w.from)}~${md(w.to)}</span>`;
  return `<span class="tdwd" role="img" aria-label="${t}" title="${t}">${S.rangeDays(w.from, w.to).map(d => `<i class="${d < today ? 'past' : d === today ? 'now' : ''}">${WD[S.weekdayOf(d)]}</i>`).join('')}</span>`;
}
function winRow(c, today) {
  const n = S.dayDiff(today, c.win.to), soon = c.win.from > today;
  return `<li class="td win${soon ? ' soon' : n < 0 ? ' over' : n === 0 ? ' last' : ''}" data-cid="${c.id}">
    <button type="button" class="tdck" data-act="td-done" data-cid="${c.id}" aria-label="“${esc(c.title)}” 완료"></button>
    <div class="tdb"><span class="tdt">${esc(c.title)}</span><span class="tdm">${winDays(c.win, today)}${soon ? `<span class="tdwr">${mdw(c.win.from)}부터</span>` : winLeft(c.win, today)}${taskChip(c)}</span></div>
    <button type="button" class="btn xs" data-act="td-pull" data-cid="${c.id}" title="오늘 목록으로 내려 순서를 정합니다">오늘 하기</button>
    <button type="button" class="icbtn xs" data-act="td-menu" data-cid="${c.id}" aria-label="메뉴" aria-haspopup="menu">${ic('dots')}</button>
  </li>`;
}
function winHtml(today) {
  const all = S.winChecks(doc()).filter(mine), on = all.filter(c => c.win.from <= today), soon = all.filter(c => c.win.from > today);
  return `<section class="tdsec tdwin"><div class="tdsh"><span class="gh">기간 안에${on.length ? `<span class="n">${on.length}</span>` : ''}</span><button type="button" class="icbtn xs" data-act="td-win-new" aria-label="기간 안에 할 일 추가" title="기간 안에 할 일 추가">${ic('plus')}</button></div>
    ${on.length ? `<ul class="tdlist">${on.map(c => winRow(c, today)).join('')}</ul>` : ''}
    ${soon.length ? `<button type="button" class="gh tdh" data-act="td-sec" data-k="soon" aria-expanded="${ui.soonOpen}">${ic('chev')}예정<span class="n">${soon.length}</span></button>${ui.soonOpen ? `<ul class="tdlist">${soon.map(c => winRow(c, today)).join('')}</ul>` : ''}` : ''}</section>`;
}
const ruleText = r => (r.mode === 'none' ? '기록만' : r.mode === 'after' ? `${r.n}일마다`
  : S.isSpan(r) ? (r.mode === 'week' ? `매주 ${WD[r.days[0]]}~${WD[r.to]} 중 한 번` : `매월 ${r.day === 31 ? '말일' : r.day}~${r.to === 31 ? '말일' : `${r.to}일`} 중 한 번`)
  : r.mode === 'week' ? `매주 ${[1, 2, 3, 4, 5, 6, 0].filter(d => r.days.includes(d)).map(d => WD[d]).join('·')}`
    : `매월 ${r.day === 31 ? '말일' : r.day + '일'}`);
const repChip = c => (c.rep ? `<span class="tdrep" title="주기: ${ruleText(c.rep)}${c.rep.mode === 'after' ? ' (완료일부터)' : ''}">${ic('rep')}${ruleText(c.rep)}</span>` : '');
// 두 달이 넘으면 몇 개월인지도 같이
const daysText = n => `${Math.round(n)}일${n >= 60 ? `(약 ${+(n / 30.44).toFixed(1)}개월)` : ''}`;
function avgText(s) {
  const a = [s.avgDays.n ? daysText(s.avgDays.v) : '', s.avgUses.n ? `${+s.avgUses.v.toFixed(1)}회` : ''].filter(Boolean);
  return a.length ? `평균 ${a.join(' · ')} (기록 ${Math.max(s.avgDays.n, s.avgUses.n)}번)` : '';
}
function repRow(c, today) {
  const s = S.repStats(doc(), c, today), none = c.rep.mode === 'none';
  const next = none ? '' : !c.keep ? '오늘 목록에 있음' : c.day ? `다음 ${mdw(S.repRise(doc(), c))} · ${S.dayDiff(today, S.repRise(doc(), c))}일 뒤` : '날짜 없음';
  const cur = [s.days !== null ? `${s.days + 1}일째` : '', c.rep.count ? `${c.uses || 0}회` : ''].filter(Boolean).join(' · ');
  return `<li class="td kept rep" data-cid="${c.id}">
    <div class="tdb"><button type="button" class="tdt tdrt" data-act="td-rep-hist" data-cid="${c.id}" title="지난 기록 보기">${esc(c.title)}</button>
      <span class="tdm">${cur ? `<b class="tdcur" title="${s.start ? `${mdw(s.start)}부터` : ''}">${cur}</b>` : ''}${s.due ? `<span class="tdw ${s.due === 'now' ? 'last' : 'near'}">${s.due === 'now' ? '교체할 때가 됐어요' : '곧 교체할 때'}</span>` : ''}${repChip(c)}${next ? `<span class="tdwr">${next}</span>` : ''}${taskChip(c)}</span>
      <span class="tdwr">${avgText(s) || (none ? '평균은 한 번 교체하면 나옵니다' : '평균은 기록이 쌓이면 나옵니다')}</span></div>
    ${c.rep.count ? `<button type="button" class="btn xs tdrb" data-act="td-use" data-cid="${c.id}" aria-label="“${esc(c.title)}” 횟수 1 더하기">+1</button>` : ''}
    ${c.keep ? `<button type="button" class="btn xs tdrb" data-act="td-done" data-cid="${c.id}"${none ? '' : ' title="예정일 전에 했을 때"'}>${none ? '교체' : '지금 했음'}</button>` : ''}
    <button type="button" class="icbtn xs" data-act="td-menu" data-cid="${c.id}" aria-label="메뉴" aria-haspopup="menu">${ic('dots')}</button>
  </li>`;
}
// 쉬는 날이라 미리 올라온 항목: 원래 예정일을 보인다 (v2.8.30)
const earlyChip = (c, today) => (c.rep && c.day > today ? `<span class="tdwr" title="예정일이 쉬는 날이라 직전 근무일에 올라왔습니다">${mdw(c.day)} 예정, 미리</span>` : '');
function activeRow(c, i, today) {
  const n = S.isSpan(c.rep) ? 0 : S.carryDays(c, today); // 기간 안에 한 번이면 미뤄진 날 대신 남은 날을 보인다
  const tags = `${n ? `<span class="tdcarry" title="${md(c.day)}부터 미뤄짐">+${n}일</span>` : ''}${checkWaitHtml(c)}${c.win ? winLeft(c.win, today) : ''}${spanLeft(c, today)}${earlyChip(c, today)}${repChip(c)}${taskChip(c)}`;
  return `<li class="td" data-cid="${c.id}">
    <span class="tdgrip" data-grip title="끌어서 순서 변경 (Alt+↑/↓)">${ic('grip')}</span>
    <button type="button" class="tdck" data-act="td-done" data-cid="${c.id}" aria-label="“${esc(c.title)}” 완료"></button>
    <div class="tdb"><span class="tdt">${esc(c.title)}</span>${tags ? `<span class="tdm">${tags}</span>` : ''}</div>
    ${waitStepOf(c) ? `<button type="button" class="btn xs tdrb" data-act="td-wait" data-cid="${c.id}" title="아직 답이 없으면 다시 확인할 날을 정합니다">더 기다리기</button>` : ''}
    <button type="button" class="icbtn xs tdtop" data-act="td-top" data-cid="${c.id}" aria-label="맨 위로"${i === 0 ? ' disabled' : ''}>${ic('top')}</button>
    <button type="button" class="icbtn xs" data-act="td-menu" data-cid="${c.id}" aria-label="메뉴" aria-haspopup="menu">${ic('dots')}</button>
  </li>`;
}
function doneRow(c, past = false) {
  return `<li class="td fin" data-cid="${c.id}">
    ${past ? `<span class="tdck on" aria-hidden="true">${ic('check')}</span>` : `<button type="button" class="tdck on" data-act="td-undone" data-cid="${c.id}" aria-label="“${esc(c.title)}” 완료 취소">${ic('check')}</button>`}
    <div class="tdb"><span class="tdt">${esc(c.title)}</span>${c.task_id ? `<span class="tdm">${taskChip(c)}</span>` : ''}</div>
    ${past ? '' : `<button type="button" class="icbtn xs" data-act="td-menu" data-cid="${c.id}" aria-label="메뉴" aria-haspopup="menu">${ic('dots')}</button>`}
  </li>`;
}
function keepRow(c) {
  return `<li class="td kept" data-cid="${c.id}">
    <span class="tdkd" title="${c.day ? `${md(S.repRise(doc(), c))} 아침 오늘 할 일로 돌아옵니다` : '날짜 없이 보관'}">${c.day ? relDay(S.repRise(doc(), c)) : '날짜 없음'}</span>
    <div class="tdb"><span class="tdt">${esc(c.title)}</span>${c.task_id || c.rep ? `<span class="tdm">${checkWaitHtml(c)}${repChip(c)}${taskChip(c)}</span>` : ''}</div>
    <button type="button" class="btn xs" data-act="td-unkeep" data-cid="${c.id}">오늘로</button>
    <button type="button" class="icbtn xs" data-act="td-menu" data-cid="${c.id}" aria-label="메뉴" aria-haspopup="menu">${ic('dots')}</button>
  </li>`;
}
function histHtml(today) {
  const from = S.addDays(today, -13);
  const done = S.liveChecks(doc()).filter(c => mine(c) && c.done_at && c.done_day && c.done_day < today && c.done_day >= from)
    .sort((a, b) => (a.done_day !== b.done_day ? (a.done_day < b.done_day ? 1 : -1) : a.done_at < b.done_at ? -1 : 1));
  if (!done.length) return '<p class="hint">최근 2주 동안 끝낸 항목이 없습니다.</p>';
  let html = '', cur = '';
  for (const c of done) {
    if (c.done_day !== cur) { if (cur) html += '</ul>'; cur = c.done_day; html += `<div class="tld"><span>${dayLabel(cur)}</span></div><ul class="tdlist">`; }
    html += doneRow(c, true);
  }
  return html + '</ul>';
}
function bodyHtml() {
  const today = S.workToday();
  const fl = ui.space === 'work' ? flowToday() : { ids: new Set(), html: '' }; // v2.8.27: 흐름에서 묶어 보이는 항목은 아래 목록에서 뺀다
  const [act0, done, kept, reps] = [S.activeChecks(doc()), S.doneChecksOn(doc(), today), S.keptChecks(doc()), S.repChecks(doc())].map(a => a.filter(mine));
  const act = act0.filter(c => !fl.ids.has(c.id));
  const sec = (key, open, title, n, inner) => `<section class="tdsec"><button type="button" class="gh tdh" data-act="td-sec" data-k="${key}" aria-expanded="${open}">${ic('chev')}${title}<span class="n">${n}</span></button>${open ? inner : ''}</section>`;
  const rk = `rep${ui.space}`, repOpen = ui[rk + 'Open'];
  const repSec = `<section class="tdsec"><div class="tdsh"><button type="button" class="gh tdh" data-act="td-sec" data-k="${rk}" aria-expanded="${repOpen}">${ic('chev')}주기 관리<span class="n">${reps.length || ''}</span></button><button type="button" class="icbtn xs" data-act="td-rep-new" aria-label="주기 관리 항목 추가" title="주기 관리 항목 추가">${ic('plus')}</button></div>
      ${repOpen ? (reps.length ? `<ul class="tdlist">${reps.map(c => repRow(c, today)).join('')}</ul>` : '<p class="hint">청소처럼 주기적으로 할 일이나, 필터처럼 교체한 지 며칠째인지 볼 것을 등록합니다.</p>') : ''}</section>`;
  // 주기 관리는 Home에서는 며칠째인지 보는 곳이라 오늘 목록 바로 아래, Work에서는 아래쪽
  return winHtml(today) + fl.html + `<div class="gh tdnow">오늘${act.length ? `<span class="n">${act.length}</span>` : ''}</div>` + (act.length ? `<ol class="tdlist" id="tdList">${act.map((c, i) => activeRow(c, i, today)).join('')}</ol>`
    : fl.ids.size ? '' : `<p class="empty tdempty">${done.length ? '오늘 할 일을 모두 끝냈습니다.' : '오늘 할 일을 위에 적어 보세요.<br>순서는 끌어서 바꾸고, 미룰 일은 메뉴에서 Keep 하세요.'}</p>`)
    + (ui.space === 'home' ? repSec : '')
    + (done.length ? sec('done', ui.doneOpen, '완료', done.length, `<ul class="tdlist">${done.map(doneRow).join('')}</ul>`) : '')
    + (kept.length ? sec('keep', ui.keepOpen, 'Keep', kept.length, `<ul class="tdlist">${kept.map(keepRow).join('')}</ul>`) : '')
    + (ui.space === 'work' ? repSec : '')
    + sec('hist', ui.histOpen, '지난 기록', '', ui.histOpen ? histHtml(today) : '');
}
function headCount() {
  const today = S.workToday();
  const a = S.activeChecks(doc()).filter(mine).length, d = S.doneChecksOn(doc(), today).filter(mine).length;
  return `${dayLabel(today)}${today !== S.todayKST() ? ' · 07시에 다음 날로' : ''}${a || d ? ` · 남은 ${a} · 완료 ${d}` : ''}`;
}
// 탭: 보고 있지 않은 쪽에 오늘 챙길 일이 있으면 빨간 점
function tabsHtml() {
  return SPACES.map(([k, name]) => {
    const on = ui.space === k, n = on ? 0 : S.dueCount(doc(), k);
    return `<button type="button" data-act="td-space" data-k="${k}" aria-pressed="${on}"${n ? ` class="rd" aria-label="${name} (남은 ${n}개)" title="남은 ${n}개"` : ''}><span>${name}</span></button>`;
  }).join('');
}
function linkHtml(p) {
  const t = p.taskId && taskById(p.taskId);
  if (!t) return '';
  return `<span class="lkc">${ic('link')}<span class="t">${esc(t.title)}</span><button type="button" data-act="td-unlink-new" data-for="${p.linkBox}" aria-label="Task 연결 해제">${ic('x')}</button></span>`;
}
function sugHtml(p) {
  if (!p.sug.length) return '';
  return p.sug.map(({ t }, i) => `<button type="button" class="sug${i === p.idx ? ' on' : ''}" data-act="td-pick" data-id="${t.id}" role="option" aria-selected="${i === p.idx}">${stIcon(S.displayStatus(t))}<span class="t">${esc(t.title)}</span><span class="sub">${t.id}</span></button>`).join('');
}

// views.js의 renderPage에서 부른다
export function renderToday(el) {
  if (dragging) return;
  if (S.rollChecks(doc())) persist();
  if (el.dataset.key !== 'today') {
    el.innerHTML = `<div class="pgh"><h2>${ic('today')}오늘 할 일</h2><div class="seg xs tdtabs" id="tdTabs" role="group" aria-label="업무·개인 구분"></div></div>
      <p class="pgsub tdsub" id="tdSub"></p>
      <form class="tdform" id="tdForm" autocomplete="off">
        <div class="tdin"><input class="in" id="tdInput" maxlength="200" placeholder="할 일 입력 후 Enter · #으로 Task 연결" aria-label="오늘 할 일 추가" enterkeyhint="done">
        <button type="submit" class="icbtn" aria-label="추가">${ic('plus')}</button></div>
        <div class="tdlink" id="tdLink"></div>
        <div class="tdsug" id="tdSug" role="listbox" aria-label="연결할 Task"></div>
      </form>
      <div id="tdBody"></div>`;
    el.dataset.key = 'today';
    el.scrollTop = 0;
    $('#tdLink').innerHTML = linkHtml(pick.tdInput);
  }
  const tabs = $('#tdTabs'), th = tabsHtml();
  if (tabs.dataset.h !== th) { const f = tabs.contains(document.activeElement); tabs.innerHTML = tabs.dataset.h = th; if (f) tabs.querySelector('[aria-pressed="true"]').focus(); }
  $('#tdSub').textContent = headCount();
  $('#tdBody').innerHTML = bodyHtml();
}
const refresh = () => { renderList(); renderSide(); };

// ---------- Next step과 잇기 (v2.8.24) ----------
const touchAll = ts => { for (const t of new Set(ts)) { touch(t); if (st.ui.selectedId === t.id) renderPanel(); } };
const LINK_MSG = { new: 'Task의 Next step에도 넣었습니다', same: 'Next step의 같은 할 일과 이었습니다', off: 'Next step에서도 뺐습니다' };
// 항목의 연결 Task를 바꾸고(null이면 해제) Next step 줄을 맞춘다. 알림 문구를 돌려준다
function setTask(c, id) {
  const from = c.task_id;
  c.task_id = id; c.updated_at = now();
  return syncLink(c, from);
}
function syncLink(c, from) {
  const r = relinkStep(c, from);
  touchAll(r.tasks);
  if (!r.tasks.length && r.how && st.ui.selectedId === c.task_id) renderPanel(); // 줄 옆 날짜만 바뀐 경우
  return LINK_MSG[r.how] || '';
}

// ---------- 입력: # 으로 Task 찾기 ----------
// 검색어가 비어 있으면 끝나지 않은 Task를 기본 순서(마감 순)로
const openTasks = n => st.doc.tasks.filter(t => !t.deleted_at && !S.isFin(t)).sort(S.compareDefault).slice(0, n).map(t => ({ t }));
// 커서 앞의 마지막 '#' 뒤 글자를 검색어로 쓴다 (띄어쓰기 포함, 단어마다 AND)
function hashQuery(input) {
  const before = input.value.slice(0, input.selectionStart ?? input.value.length);
  const i = before.lastIndexOf('#');
  if (i < 0 || (i > 0 && !/\s/.test(before[i - 1]))) return null;
  return { start: i, end: before.length, q: before.slice(i + 1) };
}
function refreshSug(input) {
  const p = pick[input.id], h = hashQuery(input);
  p.sug = !h ? [] : h.q.trim() ? findTasks(h.q, []).slice(0, 8) : openTasks(8);
  p.idx = 0;
  $('#' + p.sugBox).innerHTML = sugHtml(p) || (h && h.q.trim() ? '<p class="hint">맞는 Task가 없습니다</p>' : '');
}
function pickTask(input, id) {
  const p = pick[input.id], h = hashQuery(input);
  if (h) {
    const v = input.value;
    input.value = (v.slice(0, h.start) + v.slice(h.end)).replace(/\s{2,}/g, ' ');
    input.setSelectionRange(h.start, h.start);
  }
  p.taskId = id; p.sug = [];
  $('#' + p.sugBox).innerHTML = '';
  $('#' + p.linkBox).innerHTML = linkHtml(p);
  input.focus();
}
function addItems(lines) {
  const p = pick.tdInput, items = lines.map(x => x.replace(/(^|\s)#\S*$/, '').trim()).filter(Boolean);
  if (!items.length) return 0;
  let msg = '';
  for (const title of items) msg = syncLink(S.createCheck(doc(), { title, task_id: p.taskId && taskById(p.taskId) ? p.taskId : null, space: ui.space }), null) || msg;
  p.taskId = null;
  $('#tdLink').innerHTML = '';
  persist(); refresh();
  const list = $('#tdList');
  list?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  if (msg) toast(msg);
  return items.length;
}

document.addEventListener('input', e => { if (pick[e.target.id]) refreshSug(e.target); });
document.addEventListener('keydown', e => {
  const p = pick[e.target.id];
  if (p) {
    if (!p.sug.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      p.idx = (p.idx + (e.key === 'ArrowDown' ? 1 : -1) + p.sug.length) % p.sug.length;
      $('#' + p.sugBox).innerHTML = sugHtml(p);
    } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) { e.preventDefault(); pickTask(e.target, p.sug[p.idx].t.id); }
    else if (e.key === 'Escape') { e.preventDefault(); p.sug = []; $('#' + p.sugBox).innerHTML = ''; }
    return;
  }
  // 오늘 목록 안에서 Alt+↑/↓ 로 순서 변경
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    const li = e.target.closest?.('#tdList .td');
    if (!li) return;
    e.preventDefault();
    const ids = [...$('#tdList').children].map(x => x.dataset.cid);
    const i = ids.indexOf(li.dataset.cid), j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    S.reorderChecks(doc(), ids); persist(); refresh();
    $(`#tdList .td[data-cid="${li.dataset.cid}"] .tdck`)?.focus();
  }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'tdForm') return;
  e.preventDefault();
  const input = $('#tdInput'), p = pick.tdInput;
  if (p.sug.length) { pickTask(input, p.sug[p.idx].t.id); return; }
  if (addItems([input.value])) input.value = '';
  input.focus();
});
// 여러 줄을 붙여 넣으면 줄마다 하나씩
document.addEventListener('paste', e => {
  if (e.target.id !== 'tdInput') return;
  const text = e.clipboardData?.getData('text') || '';
  if (!/[\r\n]/.test(text.trim())) return;
  e.preventDefault();
  const n = addItems(text.split(/\r?\n/).map(x => x.replace(/^\s*([-*•]|\d+[.)]|\[[ xX]?\])\s+/, '')));
  if (n) toast(`${n}개를 추가했습니다`);
});

// ---------- 완료 · 날짜별 체크 연동 ----------
// 연결 Task가 있으면 완료할 때 그 Task의 오늘 날짜별 체크를 찍는다 (대기 → 진행 중). 작업 이력은 남기지 않는다
// 데이터만 바꾼다(그리기·저장은 부른 쪽에서). mark: 날짜별 체크를 찍을지 (작업 이력 창에서는 이력이 대신하므로 찍지 않는다)
// 돌려주는 값: { msg, undo, tasks: 바뀐 Task들 }
export function applyDone(c, on, { mark = true } = {}) {
  const today = S.workToday();
  const t = c.task_id ? taskById(c.task_id) : null;
  const tasks = new Set();
  let msg = '', undo;
  if (on) {
    Object.assign(c, { done_at: now(), done_day: today, marked: false });
    if (mark && t && !S.isWorked(t, today)) {
      S.toggleMarked(t, today); c.marked = true;
      if (t.status === 'todo') { t.status = 'in_progress'; t.completed_at = null; msg = `“${t.title}” 상태를 “진행 중”으로 바꿨습니다`; }
      tasks.add(t);
    }
  } else {
    // 이 항목이 찍은 점은, 같은 날 같은 Task로 끝낸 다른 항목이 없을 때만 지운다
    if (t && c.marked && c.done_day && t.marked_days.includes(c.done_day)) {
      const other = S.liveChecks(doc()).some(x => x.id !== c.id && x.task_id === t.id && x.done_day === c.done_day && x.done_at);
      if (!other) { S.toggleMarked(t, c.done_day); tasks.add(t); }
    }
    Object.assign(c, { done_at: null, done_day: null, marked: false });
  }
  // v2.8.14: Next step 줄에서 보낸 항목이면 그 줄도 완료·완료 취소
  const ts = syncStepFromCheck(c, on);
  if (ts) tasks.add(ts);
  // v2.8.20: 반복이면 다음 항목을 바로 Keep에 (완료 취소면 거둔다)
  if (on && c.rep) {
    const n = S.spawnRep(doc(), c);
    if (n) {
      const r = S.repCycles(doc(), n).find(x => x.c === c);
      const m = n.day ? `다음은 ${mdw(S.repRise(doc(), n))}입니다` : ['교체했습니다', r.days !== null ? `${r.days}일` : '', c.rep.count ? `${c.uses || 0}회` : ''].filter(Boolean).join(' · ');
      msg = m + (msg ? ` · ${msg}` : '');
      undo = { act: 'td-rep-undo', id: c.id, label: '실행 취소' };
    }
  } else if (!on) S.unspawnRep(doc(), c);
  c.updated_at = now();
  return { msg, undo, tasks: [...tasks] };
}
function setDone(c, on) {
  const { msg, undo, tasks } = applyDone(c, on);
  const t = c.task_id ? taskById(c.task_id) : null;
  tasks.forEach(touch);
  persist(); refresh();
  if (t && st.ui.selectedId === t.id) renderPanel();
  if (msg) toast(msg, undo);
}

// ---------- 메뉴 · 대화상자 ----------
function keepDialog(c) {
  const tmr = S.addDays(S.workToday(), 1);
  openDlg('tdkeep', 'Keep — 다시 꺼낼 날', `<form id="tdKeepForm" data-cid="${c.id}" class="dlg-b" style="padding:0" autocomplete="off">
    <p class="hint">“${esc(c.title)}”</p>
    <input class="in" type="date" name="day" min="${tmr}" value="${c.keep && c.day ? c.day : tmr}" aria-label="다시 꺼낼 날" required>
    <p class="hint">그날 아침 오늘 할 일 맨 아래로 돌아옵니다.</p>
    <button class="btn primary" type="submit">Keep</button></form>`);
  dlg.querySelector('input[type=date]').focus();
}
function editDialog(c) {
  openDlg('tdedit', '이름 고치기', `<form id="tdEditForm" data-cid="${c.id}" class="dlg-b" style="padding:0" autocomplete="off">
    <input class="in" name="title" maxlength="200" value="${esc(c.title)}" aria-label="할 일" required>
    <button class="btn primary" type="submit">저장</button></form>`);
  const i = dlg.querySelector('input'); i.focus(); i.select();
}
function linkDialog(c) {
  openDlg('tdlinkdlg', 'Task 연결', `<div data-cid="${c.id}" id="tdLinkDlg">
    <input class="in" id="tdLinkQ" placeholder="기억나는 단어로 찾기 (제목·ID·메모·라벨·주제·이력)" aria-label="Task 찾기" autocomplete="off">
    <div class="sugs" id="tdLinkSug">${linkSugHtml('')}</div></div>`);
  $('#tdLinkQ').focus();
}
function linkSugHtml(q) {
  const list = q.trim() ? findTasks(q, []).slice(0, 10) : openTasks(10);
  if (!list.length) return '<p class="hint">맞는 Task가 없습니다</p>';
  return list.map(({ t }) => `<button type="button" class="sug" data-act="td-link-pick" data-id="${t.id}">${stIcon(S.displayStatus(t))}<span class="t">${esc(t.title)}</span><span class="sub">${t.id}</span></button>`).join('');
}
// ---------- 기간 · 반복 창 (v2.8.20) ----------
const titleField = (c, p) => {
  Object.assign(p, { sug: [], idx: 0, taskId: c ? c.task_id : null });
  return `<div class="tdf"><input class="in" id="tdDTitle" name="title" maxlength="200" value="${c ? esc(c.title) : ''}" placeholder="할 일 · #으로 Task 연결" aria-label="할 일" required>
    <div class="tdlink" id="tdDLink">${linkHtml(p)}</div><div class="tdsug" id="tdDSug" role="listbox" aria-label="연결할 Task"></div></div>`;
};
// 이번 주는 금요일까지, 다음 주는 월~금. 주말에는 "이번 주"를 고를 수 없다
function weekRange(k, today = S.workToday()) {
  const mon = S.addDays(today, -((S.weekdayOf(today) + 6) % 7));
  if (k === 'next') return { from: S.addDays(mon, 7), to: S.addDays(mon, 11) };
  const fri = S.addDays(mon, 4);
  return fri < today ? null : { from: today, to: fri };
}
function winDialog(c) {
  const w = c?.win || weekRange('this') || weekRange('next');
  const btn = (k, name) => { const r = weekRange(k); return `<button type="button" class="btn nsdq" data-act="tdd-week" data-k="${k}"${r ? '' : ' disabled'}><b>${name}</b><small>${r ? `${mdw(r.from)}~${mdw(r.to)}` : '지났습니다'}</small></button>`; };
  openDlg('tdwin', c?.win ? '기간 바꾸기' : '기간 안에 할 일', `<form id="tdWinForm" data-cid="${c ? c.id : ''}" class="dlg-b" style="padding:0" autocomplete="off">
    ${titleField(c, pick.tdDTitle)}
    <div class="nsdqs two">${btn('this', '이번 주')}${btn('next', '다음 주')}</div>
    <div class="nsdin"><input class="in" type="date" name="from" value="${w.from}" aria-label="시작일" required><span>~</span><input class="in" type="date" name="to" value="${w.to}" aria-label="종료일" required></div>
    <button class="btn primary" type="submit">저장</button></form>`);
  markWeek();
  if (!c) $('#tdDTitle').focus();
}
function markWeek() {
  const f = $('#tdWinForm');
  for (const b of f.querySelectorAll('[data-act="tdd-week"]')) { const r = weekRange(b.dataset.k); b.classList.toggle('cur', !!r && f.from.value === r.from && f.to.value === r.to); }
}
function repDialog(c) {
  const r = c?.rep || { mode: 'after', n: 7 }, today = S.workToday();
  const modes = [['after', '완료일부터'], ['week', '매주'], ['month', '매월'], ['none', '기록만']];
  const recs = c?.rep ? S.repCycles(doc(), c).length : 0;
  const span = S.isSpan(r), dopt = (cur) => Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}"${cur === i + 1 ? ' selected' : ''}>${i === 30 ? '말일' : `${i + 1}일`}</option>`).join('');
  const wopt = cur => [1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}"${cur === d ? ' selected' : ''}>${WD[d]}요일</option>`).join('');
  const work = (c ? S.spaceOf(c) : ui.space) === 'work', early = m => (work ? (m === 'week' ? ' 공휴일이면 직전 근무일에 올라옵니다.' : ' 토·일요일이나 공휴일이면 직전 근무일에 올라옵니다.') : '');
  const wd = r.mode === 'week' ? r.days : [S.weekdayOf(today)], dom = r.mode === 'month' ? r.day : +today.slice(8);
  openDlg('tdrep', c?.rep ? '주기 바꾸기' : '주기 관리', `<form id="tdRepForm" data-cid="${c ? c.id : ''}" class="dlg-b" style="padding:0" autocomplete="off">
    ${titleField(c, pick.tdDTitle)}
    <div class="seg xs" role="group" aria-label="주기 기준">${modes.map(([k, name]) => `<button type="button" data-act="tdd-mode" data-k="${k}" aria-pressed="${r.mode === k}">${name}</button>`).join('')}</div>
    <div class="tdrm" data-m="after"><span class="tdrn"><input class="in" type="number" name="n" min="1" max="999" inputmode="numeric" value="${r.mode === 'after' ? r.n : 7}" aria-label="반복 간격(일)">일마다</span>
      ${[[7, '1주'], [14, '2주'], [30, '30일']].map(([n, name]) => `<button type="button" class="btn xs" data-act="tdd-n" data-n="${n}">${name}</button>`).join('')}
      <p class="hint">완료한 날부터 셉니다. 늦게 하면 다음 날짜도 그만큼 밀립니다.</p></div>
    <label class="tdrc tdsp" data-spanck><input type="checkbox" name="span"${span ? ' checked' : ''}>기간 안에 한 번만</label>
    <div class="tdrm" data-m="week" data-span><span class="tdrn"><select class="in" name="wf" aria-label="시작 요일">${wopt(span && r.mode === 'week' ? r.days[0] : 4)}</select>~<select class="in" name="wt" aria-label="끝 요일">${wopt(span && r.mode === 'week' ? r.to : 0)}</select></span>
      <p class="hint">시작 요일에 올라오고, 끝 요일까지 한 번 끝내면 다음 주로 넘어갑니다.${work ? ' 시작일이 공휴일이면 직전 근무일에 올라옵니다.' : ''}</p></div>
    <div class="tdrm" data-m="month" data-span><span class="tdrn"><select class="in" name="mf" aria-label="시작 날짜">${dopt(span && r.mode === 'month' ? r.day : 11)}</select>~<select class="in" name="mt" aria-label="끝 날짜">${dopt(span && r.mode === 'month' ? r.to : 15)}</select></span>
      <p class="hint">시작 날짜에 올라오고, 끝 날짜까지 한 번 끝내면 다음 달로 넘어갑니다.${work ? ' 시작일이 토·일요일이나 공휴일이면 직전 근무일에 올라옵니다.' : ''}</p></div>
    <div class="tdrm" data-m="week"><div class="seg xs tdwk" role="group" aria-label="요일">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button type="button" data-act="tdd-wd" data-d="${d}" aria-pressed="${wd.includes(d)}">${WD[d]}</button>`).join('')}</div>
      <p class="hint">늦게 끝내도 요일은 그대로입니다.${early('week')}</p></div>
    <div class="tdrm" data-m="month"><select class="in" name="dom" aria-label="날짜">${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}"${dom === i + 1 ? ' selected' : ''}>${i === 30 ? '말일' : `${i + 1}일`}</option>`).join('')}</select>
      <p class="hint">늦게 끝내도 날짜는 그대로입니다. 그 달에 없는 날이면 말일로 합니다.${early('month')}</p></div>
    <div class="tdrm" data-m="none"><p class="hint">필터·카트리지처럼 언제 갈지 모르는 것. 할 일로 올라오지 않고 며칠째인지만 셉니다.</p></div>
    ${recs ? '' : `<label class="tdrd">마지막으로 한 날<input class="in" type="date" name="from" max="${today}" value="${r.from || ''}"></label>`}
    <label class="tdrd" data-day>${c?.rep ? '이번 날짜' : '첫 날짜'}<input class="in" type="date" name="day" value="${c?.rep ? (span ? r.due : c.day) || today : today}" required></label>
    <div class="tdrd"><label class="tdrc"><input type="checkbox" name="count"${r.count ? ' checked' : ''}>횟수 세기</label><span class="tdrn" data-uses>이번 <input class="in" type="number" name="uses" min="0" max="9999" inputmode="numeric" value="${c?.uses || 0}" aria-label="이번 주기의 지금까지 횟수">회</span></div>
    <button class="btn primary" type="submit">저장</button></form>`);
  showMode();
  if (!c) $('#tdDTitle').focus();
}
const repForm = () => $('#tdRepForm');
const modeOf = f => f.querySelector('[data-act="tdd-mode"][aria-pressed="true"]').dataset.k;
function ruleOf(f) {
  const mode = modeOf(f);
  if (mode === 'none') return { mode };
  if (mode === 'after') { const n = Math.floor(+f.n.value); return n >= 1 && n <= 999 ? { mode, n } : null; }
  if (f.span.checked) { // 기간 안에 한 번
    if (mode === 'week') return +f.wf.value === +f.wt.value ? null : { mode, days: [+f.wf.value], to: +f.wt.value };
    return +f.mf.value === +f.mt.value ? null : { mode, day: +f.mf.value, to: +f.mt.value };
  }
  if (mode === 'month') return { mode, day: +f.dom.value };
  const days = [...f.querySelectorAll('[data-act="tdd-wd"][aria-pressed="true"]')].map(b => +b.dataset.d);
  return days.length ? { mode, days } : null;
}
function showMode() { const f = repForm(), m = modeOf(f); const wm = m === 'week' || m === 'month'; f.querySelector('[data-spanck]').hidden = !wm; for (const x of f.querySelectorAll('.tdrm')) x.hidden = x.dataset.m !== m || (wm && ('span' in x.dataset) !== f.span.checked); f.querySelector('[data-day]').hidden = m === 'none'; f.querySelector('[data-uses]').hidden = !f.count.checked; }
// 요일·날짜를 바꾸면 거기에 맞는 가장 가까운 날로
function fitDay() {
  const f = repForm(), r = ruleOf(f), today = S.workToday();
  if (r?.mode === 'none') { if (f.from && !f.from.value) f.from.value = today; } // 기록만은 세기 시작할 날이 있어야 한다
  else if (r?.mode === 'after') { if (f.from?.value) { const d = S.addDays(f.from.value, r.n); f.day.value = d > today ? d : today; } }
  else if (S.isSpan(r)) { // 이미 있는 항목이면 이번 차례를 유지하는 쪽으로
    const c = f.dataset.cid ? S.checkById(doc(), f.dataset.cid) : null, due = c?.rep?.due;
    f.day.value = S.spanFirst(r, due && due > today ? due : today);
  }
  else if (r) f.day.value = S.repFirst(r, today);
}
dlg.addEventListener('click', e => {
  const b = e.target.closest('[data-act^="tdd-"]');
  if (!b || b.disabled) return;
  const f = b.closest('form');
  switch (b.dataset.act) {
    case 'tdd-week': { const r = weekRange(b.dataset.k); f.from.value = r.from; f.to.value = r.to; markWeek(); break; }
    case 'tdd-n': f.n.value = b.dataset.n; fitDay(); break;
    case 'tdd-wd': b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); fitDay(); break;
    case 'tdd-mode':
      for (const x of f.querySelectorAll('[data-act="tdd-mode"]')) x.setAttribute('aria-pressed', String(x === b));
      showMode(); fitDay(); break;
  }
});
dlg.addEventListener('change', e => {
  if (['dom', 'n', 'from', 'wf', 'wt', 'mf', 'mt'].includes(e.target.name) && repForm()) fitDay();
  if (e.target.name === 'count' && repForm()) showMode();
  if (e.target.name === 'span' && repForm()) { showMode(); fitDay(); }
  const f = e.target.form;
  if (f?.id !== 'tdWinForm' || e.target.type !== 'date') return;
  // 시작일을 종료일 뒤로 옮기면 종료일도 같이
  if (e.target.name === 'from' && f.to.value < f.from.value) f.to.value = f.from.value;
  markWeek();
});
dlg.addEventListener('submit', e => {
  const f = e.target;
  if (f.id !== 'tdWinForm' && f.id !== 'tdRepForm') return;
  e.preventDefault();
  const p = pick.tdDTitle;
  if (p.sug.length) { pickTask($('#tdDTitle'), p.sug[p.idx].t.id); return; }
  const title = f.title.value.replace(/(^|\s)#\S*$/, '').trim();
  if (!title) { toast('할 일을 적어 주세요'); return; }
  const isWin = f.id === 'tdWinForm', rule = isWin ? null : ruleOf(f);
  if (isWin && f.to.value < f.from.value) { toast('종료일이 시작일보다 빠릅니다'); return; }
  if (!isWin && !rule) { toast(f.span.checked && modeOf(f) !== 'after' ? '시작과 끝을 다르게 고르세요' : modeOf(f) === 'week' ? '요일을 하나 이상 고르세요' : '간격은 1~999일로 적어 주세요'); return; }
  if (!isWin && f.from?.value > S.workToday()) { toast('마지막으로 한 날은 오늘까지만 고를 수 있습니다'); return; }
  if (!isWin && rule.mode === 'none' && f.from && !f.from.value) { toast('마지막으로 한 날을 고르세요'); return; }
  const task_id = p.taskId && taskById(p.taskId) ? p.taskId : null;
  let c = f.dataset.cid ? S.checkById(doc(), f.dataset.cid) : null;
  const from = c ? c.task_id : null;
  if (f.dataset.cid && (!c || c.done_at)) { dlg.close(); return; } // 창을 연 사이 다른 기기에서 끝내거나 지운 항목
  if (!c) c = S.createCheck(doc(), { title, task_id, space: ui.space });
  Object.assign(c, { title, task_id, updated_at: now() });
  if (isWin) {
    c.win = { from: f.from.value, to: f.to.value };
    c.win_today = false; c.keep = false;
    if (c.win.from > S.workToday()) ui.soonOpen = true;
  } else {
    if (f.count.checked) { rule.count = true; c.uses = Math.max(0, Math.floor(+f.uses.value) || 0); } else delete c.uses;
    const last = f.from ? f.from.value : c.rep?.from;
    if (last) rule.from = last;
    S.setRep(doc(), c, rule, rule.mode === 'none' ? null : f.day.value);
    if (c.keep && c.day) toast(`${mdw(S.repRise(doc(), c))}에 오늘 할 일로 올라옵니다`);
  }
  // 새 항목이거나 연결 Task가 바뀌었을 때만 줄을 만든다 (기간만 고칠 때는 그대로)
  if (task_id !== from) { const msg = syncLink(c, from); if (msg && isWin) toast(msg); }
  touchAll([renameStepFromCheck(c)].filter(Boolean));
  persist(); dlg.close(); refresh();
});
dlg.addEventListener('input', e => { if (e.target.id === 'tdLinkQ') $('#tdLinkSug').innerHTML = linkSugHtml(e.target.value); });
dlg.addEventListener('keydown', e => { if (e.target.id === 'tdLinkQ' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('#tdLinkSug .sug')?.click(); } });
dlg.addEventListener('submit', e => {
  const f = e.target;
  if (f.id !== 'tdKeepForm' && f.id !== 'tdEditForm') return;
  e.preventDefault();
  const c = S.checkById(doc(), f.dataset.cid);
  if (!c) { dlg.close(); return; }
  const fd = new FormData(f);
  if (f.id === 'tdKeepForm') {
    const day = String(fd.get('day') || '');
    if (!day || day <= S.workToday()) { toast('내일 이후 날짜를 고르세요'); return; }
    S.postponeCheck(c, day); toast(`${md(day)}에 다시 꺼냅니다`);
  } else {
    const title = String(fd.get('title') || '').trim().slice(0, 200);
    if (!title) return;
    c.title = title; c.updated_at = now();
    touchAll([renameStepFromCheck(c)].filter(Boolean));
  }
  persist(); dlg.close(); refresh();
});

// ---------- 주기 관리: 지난 기록 (v2.8.21) ----------
function repHistDialog(c) {
  const s = S.repStats(doc(), c), today = S.workToday(), cnt = c.rep.count || s.cycles.some(r => r.uses !== null);
  const row = r => `<li data-rid="${r.c.id}"><input class="in" type="date" name="d" max="${today}" value="${r.c.done_day}" aria-label="한 날" required>
      ${cnt ? `<span class="tdrn"><input class="in" type="number" name="u" min="0" max="9999" inputmode="numeric" value="${r.uses ?? ''}" placeholder="-" aria-label="횟수">회</span>` : ''}
      <span class="tdwr">${r.days !== null ? `${r.days}일` : ''}</span>
      <button type="button" class="icbtn xs" data-act="td-rec-del" data-id="${r.c.id}" aria-label="${md(r.c.done_day)} 기록 삭제" title="기록 삭제">${ic('trash')}</button></li>`;
  openDlg('tdhist', c.title, `<form id="tdHistForm" data-cid="${c.id}" class="dlg-b" style="padding:0" autocomplete="off">
    <p class="tdhs"><b>${s.days !== null ? `${s.days + 1}일째` : '아직 기록 없음'}${c.rep.count ? ` · ${c.uses || 0}회` : ''}</b>${avgText(s) ? `<span>${avgText(s)}</span>` : ''}</p>
    ${s.cycles.length ? `<ul class="tdrecs">${[...s.cycles].reverse().map(row).join('')}</ul>` : '<p class="hint">완료하거나 교체하면 여기에 날짜와 기간이 쌓입니다.</p>'}
    ${c.rep.from ? `<label class="tdrd">처음 센 날<input class="in" type="date" name="from" max="${today}" value="${c.rep.from}" required></label>` : ''}
    ${s.cycles.length ? `<p class="hint">기록을 지우면 그 ${cnt ? '기간과 횟수는' : '기간은'} 다음 기록에 합쳐집니다.${cnt ? ' 횟수를 비우면 평균에서 뺍니다.' : ''}</p>` : ''}
    ${s.cycles.length || c.rep.from ? '<button class="btn primary" type="submit">저장</button>' : ''}</form>`);
}
// 기록이 바뀌어 마지막으로 한 날이 달라지면, "완료일부터 N일"의 다음 날짜도 같이 옮긴다
function editRecords(c, fn) {
  const before = S.repStats(doc(), c).start;
  fn();
  const after = S.repStats(doc(), c).start;
  if (c.rep.mode === 'after' && c.keep && before && after && before !== after && c.day === S.addDays(before, c.rep.n)) {
    c.rep.due = S.addDays(after, c.rep.n);
    S.placeCheck(doc(), c, c.rep.due);
  }
  c.updated_at = now();
  persist(); refresh();
}
dlg.addEventListener('submit', e => {
  const f = e.target;
  if (f.id !== 'tdHistForm') return;
  e.preventDefault();
  const c = S.checkById(doc(), f.dataset.cid), today = S.workToday();
  if (!c || c.done_at) { dlg.close(); return; }
  const rows = [...f.querySelectorAll('[data-rid]')].map(li => ({ x: S.checkById(doc(), li.dataset.rid), d: li.querySelector('[name=d]').value, u: li.querySelector('[name=u]') })).filter(r => r.x);
  const from = f.querySelector('[name=from]')?.value;
  if (rows.some(r => !r.d || r.d > today) || from > today) { toast('날짜는 오늘까지만 고를 수 있습니다'); return; }
  if (from && rows.some(r => r.d < from)) { toast('처음 센 날이 기록보다 늦습니다'); return; }
  editRecords(c, () => {
    for (const { x, d, u } of rows) {
      const v = !u || u.value === '' ? null : Math.max(0, Math.floor(+u.value) || 0);
      if (x.done_day === d && (!u || v === (Number.isFinite(x.uses) ? x.uses : null))) continue;
      x.done_day = d; x.updated_at = now();
      if (u) { if (v === null) delete x.uses; else x.uses = v; }
    }
    if (from) c.rep.from = from;
  });
  dlg.close(); toast('기록을 고쳤습니다');
});

// 기간 안에 → 오늘 목록. 기한 표시는 따라온다
function pull(c) {
  S.unkeepCheck(doc(), c); c.win_today = true;
  persist(); refresh(); toast('오늘 목록에 넣었습니다');
}
// 모든 항목에 아이콘을 단다 (v2.8.28). 아이콘 없는 줄은 묶음 이름뿐이라 분류와 기능이 구분된다
function itemMenu(anchor, c) {
  const t = c.task_id ? taskById(c.task_id) : null;
  const items = [];
  const tmr = S.addDays(S.workToday(), 1);
  const keepTo = day => () => { S.postponeCheck(c, day); persist(); refresh(); toast(day ? `${md(day)}에 다시 꺼냅니다` : 'Keep에 보관했습니다'); };
  if (S.isWinCheck(c)) {
    items.push({ label: '오늘 하기', icon: ic('today'), onPick: () => pull(c) });
    items.push({ label: '기간 바꾸기…', icon: ic('range'), onPick: () => winDialog(c) });
    items.push({ head: true, label: '항목' });
  } else if (!c.done_at && c.win) {
    items.push({ label: '기간 안에로 되돌리기', icon: ic('back'), onPick: () => { c.win_today = false; c.updated_at = now(); persist(); refresh(); } });
    items.push({ label: '기간 바꾸기…', icon: ic('range'), onPick: () => winDialog(c) });
    items.push({ head: true, label: '항목' });
  } else if (!c.done_at) {
    if (c.rep) {
      items.push({ head: true, label: `주기 · ${ruleText(c.rep)}` });
      items.push({ label: '지난 기록…', icon: ic('hist'), onPick: () => repHistDialog(c) });
      if (c.rep.mode !== 'none') items.push({ label: '이번은 건너뛰기', icon: ic('skip'), onPick: () => { S.skipRep(c); persist(); toast(`다음은 ${mdw(S.repRise(doc(), c))}입니다`); refresh(); } });
      items.push({ label: '주기 바꾸기…', icon: ic('rep'), onPick: () => repDialog(c) });
    }
    if (c.rep?.mode !== 'none') {
      items.push({ head: true, label: 'Keep (나중으로)' });
      items.push({ label: '내일', sub: md(tmr), icon: ic('next'), onPick: keepTo(tmr) });
      items.push({ label: '날짜 지정…', icon: ic('cal'), onPick: () => keepDialog(c) });
    }
    if (!c.rep) items.push({ label: '날짜 없이 보관', icon: ic('box'), onPick: keepTo(null) });
    if (c.keep && c.rep?.mode !== 'none') items.push({ label: '오늘로 꺼내기', icon: ic('today'), onPick: () => { S.unkeepCheck(doc(), c); persist(); refresh(); } });
    items.push({ head: true, label: '항목' });
  }
  if (!c.done_at && !c.rep && !c.win) {
    items.push({ label: '기간 안에로…', icon: ic('range'), onPick: () => winDialog(c) });
    items.push({ label: '주기 관리로…', icon: ic('rep'), onPick: () => repDialog(c) });
  }
  const to = S.spaceOf(c) === 'home' ? 'work' : 'home', toName = to === 'home' ? 'Home' : 'Work';
  items.push({ label: `${toName}${to === 'home' ? '으로' : '로'} 옮기기`, icon: ic(to), onPick: () => {
    if (to === 'home') c.space = 'home'; else delete c.space;
    c.updated_at = now(); persist(); refresh(); toast(`${toName}${to === 'home' ? '으로' : '로'} 옮겼습니다`);
  } });
  items.push({ label: '이름 고치기', icon: ic('edit'), onPick: () => editDialog(c) });
  items.push({ label: t ? 'Task 바꾸기…' : 'Task 연결…', icon: ic('link'), onPick: () => linkDialog(c) });
  if (c.task_id) items.push({ label: 'Task 연결 해제', icon: ic('unlink'), onPick: () => { const msg = setTask(c, null); persist(); refresh(); if (msg) toast(msg); } });
  items.push({ label: c.rep && !c.done_at ? '주기 관리 끝내기 (삭제)' : '삭제', icon: ic('trash'), onPick: () => {
    c.deleted_at = now(); c.updated_at = c.deleted_at; persist(); refresh();
    toast('삭제했습니다', { act: 'td-restore', id: c.id, label: '실행 취소' });
  } });
  openMenu(anchor, items);
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="td-"]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  const c = el.dataset.cid ? S.checkById(doc(), el.dataset.cid) : null;
  switch (act) {
    case 'td-done': if (c) setDone(c, true); break;
    case 'td-undone': if (c) setDone(c, false); break;
    case 'td-top': if (c) { S.checkToTop(doc(), c); persist(); refresh(); $('#tdList .td .tdck')?.focus(); } break;
    case 'td-wait': { const w = c && waitStepOf(c); if (w) waitDialog(w.t, w.s); break; }
    case 'td-menu': if (c) itemMenu(el, c); break;
    case 'td-unkeep': if (c) { S.unkeepCheck(doc(), c); persist(); refresh(); } break;
    case 'td-sec': { const k = el.dataset.k + 'Open'; ui[k] = !ui[k]; refresh(); $(`[data-act="td-sec"][data-k="${el.dataset.k}"]`)?.focus(); break; }
    case 'td-space': ui.space = el.dataset.k; refresh(); break;
    case 'td-win-new': winDialog(null); break;
    case 'td-rep-new': ui[`rep${ui.space}Open`] = true; refresh(); repDialog(null); break;
    case 'td-rep-hist': if (c) repHistDialog(c); break;
    case 'td-use': if (c) { c.uses = (c.uses || 0) + 1; c.updated_at = now(); persist(); refresh(); toast(`${c.title} · ${c.uses}회`, { act: 'td-use-undo', id: c.id, label: '실행 취소' }); $(`.td.rep[data-cid="${c.id}"] [data-act="td-use"]`)?.focus(); } break;
    case 'td-use-undo': {
      const x = S.checkById(doc(), el.dataset.id);
      if (x && x.uses > 0) { x.uses--; x.updated_at = now(); persist(); refresh(); }
      $('#toast').hidden = true;
      break;
    }
    case 'td-rep-undo': {
      const x = S.checkById(doc(), el.dataset.id);
      if (x?.done_at) setDone(x, false);
      $('#toast').hidden = true;
      break;
    }
    case 'td-rec-del': {
      const x = S.checkById(doc(), $('#tdHistForm').dataset.cid);
      if (x) { editRecords(x, () => S.removeRepRecord(doc(), x, el.dataset.id)); repHistDialog(x); toast('기록을 지웠습니다'); }
      break;
    }
    case 'td-pull': if (c) pull(c); break;
    case 'td-pick': e.preventDefault(); pickTask($(el.closest('#tdDSug') ? '#tdDTitle' : '#tdInput'), el.dataset.id); break;
    case 'td-unlink-new': {
      const id = el.dataset.for === 'tdDLink' ? 'tdDTitle' : 'tdInput';
      pick[id].taskId = null; $('#' + el.dataset.for).innerHTML = ''; $('#' + id).focus();
      break;
    }
    case 'td-link-pick': {
      const x = S.checkById(doc(), $('#tdLinkDlg')?.dataset.cid);
      const msg = x ? setTask(x, el.dataset.id) : '';
      if (x) { persist(); refresh(); }
      dlg.close();
      if (msg) toast(msg);
      break;
    }
    case 'td-restore': {
      const x = doc().checks.find(k => k.id === el.dataset.id);
      if (x) { x.deleted_at = null; x.updated_at = now(); persist(); refresh(); }
      $('#toast').hidden = true;
      break;
    }
  }
});

// ---------- 끌어서 순서 변경 (마우스·터치 공통, 손잡이로) ----------
document.addEventListener('pointerdown', e => {
  const grip = e.target.closest('#tdList [data-grip]');
  if (!grip || e.button > 0) return;
  e.preventDefault();
  const li = grip.closest('.td'), list = li.parentElement, scroller = $('#page');
  dragging = true;
  li.classList.add('drag');
  // 행을 옮기면 포인터 캡처가 풀리므로 document에서 받는다
  let lastY = e.clientY, raf = 0;
  const startIds = [...list.children].map(x => x.dataset.cid).join();
  const place = y => {
    for (const sib of list.children) {
      if (sib === li) continue;
      const r = sib.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      if (y < mid && sib.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_FOLLOWING) { list.insertBefore(li, sib); return; }
      if (y > mid && sib.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_PRECEDING) { list.insertBefore(li, sib.nextSibling); }
    }
  };
  // 화면 가장자리에 가까우면 스크롤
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
    const ids = [...list.children].map(x => x.dataset.cid);
    if (ids.join() !== startIds) { S.reorderChecks(doc(), ids); persist(); }
    refresh();
  };
  document.addEventListener('pointermove', move, { passive: false });
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
});
