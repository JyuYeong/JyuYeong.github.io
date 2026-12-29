// 작업 이력: 상세 패널 타임라인 + 입력·수정 시트
import * as S from './store.js';
import { st, liveTasks, taskById } from './state.js';
import { $, esc, ic, stIcon, openDlg, dlg, dlgIs, toast } from './util.js';
import { renderMd, plainMd } from './md.js';
import { msBadgeHtml, msTarget, msLogChoices, msLinks } from './ms.js';
import { lgNsHtml, refreshLgNs, resetLgNs } from './ns.js';
import { refreshLgSlips } from './slips.js';

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const kstTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// 작성·수정 시각: 타임라인에는 보이지 않고(본문에 적은 시각과 헷갈리지 않도록) 툴팁과 수정 화면에서만 보인다
const stampText = l => {
  const f = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${S.kstDateOf(iso).slice(5).replace('-', '/')} ${kstTime.format(d)}`; };
  const edited = l.updated_at && l.created_at && (new Date(l.updated_at) - new Date(l.created_at) > 60000);
  return `작성 ${f(l.created_at)}${edited ? ` · 수정 ${f(l.updated_at)}` : ''}`;
};
export const dayLabel = d => {
  const [y, m, dd] = d.split('-');
  return `${y === S.todayKST().slice(0, 4) ? '' : y + '. '}${+m}/${+dd} (${WD[S.weekdayOf(d)]})`;
};

// 이력에 연결된 라벨·주제 버튼 (누르면 라벨 보기·주제 보기)
const dotOf = l => `<span class="dot" style="background:${l ? esc(l.color) : 'var(--dot)'}"></span>`;
export function scopeBtns(l) {
  const labs = (l.label_ids || []).map(id => S.labelById(st.doc, id)).filter(Boolean);
  const tops = (l.topic_ids || []).map(id => S.topicById(st.doc, id)).filter(Boolean);
  return labs.map(x => `<button type="button" class="sc" data-act="label-view" data-id="${x.id}" title="라벨: ${esc(x.name)}">${dotOf(x)}${esc(x.name)}</button>`).join('')
    + tops.map(g => `<button type="button" class="sc" data-act="topic-view" data-id="${g.id}" title="주제: ${esc(S.labelById(st.doc, g.label_id)?.name || '')} › ${esc(g.name)}">${ic('tag')}${esc(g.name)}</button>`).join('');
}

// ---------- 타임라인 ----------
// 종류 배지 (V8.8: 발생 → 이벤트, 계획 추가). 계획은 완료 표시면 ✓, 목표일이 지났는데 남아 있으면 "지남"
export function kindBadge(l, today = S.todayKST()) {
  const k = S.logKind(l);
  if (k === 'event') return '<span class="kb ev">이벤트</span>';
  if (k !== 'plan') return '';
  if (S.planDone(l)) return '<span class="kb pl done" title="작업으로 기록함">계획 ✓</span>';
  return `<span class="kb pl">계획${l.work_date < today ? ' · 지남' : ''}</span>`;
}
// "작업으로 기록" 버튼 (완료 표시 안 한 계획에만)
export const planDoneBtn = l => (S.isPlan(l) && !S.planDone(l) ? `<button type="button" class="btn xs pldone" data-act="plan-done" data-id="${l.id}">${ic('check')}작업으로 기록</button>` : '');
const tleClass = l => { const k = S.logKind(l); return k === 'event' ? ' ev' : k === 'plan' ? ` pl${S.planDone(l) ? ' done' : ''}` : ''; };
export function relPlan(d, today) {
  const n = S.dayDiff(today, d);
  return n === 0 ? '오늘' : n === 1 ? '내일' : n === 2 ? '모레' : `${+d.slice(5, 7)}/${+d.slice(8)}`;
}
// 타임라인 걸러 보기 (이 기기, 이번 세션만): 'all' | 'work' | 'event' | 'plan'
export const tl = { filter: 'all' };
function tleHtml(l, t) {
  const others = l.task_ids.filter(id => id !== t.id).map(taskById).filter(Boolean);
  const scopes = scopeBtns(l);
  const link = (scopes ? `<span class="lk">${scopes}</span>` : '') + (others.length ? `<span class="lk">${ic('link')}${others.slice(0, 2).map(o => `<button type="button" data-act="open" data-id="${o.id}" title="${esc(o.title)} (${o.id})">${esc(o.title)}</button>`).join('')}${others.length > 2 ? `<span class="more">+${others.length - 2}</span>` : ''}</span>` : '');
  return `<article class="tle${tleClass(l)}" id="log-${l.id}" title="${esc(stampText(l))}">
      <div class="tlm">${kindBadge(l)}${link}<button type="button" class="icbtn xs" data-act="log-menu" data-id="${l.id}" aria-label="이력 메뉴" aria-haspopup="menu">${ic('dots')}</button></div>
      ${msBadgeHtml(l, t.id)}<div class="md">${renderMd(l.body)}</div>${planDoneBtn(l)}</article>`;
}
export function timelineHtml(t) {
  const today = S.todayKST();
  const all = S.logsOfTask(st.logs, t.id);
  const cnt = { work: 0, event: 0, plan: 0 };
  all.forEach(l => { cnt[S.logKind(l)]++; });
  if (tl.filter !== 'all' && !cnt[tl.filter]) tl.filter = 'all';
  // 남은 계획(오늘 이후, 완료 표시 안 함)은 맨 위 "예정" 묶음에 가까운 날부터. 나머지는 날짜 내림차순 타임라인
  const upcoming = all.filter(l => S.isPlan(l) && !S.planDone(l) && l.work_date >= today).sort((a, b) => (a.work_date < b.work_date ? -1 : a.work_date > b.work_date ? 1 : 0));
  const upSet = new Set(upcoming.map(l => l.id));
  const pick = l => tl.filter === 'all' || S.logKind(l) === tl.filter;
  const up = upcoming.filter(pick);
  const logs = all.filter(l => !upSet.has(l.id) && pick(l));
  const seg = cnt.event || cnt.plan ? `<div class="seg xs tlf" role="group" aria-label="이력 걸러 보기">${[['all', '전체'], ['work', `작업 ${cnt.work}`], ...(cnt.event ? [['event', `이벤트 ${cnt.event}`]] : []), ...(cnt.plan ? [['plan', `계획 ${cnt.plan}`]] : [])].map(([v, l]) => `<button type="button" data-act="tl-filter" data-v="${v}" aria-pressed="${tl.filter === v}">${l}</button>`).join('')}</div>` : '';
  const head = `<div class="shrow"><span class="sh0">작업 이력${all.length ? ` <span class="n">${all.length}</span>` : ''}</span><button type="button" class="btn xs" data-act="log-new">${ic('plus')}이력 추가</button></div>${seg}`;
  if (!all.length) return `${head}<p class="hint">아직 이력이 없습니다. 내가 한 일은 "작업", 이 Task와 관련해 일어난 일(장애 발생, 고객 요청 등)은 "이벤트", 앞으로 할 일은 "계획"(목표일)으로 남기세요. 작업만 날짜별 체크에 표시됩니다.</p>`;
  if (!logs.length && !up.length) return `${head}<p class="hint">해당하는 이력이 없습니다.</p>`;
  let upHtml = '';
  if (up.length) {
    let cur = '';
    for (const l of up) {
      if (l.work_date !== cur) { cur = l.work_date; upHtml += `<div class="tld pl" data-date="${cur}"><span>${dayLabel(cur)}</span><em class="plr">${relPlan(cur, today)} 예정</em></div>`; }
      upHtml += tleHtml(l, t);
    }
    upHtml = `<div class="tlup"><div class="tluph">예정 <span class="n">${up.length}</span></div><div class="tl">${upHtml}</div></div>`;
  }
  let html = '', cur = '';
  for (const l of logs) {
    if (l.work_date !== cur) {
      cur = l.work_date;
      const over = S.dueOf(t) && cur > S.dueOf(t) ? `<em class="ov">마감 +${S.dayDiff(S.dueOf(t), cur)}일</em>` : '';
      html += `<div class="tld" data-date="${cur}"><span>${dayLabel(cur)}</span>${over}</div>`;
    }
    html += tleHtml(l, t);
  }
  return `${head}${upHtml}${html ? `<div class="tl">${html}</div>` : ''}`;
}

// 이력이 있는 날짜(또는 특정 이력)로 이동해 잠깐 강조
export function scrollToLog({ date, id }) {
  const el = id ? $(`#log-${id}`) : $(`#panel .tld[data-date="${date}"]`);
  if (!el) return false;
  el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const target = id ? el : el.nextElementSibling;
  target?.classList.add('flash');
  setTimeout(() => target?.classList.remove('flash'), 1600);
  return true;
}

// ---------- 입력·수정 시트 ----------
export const composer = { editId: null, taskIds: [], labelIds: [], topicIds: [], preview: false, query: '', kind: 'work', slipIds: [], planId: null, flow: null, ms: null, msMode: 'new', msLog: null };
export const linkTotal = () => composer.taskIds.length + composer.labelIds.length + composer.topicIds.length;
const topicName = g => `${S.labelById(st.doc, g.label_id)?.name || ''} › ${g.name}`;

function linkedChipsHtml() {
  const x = linkTotal() > 1;
  const un = (type, id, name) => (x ? `<button type="button" data-act="lg-unlink" data-type="${type}" data-id="${id}" aria-label="${esc(name)} 연결 해제">${ic('x')}</button>` : '');
  return composer.labelIds.map(id => S.labelById(st.doc, id)).filter(Boolean).map(l => `<span class="lkc sc">${dotOf(l)}<span class="t"><small>라벨</small>${esc(l.name)}</span>${un('label', l.id, l.name)}</span>`).join('')
    + composer.topicIds.map(id => S.topicById(st.doc, id)).filter(Boolean).map(g => `<span class="lkc sc">${ic('tag')}<span class="t"><small>주제</small>${esc(topicName(g))}</span>${un('topic', g.id, g.name)}</span>`).join('')
    + composer.taskIds.map(taskById).filter(Boolean).map(t => `<span class="lkc">${stIcon(S.displayStatus(t))}<span class="t">${esc(t.title)}</span>${composer.ms?.tid === t.id ? '' : un('task', t.id, t.title)}</span>`).join('');
}
// 연결할 Task 찾기: 검색어를 띄어 쓴 단어마다 나눠, 모든 단어가 어딘가에 들어 있으면 찾는다 (순서·위치 무관, 공백·대소문자 무시, 한글 초성 가능)
// 찾는 곳: 제목, Task ID, 메모, 라벨, 주제, 이력 본문. 제목에서 찾은 것을 먼저 보여 준다
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const CHO_SET = new Set([...CHO]);
const norm = x => String(x ?? '').normalize('NFC').toLowerCase().replace(/[\s\-_.]+/g, '');
const cho = x => [...norm(x)].map(ch => { const c = ch.charCodeAt(0); return c >= 0xAC00 && c <= 0xD7A3 ? CHO[Math.floor((c - 0xAC00) / 588)] : ch; }).join('');
const hit = (t, text) => !!text && (norm(text).includes(t) || ([...t].every(ch => CHO_SET.has(ch)) && cho(text).includes(t)));
export function findTasks(query, exclude = composer.taskIds) {
  const terms = String(query || '').normalize('NFC').trim().split(/\s+/).map(norm).filter(Boolean);
  if (!terms.length) return [];
  const out = [];
  for (const t of liveTasks()) {
    if (exclude.includes(t.id)) continue;
    const title = [t.title, t.id];
    const other = [t.memo, ...S.taskLabels(st.doc, t).map(l => l.name), ...S.taskTopics(st.doc, t).map(g => g.name), ...S.logsOfTask(st.logs, t.id).map(l => l.body)];
    let score = 0, ok = true;
    for (const term of terms) {
      if (title.some(x => hit(term, x))) continue;
      if (other.some(x => hit(term, x))) { score += 1; continue; }
      ok = false; break;
    }
    if (ok) out.push({ t, score, where: score ? '메모·라벨·주제·이력에서 찾음' : '' });
  }
  return out.sort((a, b) => a.score - b.score || (S.isFin(a.t) !== S.isFin(b.t) ? (S.isFin(a.t) ? 1 : -1) : S.compareDefault(a.t, b.t)));
}
// 라벨·주제 찾기: 이름(주제는 "라벨 주제"로)·메모에 모든 단어가 들어 있으면. 보관된 것도 찾는다
export function findScopes(query, ex = { labelIds: composer.labelIds, topicIds: composer.topicIds }) {
  const terms = String(query || '').normalize('NFC').trim().split(/\s+/).map(norm).filter(Boolean);
  if (!terms.length) return [];
  const ok = texts => terms.every(term => texts.some(x => hit(term, x)));
  const out = [];
  for (const l of S.liveLabels(st.doc)) if (!ex.labelIds.includes(l.id) && ok([l.name, l.memo])) out.push({ type: 'label', x: l });
  for (const l of S.liveLabels(st.doc)) for (const g of S.topicsOfLabel(st.doc, l.id, { archived: true })) if (!ex.topicIds.includes(g.id) && ok([g.name, g.memo, `${l.name} ${g.name}`])) out.push({ type: 'topic', x: g });
  return out;
}
function suggestHtml() {
  if (!composer.query.trim()) return '';
  const all = findTasks(composer.query);
  const sc = findScopes(composer.query).slice(0, 5);
  if (!all.length && !sc.length) return '<p class="hint">맞는 라벨·주제·Task가 없습니다. 단어를 줄이거나 다른 단어로 찾아보세요.</p>';
  const list = all.slice(0, 10);
  return sc.map(({ type, x }) => type === 'label'
    ? `<button type="button" class="sug" data-act="lg-link" data-type="label" data-id="${x.id}">${dotOf(x)}<span class="t">${esc(x.name)}${x.archived ? '<small>보관됨</small>' : ''}</span><span class="sub">라벨</span></button>`
    : `<button type="button" class="sug" data-act="lg-link" data-type="topic" data-id="${x.id}">${ic('tag')}<span class="t">${esc(topicName(x))}${x.archived ? '<small>보관됨</small>' : ''}</span><span class="sub">주제</span></button>`).join('')
    + list.map(({ t, where }) => `<button type="button" class="sug" data-act="lg-link" data-id="${t.id}">${stIcon(S.displayStatus(t))}<span class="t">${esc(t.title)}${where ? `<small>${where}</small>` : ''}</span><span class="sub">${t.id}</span></button>`).join('')
    + (all.length > list.length ? `<p class="hint">${all.length}건 중 10건만 표시. 단어를 더 넣어 좁혀 보세요.</p>` : '');
}
export const refreshLinked = () => { const a = $('#lgLinked'); if (a) a.innerHTML = linkedChipsHtml(); const b = $('#lgSug'); if (b) b.innerHTML = suggestHtml(); refreshDateNote(); refreshLgNs(composer.taskIds); fitLogBody(); };
export const refreshSuggest = () => { const b = $('#lgSug'); if (b) b.innerHTML = suggestHtml(); };

// 작업일이 연결된 Task 중 어느 것의 마감보다 늦으면 안내
export function refreshDateNote() {
  const inp = $('#lgDate'), note = $('#lgDateNote');
  if (!inp || !note) return;
  const d = inp.value;
  refreshLgSlips(composer, d);
  // v2.8.22: 07시 전에는 전날이 기본. 달력의 오늘과 한 번에 바꿀 수 있게
  const dt = $('#lgDayTg'), wd = S.workToday(), cd = S.todayKST();
  dt.hidden = wd === cd || !!composer.editId || composer.kind === 'plan' || (d !== wd && d !== cd);
  if (!dt.hidden) { const to = d === wd ? cd : wd; dt.dataset.d = to; dt.textContent = `${d === wd ? '오늘' : '전날'} ${+to.slice(5, 7)}/${+to.slice(8)}로 바꾸기`; dt.title = '07시 전에는 전날을 기본으로 넣습니다'; }
  if (composer.kind === 'plan') { const n = d ? S.dayDiff(S.todayKST(), d) : -1; note.textContent = n >= 0 ? `카드에 “${relPlan(d, S.todayKST())} 예정”으로 보입니다` : ''; return; }
  const late = composer.taskIds.map(taskById).filter(t => t && S.dueOf(t) && d > S.dueOf(t));
  note.textContent = late.length ? `마감 이후 ${composer.kind === 'event' ? '이벤트' : '작업'}입니다 (${late.map(t => `${t.title} +${S.dayDiff(S.dueOf(t), d)}일`).join(', ')})` : '';
}
export function refreshCount() {
  const ta = $('#lgBody'), c = $('#lgCount');
  if (!ta || !c) return;
  const n = ta.value.length;
  c.textContent = `${n.toLocaleString()}자`;
  c.classList.toggle('warn', n > S.LOG_SOFT_LIMIT);
  c.title = n > S.LOG_SOFT_LIMIT ? '길어졌습니다. 자세한 내용은 Obsidian에 두고 요점만 남기는 것을 권합니다' : '';
}

// target: Task ID 하나, 또는 { taskIds, labelIds, topicIds } (라벨 보기·주제 보기에서 남길 때). 수정이면 이력의 연결을 그대로 쓴다
// opts (V8 쪽지에서): { body, date, slipIds } — 쪽지를 이어 붙인 초안. 저장하면 그 쪽지들을 "정리됨"으로 표시한다
// opts (v2.8.26 마일스톤에서): { ms: { tid, mid } } — 단계 완료. 이력을 새로 쓰거나 이미 쓴 이력을 골라 잇는다
// opts (v2.8.27 흐름에서): { flow: { fid, nid }, kind, date, body } — 저장하면 그 마디를 끝낸다
// opts (V8.8 계획에서): { planId, body } — "작업으로 기록". 작업·오늘 날짜로 열고, 저장하면 그 계획을 완료(✓)로 표시한다
export function openComposer(target, editId = null, opts = {}) {
  const l = editId ? S.logById(st.logs, editId) : null;
  const tg = typeof target === 'string' ? { taskIds: [target] } : (target || {});
  composer.editId = l ? l.id : null;
  composer.taskIds = l ? l.task_ids.filter(id => taskById(id)) : [...(tg.taskIds || [])];
  composer.labelIds = l ? (l.label_ids || []).filter(id => S.labelById(st.doc, id)) : [...(tg.labelIds || [])];
  composer.topicIds = l ? (l.topic_ids || []).filter(id => S.topicById(st.doc, id)) : [...(tg.topicIds || [])];
  composer.preview = false;
  composer.query = '';
  composer.kind = l ? S.logKind(l) : opts.kind || 'work';
  composer.flow = l ? null : opts.flow || null;
  composer.slipPick = new Map(); // v2.8.22: 함께 정리할 쪽지를 직접 켜고 끈 것 (쪽지 ID → 켬)
  composer.slipIds = l ? [] : [...(opts.slipIds || [])];
  composer.planId = l ? null : opts.planId || null;
  const msx = l ? null : msTarget(opts.ms);
  const msc = msx ? msLogChoices(msx.t) : null;
  composer.ms = msx ? opts.ms : null;
  // 오늘 이미 쓴 이력이 있으면 "연결"부터 보여 준다. 그런 이력이 하나뿐이면 골라 둔다
  composer.msMode = msc?.fresh.length ? 'link' : 'new';
  composer.msLog = msc?.fresh.length === 1 ? msc.fresh[0].id : null;
  const today = S.todayKST();
  const nSlip = composer.slipIds.length;
  const date0 = l ? l.work_date : opts.date && opts.date <= today ? opts.date : S.workToday();
  const plan = composer.planId ? S.logById(st.logs, composer.planId) : null;
  // V8.2: PC 쪽지 화면에서는 오른쪽에 붙여 열어 쪽지를 보면서 쓴다
  const dock = st.ui.page.kind === 'slips' && innerWidth >= 1000;
  openDlg('log', l ? '이력 수정' : nSlip ? `이력 추가 · 쪽지 ${nSlip}장` : plan ? '계획 → 작업으로 기록' : msx ? '단계 완료' : composer.flow ? '마디 끝내기 · 이력' : '이력 추가', `<form id="logForm" autocomplete="off">
    ${msx ? msPartHtml(msx, msc.list) : ''}
    <div class="seg xs lgkind" role="group" aria-label="이력 종류">${Object.entries(S.LOG_KINDS).map(([v, lb]) => `<button type="button" data-act="lg-kind" data-v="${v}" aria-pressed="${composer.kind === v}"${(plan && v !== 'work') || ((msx || composer.flow) && v === 'plan') ? ' disabled' : ''}>${lb}</button>`).join('')}</div>
    <div class="lgrow"><label class="fl" for="lgDate" id="lgDateLbl">${DATE_LBL[composer.kind]}</label><input class="in xs" type="date" id="lgDate" name="work_date" value="${date0}" required><button type="button" class="btn xs" id="lgDayTg" data-act="lg-day" hidden></button><span class="lgnote" id="lgDateNote"></span></div>
    <div class="fsec"><span class="fl">연결 대상</span><div class="lktasks" id="lgLinked">${linkedChipsHtml()}</div>
      <input class="in xs" type="search" id="lgSearch" placeholder="라벨·주제·Task 더 연결 (기억나는 단어 아무거나)" aria-label="연결할 라벨·주제·Task 검색"><div class="lgsug" id="lgSug"></div></div>
    ${mdBarHtml()}
    <textarea class="in mdin" id="lgBody" name="body" rows="7" placeholder="${msx ? '비워 두면 “단계 완료”만 남습니다. ' : ''}요점만 짧게. 마크다운 사용 가능 (## 제목, **굵게**, ==하이라이트==, - 글머리)">${l ? esc(l.body) : esc(opts.body ?? (plan ? plan.body : ''))}</textarea>
    <div class="md mdprev" id="lgPrev" hidden></div>
    ${lgNsHtml()}
    <div class="fsec lgsl" id="lgSlRow" hidden></div>
    ${l ? `<p class="hint">${esc(stampText(l))}</p>` : ''}
    ${plan ? `<p class="hint">${esc(dayLabel(plan.work_date))} 계획을 작업으로 남깁니다. 내용을 고쳐 저장하면 이 작업 이력만 남고 원래 계획은 지워집니다.</p>` : ''}
    ${nSlip ? `<p class="hint">쪽지 ${nSlip}장을 이어 붙인 초안입니다. 다듬어서 저장하면 쪽지는 “정리됨”으로 표시됩니다. 가린 부분은 [가림]으로 바꿨습니다.</p>` : ''}
    <p class="hint">이력은 암호화되지 않습니다. 계정·고객사 네트워크 상세 같은 민감 정보는 넣지 마세요. <span class="cnt2" id="lgCount">0자</span></p>
    <div class="btns"><button type="button" class="btn" data-act="close-dlg">취소</button><button type="submit" class="btn primary">${l ? '저장' : msx ? '완료' : composer.flow ? '저장하고 끝내기' : '추가'}</button></div>
  </form>`, { dock });
  setKind(composer.kind, { keepDate: true }); refreshCount();
  resetLgNs(); refreshLgNs(composer.taskIds);
  const ta = $('#lgBody');
  if (msx) setMsMode(composer.msMode);
  if (composer.ms && composer.msMode === 'link') return;
  ta.focus();
  if (nSlip) { ta.setSelectionRange(0, 0); ta.scrollTop = 0; ta.rows = 12; }
  else ta.setSelectionRange(ta.value.length, ta.value.length);
  fitLogBody();
}

// ---------- 마일스톤 단계 완료 (v2.8.26) ----------
// 단계를 완료할 때 이력 창을 그대로 쓴다. 위에 단계 이름과 "이력 새로 쓰기 / 쓴 이력에 연결"
export function openMsComposer(t, m) {
  // 쪽지 옆에 붙여 쓰던 이력이 있으면 덮어쓰지 않는다
  if (dlgIs('log') && $('#lgBody')?.value.trim()) { toast('작성 중인 이력을 먼저 저장하거나 닫으세요'); return; }
  openComposer(t.id, null, { ms: { tid: t.id, mid: m.id } });
}
function msPartHtml({ t, m }, list) {
  const rows = list.map(l => {
    const tx = plainMd(l.body).replace(/\s+/g, ' ').trim(), on = msLinks(l).filter(x => x.tid === t.id).length;
    return `<button type="button" data-act="lgms-pick" data-id="${l.id}" aria-pressed="false"><i class="rd" aria-hidden="true"></i><span class="t"><small>${dayLabel(l.work_date)}${S.logKind(l) === 'event' ? ' · 이벤트' : ''}${on ? ` · 단계 ${on}개 연결됨` : ''}</small><span>${esc(tx.slice(0, 160)) || '(내용 없음)'}</span></span></button>`;
  }).join('');
  return `<p class="msdn msk">${ic('check')}<b>${esc(m.name)}</b></p>
    <div class="seg xs msk" role="group" aria-label="이력 남기는 방법"><button type="button" data-act="lgms-mode" data-v="new">이력 새로 쓰기</button><button type="button" data-act="lgms-mode" data-v="link"${list.length ? '' : ' disabled title="이 Task에 쓴 이력이 없습니다"'}>쓴 이력에 연결</button></div>
    <div class="msk lgmsl" id="lgMsList"><div class="lgpk" role="group" aria-label="연결할 이력">${rows}</div>
      <p class="hint">이력을 새로 만들지 않고, 고른 이력에 이 단계를 완료했다고 표시합니다.<span id="lgMsLose" hidden> 새로 쓰던 내용은 저장되지 않습니다.</span></p></div>`;
}
function syncMsPick() {
  dlg.querySelectorAll('[data-act="lgms-pick"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.id === composer.msLog)));
}
function setMsMode(v) {
  const f = $('#logForm'), link = v === 'link';
  if (!f || !composer.ms) return;
  composer.msMode = link ? 'link' : 'new';
  f.classList.toggle('mslk', link);
  dlg.querySelectorAll('[data-act="lgms-mode"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === composer.msMode)));
  $('#lgMsLose').hidden = !$('#lgBody').value.trim();
  // 완료일: 연결이면 고른 이력의 날짜, 새로 쓰면 오늘
  const picked = link && composer.msLog ? S.logById(st.logs, composer.msLog) : null;
  $('#lgDate').value = picked ? picked.work_date : S.workToday();
  syncMsPick(); refreshDateNote();
  if (!link) fitLogBody();
}
dlg.addEventListener('click', e => {
  const b = e.target.closest('[data-act^="lgms-"]');
  if (!b || b.disabled) return;
  if (b.dataset.act === 'lgms-mode') { if (b.dataset.v !== composer.msMode) { setMsMode(b.dataset.v); if (b.dataset.v === 'new') $('#lgBody').focus(); } return; }
  composer.msLog = b.dataset.id;
  setMsMode('link');
});

// v2.8.10: PC(마우스)에서는 본문 칸이 내용만큼 늘어나다가, 창이 화면 끝에 닿으면 그때부터 칸 안에서 스크롤한다.
// 휴대폰·폴드(터치)는 지금처럼 고정 높이(키보드가 화면을 덮으므로 늘어나면 오히려 불편)
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
export function fitLogBody() {
  const ta = $('#lgBody');
  if (!ta) return;
  if (!finePointer.matches) { ta.classList.remove('grow'); ta.style.height = ''; return; }
  ta.classList.add('grow');
  if (ta.hidden) return;
  const box = ta.closest('dialog'), b = ta.closest('.dlg-b');
  if (!box) return;
  const keep = [box.scrollTop, b ? b.scrollTop : 0, ta.scrollTop];
  const atEnd = ta.selectionEnd === ta.value.length;
  ta.style.height = 'auto';
  const full = ta.scrollHeight + (ta.offsetHeight - ta.clientHeight);
  ta.style.height = `${full}px`;
  // 창(또는 오른쪽에 붙인 창의 본문)이 넘친 만큼만 줄인다. 최소 높이는 CSS min-height가 지킨다
  const over = Math.max(box.scrollHeight - box.clientHeight, b ? b.scrollHeight - b.clientHeight : 0);
  if (over > 0) ta.style.height = `${Math.max(0, full - over)}px`;
  box.scrollTop = keep[0]; if (b) b.scrollTop = keep[1];
  ta.scrollTop = atEnd ? ta.scrollHeight : keep[2];
}
finePointer.addEventListener?.('change', fitLogBody);
addEventListener('resize', fitLogBody);

// 서식 도구 막대 (작업 이력 창·보안메모 창 공용). 지금 열린 창의 textarea.mdin / .mdprev에 적용한다
// v2.8.19: 쪽지 서식 버튼과 같은 아이콘
const MDBAR = [[['h', 'fH', '소주제'], ['b', 'fB', '굵게'], ['hl', 'fHl', '하이라이트']], [['li', 'fUl', '글머리'], ['ol', 'fOl', '번호']], [['q', 'fQ', '인용'], ['code', 'fCode', '코드 (여러 줄을 고르면 코드 블록)']]];
export const mdBarHtml = () => `<div class="mdbar" role="toolbar" aria-label="서식">${MDBAR.map(g => g.map(([k, i, t]) => `<button type="button" data-act="md-${k}" title="${t}" aria-label="${t}">${ic(i)}</button>`).join('')).join('<i class="sep" aria-hidden="true"></i>')}<button type="button" class="pvbtn" data-act="md-preview" aria-pressed="false" title="미리보기" aria-label="미리보기">${ic('eye')}<span>미리보기</span></button></div>`;
// 서식 버튼: 선택 영역을 감싸거나 줄 앞에 기호를 붙인다
export function mdFormat(kind) {
  const ta = dlg.querySelector('textarea.mdin');
  if (!ta) return;
  const { selectionStart: a, selectionEnd: b, value: v } = ta;
  const sel = v.slice(a, b);
  let out, ca, cb;
  if (kind === 'b' || kind === 'hl' || kind === 'code') {
    const multi = kind === 'code' && sel.includes('\n');
    const w = kind === 'b' ? '**' : kind === 'hl' ? '==' : multi ? '```\n' : '`';
    const w2 = multi ? '\n```' : w;
    out = v.slice(0, a) + w + sel + w2 + v.slice(b);
    ca = a + w.length; cb = ca + sel.length;
  } else {
    const prefix = { h: '## ', li: '- ', ol: '1. ', q: '> ' }[kind];
    const ls = v.lastIndexOf('\n', a - 1) + 1;
    const block = v.slice(ls, b);
    const lines = block.split('\n').map(x => (x.startsWith(prefix) ? x.slice(prefix.length) : prefix + x));
    const nb = lines.join('\n');
    out = v.slice(0, ls) + nb + v.slice(b);
    ca = ls; cb = ls + nb.length;
    if (a === b) ca = cb;
  }
  ta.value = out;
  ta.focus();
  ta.setSelectionRange(ca, cb);
  refreshCount();
  if (ta.id === 'lgBody') fitLogBody();
}
const DATE_LBL = { work: '작업일', event: '이벤트 날짜', plan: '목표일' };
// 종류 바꾸기: 날짜 칸 이름과 고를 수 있는 범위(작업·이벤트는 오늘까지, 계획은 오늘부터)를 맞춘다
export function setKind(v, { keepDate = false } = {}) {
  composer.kind = v === 'event' || v === 'plan' ? v : 'work';
  document.querySelectorAll('[data-act="lg-kind"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === composer.kind)));
  const lbl = $('#lgDateLbl'); if (lbl) lbl.textContent = composer.ms ? '완료일' : DATE_LBL[composer.kind];
  const inp = $('#lgDate');
  if (inp) {
    const today = S.todayKST();
    const plan = composer.kind === 'plan';
    // 수정 중인 지난 계획은 그 날짜를 그대로 둘 수 있게 min을 풀어 준다
    const editPast = keepDate && plan && inp.value && inp.value < today;
    if (plan) { inp.removeAttribute('max'); if (editPast) inp.removeAttribute('min'); else inp.min = today; } else { inp.removeAttribute('min'); inp.max = today; }
    if (!keepDate) {
      if (plan && (!inp.value || inp.value <= today)) inp.value = S.addDays(today, 1);
      else if (!plan && inp.value > today) inp.value = S.workToday();
    }
  }
  const f = $('#logForm');
  f?.classList.toggle('ev', composer.kind === 'event');
  f?.classList.toggle('pl', composer.kind === 'plan');
  refreshDateNote();
  fitLogBody();
}
export function togglePreview(btn) {
  const on = btn.getAttribute('aria-pressed') !== 'true';
  if (dlg.querySelector('#logForm')) composer.preview = on;
  const ta = dlg.querySelector('textarea.mdin'), pv = dlg.querySelector('.mdprev');
  if (!ta || !pv) return;
  pv.innerHTML = renderMd(ta.value) || '<p class="hint">내용이 없습니다.</p>';
  pv.hidden = !on; ta.hidden = on;
  btn.setAttribute('aria-pressed', String(on));
  dlg.querySelectorAll('.mdbar [data-act^="md-"]:not(.pvbtn)').forEach(b => { b.disabled = on; });
  if (!on) fitLogBody();
}
