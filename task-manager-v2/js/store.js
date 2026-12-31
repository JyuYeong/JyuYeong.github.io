// v2 데이터 모델 · 규칙 · IndexedDB 저장 (V1: 이 기기에만 저장)
// 문서 구조: { schema, version, updated_at, labels, topics, tasks, views, ticker, settings }
// 모든 항목은 id, created_at, updated_at, deleted_at을 가진다 (삭제는 표시만, 30일 뒤 정리)

const DB_NAME = 'task-manager-v2'; // v1('task-manager')과 같은 출처라 이름을 반드시 다르게 둔다
const STORE = 'kv';
const KEY = 'core';
const LKEY = 'logs';
const SKEY = 'slips'; // V8 쪽지
const DKEY = 'docs'; // v2.8.17 Task 문서
const ID_CHARS = '23456789abcdefghjkmnpqrstuvwxyz';
export const PALETTE = ['#4F7CAC', '#B5651D', '#5E8C61', '#8A5FB0', '#C2547A', '#3E8E8E', '#A38B2D', '#7A7F8C', '#D0743C', '#2F6FD6'];
const URGENCY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };
const PURGE_DAYS = 30;

export const SCHEMA = 'tm2-core';
export const VERSION = 1;
export let storageOk = true;

export const nowIso = () => new Date().toISOString();

// ---------- 날짜 (KST 문자열) ----------
const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function nowKST() {
  const d = new Date();
  return { date: dateFmt.format(d), time: timeFmt.format(d) };
}
export const todayKST = () => nowKST().date;
// v2.8.22 업무일: 07:00에 넘어가는 하루. 자정이 지나도 07시 전이면 전날이다 (밤에 하루를 정리하므로)
// 오늘 할 일(목록·Keep·기간·주기), 작업 이력과 마일스톤 완료일의 기본 날짜에만 쓴다. 마감·지연·D-day·계획은 달력 날짜(todayKST) 그대로
export const workToday = () => dueDay(Date.now());
export const kstDateOf = iso => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? dateFmt.format(d) : null; };
const utc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const dayDiff = (from, to) => Math.round((utc(to) - utc(from)) / 86400000); // to - from (일)
export const addDays = (date, n) => new Date(utc(date) + n * 86400000).toISOString().slice(0, 10);
export const weekdayOf = date => new Date(utc(date)).getUTCDay();
export function rangeDays(from, to) {
  const out = [];
  for (let d = from; d <= to && out.length < 10000; d = addDays(d, 1)) out.push(d);
  return out;
}

// ---------- 상태 ----------
export const isFin = t => t.status === 'done' || t.status === 'canceled';
// 보류 (V7.3, v2.8.31에 "확인 대기"에서 이름 변경. 저장값은 그대로 review): 할 일은 끝났지만 완료로 확정하기 전. 판단일(review_on, 선택)이 되면 "판단할 때"로 목록 맨 위에 올라온다
export const isReview = t => t.status === 'review';
// 보류의 성질: 'confirm'(완료 확인 대기, 기본) | 'paused'(일시 정지 중: 붕 떠 있지만 취소하기도 애매한 건)
export const reviewKind = t => (t.review_kind === 'paused' ? 'paused' : 'confirm');
// 아이콘·표시용 상태: 보류 중 일시 정지는 'paused'
export const iconStatus = (t, now) => { const ds = displayStatus(t, now); return ds === 'review' && reviewKind(t) === 'paused' ? 'paused' : ds; };
export const reviewDue = (t, today = todayKST()) => isReview(t) && !!t.review_on && t.review_on <= today;
// 목록 순서 층: 판단할 때 → 진행 중·대기 → 보류 → 완료·취소
export const statusTier = (t, today = todayKST()) => (isFin(t) ? 3 : isReview(t) ? (reviewDue(t, today) ? 0 : 2) : 1);
export function compareTier(a, b) {
  const today = todayKST(), x = statusTier(a, today), y = statusTier(b, today);
  if (x !== y) return x - y;
  if (x === 0 || x === 2) { const p = a.review_on || '9999', q = b.review_on || '9999'; if (p !== q) return p < q ? -1 : 1; }
  return 0;
}
// 예약 (v2.8.12): 시작일 하루에 시작~종료 시간으로 잡힌 일정. 마감일은 따로 두지 않고(null) 시작일이 곧 마감일이다
// - 판정은 날짜로만 한다: 종료 시간이 지나도 그날이 끝나기 전까지는 "오늘 마감"
// - 예전 마감 시각(due_time)은 더 쓰지 않는다 (값이 남아 있어도 표시·판정에 쓰지 않음)
export const isReserved = t => !!t.reserve;
export const dueOf = t => (t.reserve ? t.start_date : t.due_date) || null;
export const reserveTime = t => (t.reserve && (t.start_time || t.end_time) ? `${t.start_time || ''}~${t.end_time || ''}` : '');
export function isDelayed(t, now = nowKST()) {
  const due = dueOf(t);
  if (isFin(t) || isReview(t) || !due) return false;
  return due < now.date;
}
export const displayStatus = (t, now) => (isDelayed(t, now) ? 'delayed' : t.status);

export function compareDefault(a, b) {
  const tier = compareTier(a, b);
  if (tier) return tier;
  const da = dueOf(a), db = dueOf(b);
  if (da !== db) {
    if (!da) return 1;
    if (!db) return -1;
    return da < db ? -1 : 1;
  }
  const ta = a.reserve ? a.start_time || '' : '', tb = b.reserve ? b.start_time || '' : '';
  if (ta !== tb) {
    if (!ta) return -1; // 시간 없는 것이 먼저, 예약은 시작 시간 순
    if (!tb) return 1;
    return ta < tb ? -1 : 1;
  }
  const u = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
  if (u) return u;
  return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
}

// ---------- ID ----------
function uniqueId(prefix, list) {
  const used = new Set(list.map(x => x.id));
  let id;
  do { id = prefix + Array.from(crypto.getRandomValues(new Uint8Array(5)), b => ID_CHARS[b % ID_CHARS.length]).join(''); } while (used.has(id));
  return id;
}
const stamp = (o, ts = nowIso()) => { o.updated_at = ts; return o; };
const live = arr => (arr || []).filter(x => !x.deleted_at);

export function emptyDoc() {
  return { schema: SCHEMA, version: VERSION, updated_at: nowIso(), labels: [], topics: [], tasks: [], views: [], ticker: [], settings: [], checks: [], flows: [] };
}

// ---------- 라벨 ----------
const ordOf = x => (Number.isFinite(x.order) ? x.order : 1e9);
export const compareLabels = (a, b) => ordOf(a) - ordOf(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const liveLabels = doc => live(doc.labels).sort(compareLabels);
export const labelById = (doc, id) => doc.labels.find(l => l.id === id && !l.deleted_at) || null;

export function addLabel(doc, name) {
  name = String(name || '').trim().slice(0, 40);
  if (!name) return { error: '라벨 이름을 입력하세요' };
  const dup = live(doc.labels).find(l => l.name.toLowerCase() === name.toLowerCase());
  if (dup) return { label: dup, existed: true };
  const ts = nowIso();
  const order = doc.labels.reduce((m, l) => (Number.isFinite(l.order) ? Math.max(m, l.order) : m), -1) + 1;
  const l = { id: uniqueId('B-', doc.labels), name, color: PALETTE[live(doc.labels).length % PALETTE.length], order, archived: false, memo: '', created_at: ts, updated_at: ts, deleted_at: null };
  doc.labels.push(l);
  return { label: l };
}
export function moveLabel(doc, id, dir) {
  const list = liveLabels(doc);
  const i = list.findIndex(l => l.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return false;
  [list[i], list[j]] = [list[j], list[i]];
  const ts = nowIso();
  list.forEach((l, n) => { if (l.order !== n) { l.order = n; l.updated_at = ts; } });
  return true;
}
// 라벨 삭제: 라벨과 그 주제를 지우고 Task에서 떼어 낸다. { topics, tasks } 개수를 돌려준다
export function labelUsage(doc, id) {
  const topics = live(doc.topics).filter(g => g.label_id === id);
  const tasks = live(doc.tasks).filter(t => t.label_ids.includes(id));
  return { topics, tasks };
}
export function deleteLabel(doc, l) {
  const ts = nowIso();
  const { topics, tasks } = labelUsage(doc, l.id);
  const gids = new Set(topics.map(g => g.id));
  for (const g of topics) { g.deleted_at = ts; g.updated_at = ts; }
  for (const t of tasks) {
    t.label_ids = t.label_ids.filter(x => x !== l.id);
    t.topic_ids = t.topic_ids.filter(x => !gids.has(x));
    t.updated_at = ts;
  }
  for (const f of live(doc.flows)) if (f.label_id === l.id) { f.label_id = null; f.updated_at = ts; } // v2.8.27 흐름은 남기고 라벨만 뗀다
  l.deleted_at = ts; l.updated_at = ts;
  return { topics: topics.length, tasks: tasks.length };
}

// ---------- 주제 (라벨 하위) ----------
export const compareTopics = (a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' });
export const topicById = (doc, id) => doc.topics.find(g => g.id === id && !g.deleted_at) || null;
export function topicsOfLabel(doc, labelId, { archived = false } = {}) {
  return live(doc.topics).filter(g => g.label_id === labelId && (archived || !g.archived)).sort(compareTopics);
}
export function addTopic(doc, labelId, name, memo = '') {
  name = String(name || '').trim().slice(0, 60);
  if (!name) return { error: '주제 이름을 입력하세요' };
  if (!labelById(doc, labelId)) return { error: '라벨을 먼저 고르세요' };
  const dup = topicsOfLabel(doc, labelId, { archived: true }).find(g => g.name.toLowerCase() === name.toLowerCase());
  if (dup) return { topic: dup, existed: true };
  const ts = nowIso();
  const g = { id: uniqueId('G-', doc.topics), label_id: labelId, name, memo: String(memo || '').trim().slice(0, 200), archived: false, created_at: ts, updated_at: ts, deleted_at: null };
  doc.topics.push(g);
  return { topic: g };
}
export function deleteTopic(doc, g) {
  const ts = nowIso();
  g.deleted_at = ts; g.updated_at = ts;
  let n = 0;
  for (const t of live(doc.tasks)) if (t.topic_ids.includes(g.id)) { t.topic_ids = t.topic_ids.filter(x => x !== g.id); t.updated_at = ts; n++; }
  return n;
}

// ---------- Task ----------
export function createTask(doc, fields = {}) {
  const ts = nowIso();
  const t = {
    id: uniqueId('T-', doc.tasks),
    title: '', memo: '',
    label_ids: [], topic_ids: [],
    status: 'todo', urgency: 'medium',
    start_date: todayKST(), due_date: null, due_time: null,
    reserve: false, start_time: null, end_time: null, // v2.8.12 예약: 시작일 하루, 시작~종료 시간
    blocked_by: null, review_on: null, review_kind: null,
    day_check: false, marked_days: [],
    milestones: [], // V5.6: [{ id, name, done: 'YYYY-MM-DD'|null, added, log_id, passed?: 'YYYY-MM-DD'|null }] (passed는 v2.8.25). 이력 쪽에는 ms: [{ tid, mid, name }] (v2.8.26)
    due_history: [], // V5.8: 마감 변경 이력 [{ at, from, to, why? }] (why: v2.8.13 변경 사유)
    next_step: null, // V7.7: 다음 스텝 { text, set_at } | null (Task당 한 건) → v2.8.13: { id, text, set_at }, steps 중 지정한 줄
    steps: [], // v2.8.13 Next step 목록 [{ id, text, done_at, at, wait? }] (wait: v2.8.22 회신 대기 { since: 'YYYY-MM-DD' })
    created_at: ts, updated_at: ts, completed_at: null, deleted_at: null,
    ...fields,
  };
  doc.tasks.push(t);
  return t;
}
export const taskById = (doc, id) => doc.tasks.find(t => t.id === id && !t.deleted_at) || null;

// 마감 변경 이력 (V5.8): t.due_history = [{ at, from, to }] — from/to는 'YYYY-MM-DD' 또는 'YYYY-MM-DD HH:MM', 없으면 null
// - 이력의 '하루'는 KST 07:00 ~ 다음 날 07:00 (새벽 작업을 전날로 묶기 위해. v2.8.22부터 업무일(workToday)도 같은 기준)
// - Task를 만든 날(위 기준)에는 마감이 바뀌어도 남기지 않는다. 그날의 마지막 마감이 이후 변경의 '변경 전'이 된다
// - 마감을 처음 정한 것(이력 없음 + 이전 값 없음)도 변경으로 치지 않는다
// - 같은 날 안에 다시 고치면 그날 기록의 '변경 후'만 마지막 값으로 바꾼다. 결국 원래대로면 그 기록은 지운다
const DUE_DAY_SHIFT_MS = 2 * 3600 * 1000; // KST(+9h) − 7h = UTC +2h
export const dueDay = v => { const ms = typeof v === 'number' ? v : Date.parse(v); return isNaN(ms) ? '' : new Date(ms + DUE_DAY_SHIFT_MS).toISOString().slice(0, 10); };
export const dueKey = (d, tm) => (d ? (tm ? `${d} ${tm}` : d) : null);
// v2.8.12: 예약 Task는 시작일이 마감이므로 dueOf(t)로 비교한다 (호출하는 쪽도 바꾸기 전 dueOf(t)를 넘긴다)
// v2.8.13: 기록(새 줄 또는 같은 날 합친 줄)이 남으면 그 항목을, 남지 않으면 null을 돌려준다 → 사유 입력 창을 띄울지 판단.
//   항목의 why(변경 사유, 선택)는 같은 날 합쳐도 그대로 둔다
export function noteDueChange(t, prevDate, prevTime) {
  const from = dueKey(prevDate, prevTime), to = dueKey(dueOf(t), null);
  if (from === to) return null;
  const now = Date.now(), at = new Date(now).toISOString(), day = dueDay(now);
  if (t.created_at && dueDay(t.created_at) === day) return null;
  const h = Array.isArray(t.due_history) ? t.due_history : (t.due_history = []);
  const last = h[h.length - 1];
  if (last && dueDay(last.at) === day && last.to === from) {
    last.to = to; last.at = at;
    if (last.from === last.to) { h.pop(); return null; }
    return last;
  }
  if (!from && !h.length) return null;
  const e = { at, from, to };
  h.push(e);
  return e;
}
export const DUE_WHY_MAX = 60;
export function setDueWhy(t, at, text) {
  const e = (t.due_history || []).find(x => x.at === at);
  if (!e) return false;
  const v = String(text || '').replace(/\s+/g, ' ').trim().slice(0, DUE_WHY_MAX);
  if (v) e.why = v; else delete e.why;
  return true;
}
// Task에 붙은 라벨 (라벨 순서대로, 지워진 것 제외)
export function taskLabels(doc, t) {
  return liveLabels(doc).filter(l => t.label_ids.includes(l.id));
}
// Task에 붙은 주제: 지워졌거나 Task에 없는 라벨의 주제면 없는 것으로 본다. 라벨 순 → 이름 순
export function taskTopics(doc, t) {
  const labels = taskLabels(doc, t);
  const rank = new Map(labels.map((l, i) => [l.id, i]));
  return live(doc.topics).filter(g => t.topic_ids.includes(g.id) && rank.has(g.label_id))
    .sort((a, b) => rank.get(a.label_id) - rank.get(b.label_id) || compareTopics(a, b));
}
// 라벨을 떼면 그 라벨의 주제도 함께 뗀다. 함께 빠지는 주제 목록을 돌려준다
export function topicsLostByRemoving(doc, t, labelId) {
  return taskTopics(doc, t).filter(g => g.label_id === labelId);
}
export function toggleTaskLabel(doc, t, labelId) {
  if (t.label_ids.includes(labelId)) {
    const lost = new Set(topicsLostByRemoving(doc, t, labelId).map(g => g.id));
    t.label_ids = t.label_ids.filter(x => x !== labelId);
    t.topic_ids = t.topic_ids.filter(x => !lost.has(x));
    return false;
  }
  t.label_ids = [...t.label_ids, labelId];
  return true;
}
export function toggleTaskTopic(t, topicId) {
  const on = !t.topic_ids.includes(topicId);
  t.topic_ids = on ? [...t.topic_ids, topicId] : t.topic_ids.filter(x => x !== topicId);
  return on;
}

// 선행 Task: task를 predId에 걸면 순환이 생기는지
export function wouldCycle(doc, taskId, predId) {
  const seen = new Set();
  let cur = predId;
  while (cur && !seen.has(cur)) {
    if (cur === taskId) return true;
    seen.add(cur);
    cur = taskById(doc, cur)?.blocked_by || null;
  }
  return false;
}

// ---------- 날짜별 체크 ----------
// 손댄 날 = marked_days(직접 찍은 날) ∪ 작업 이력의 작업일
export const DC_MAX_DAYS = 120;
export const dayCheckOn = t => !!t.day_check && !!t.start_date && !!dueOf(t) && t.start_date <= dueOf(t);
export const hasLogOn = (t, date) => !!logIdx.get(t.id)?.has(date);
export const isWorked = (t, date) => t.marked_days.includes(date) || hasLogOn(t, date);
export function toggleMarked(t, date) {
  const set = new Set(t.marked_days);
  const on = !set.has(date);
  if (on) set.add(date); else set.delete(date);
  t.marked_days = [...set].sort();
  return on;
}
// 표시 범위: 시작~마감. 지연 중이면 오늘까지, 마감 뒤에 완료했으면 완료일까지 늘린다
export function dcRange(t, today = todayKST()) {
  if (!dayCheckOn(t)) return null;
  let end = dueOf(t);
  if (!isFin(t) && !isReview(t) && today > end) end = today;
  if (t.status === 'done') { const c = kstDateOf(t.completed_at); if (c && c > end) end = c; }
  return { start: t.start_date, due: dueOf(t), end };
}
export const isOver = (t, date) => !!dueOf(t) && date > dueOf(t);
export function workedIn(t, from, to) {
  const set = new Set(t.marked_days);
  logIdx.get(t.id)?.forEach((_, d) => set.add(d));
  return [...set].filter(d => d >= from && d <= to).sort();
}
// 요약: { text, warn }
export function dayCheckSummary(t, today = todayKST()) {
  const r = dcRange(t, today);
  if (!r) return { text: '', warn: false };
  if (isFin(t) || isReview(t)) {
    const n = workedIn(t, r.start, r.end).length;
    const over = r.end > r.due ? ` · 마감 +${dayDiff(r.due, r.end)}일` : '';
    return { text: `${n}일 손댐${over}`, warn: false };
  }
  if (today < t.start_date) return { text: `D-${dayDiff(today, t.start_date)} 시작`, warn: false };
  const over = today > r.due ? `마감 +${dayDiff(r.due, today)}일 · ` : '';
  const last = workedIn(t, r.start, today).pop();
  let text, warn;
  if (!last) { text = '아직 안 함'; warn = dayDiff(t.start_date, today) >= 1; }
  else if (last === today) { text = '오늘 함'; warn = false; }
  else { const n = dayDiff(last, today); text = `${n}일째 안 함`; warn = n >= 2; }
  return { text: over + text, warn: warn || !!over };
}
// 마지막으로 손댄 날 (기간과 관계없이, 직접 찍은 날·이력 작업일 중 가장 최근). 없으면 ''
export function lastActivity(t) {
  let d = t.marked_days.length ? t.marked_days[t.marked_days.length - 1] : '';
  logIdx.get(t.id)?.forEach((_, k) => { if (k > d) d = k; });
  return d;
}
// 상태 집계: { all, todo, in_progress, delayed, review, done, canceled } (지연 중은 대기·진행 중에서 빼서 따로 센다)
export function statusCounts(tasks, now = nowKST()) {
  const c = { all: 0, todo: 0, in_progress: 0, delayed: 0, review: 0, done: 0, canceled: 0 };
  for (const t of tasks) { c.all++; c[displayStatus(t, now)]++; }
  return c;
}
export const lastWorked = (t, today = todayKST()) => (dcRange(t, today) ? workedIn(t, t.start_date, today).pop() || '' : '');

// ---------- 저장된 뷰 ----------
export function saveView(doc, name, filter, q) {
  name = String(name || '').trim().slice(0, 30);
  if (!name) return null;
  const ts = nowIso();
  const exist = live(doc.views).find(v => v.name === name);
  if (exist) { Object.assign(exist, { filter, q: { ...q }, updated_at: ts }); return exist; }
  const v = { id: uniqueId('V-', doc.views), name, filter, q: { ...q }, created_at: ts, updated_at: ts, deleted_at: null };
  doc.views.push(v);
  return v;
}

// ---------- 티커 ----------
export const TICKER_COLORS = { normal: '일반', caution: '주의', must: '필독' };
export const TICKER_LEVELS = { normal: '보통', strong: '강조', urgent: '긴급' };
export const tickerLevel = k => (TICKER_LEVELS[k?.level] ? k.level : 'normal');
const TK_ID = 'S-ticker';
const TK_DEFAULT = { id: TK_ID, color: 'normal', position: 'bottom', created_at: '', updated_at: '', deleted_at: null };
export function tickerSettings(doc) {
  return { ...TK_DEFAULT, ...doc.settings.find(x => x.id === TK_ID && !x.deleted_at) };
}
export function setTickerSettings(doc, patch) {
  let s = doc.settings.find(x => x.id === TK_ID);
  if (!s) { s = { ...TK_DEFAULT, created_at: nowIso() }; doc.settings.push(s); }
  Object.assign(s, patch, { updated_at: nowIso(), deleted_at: null });
  return s;
}
// ---------- 공휴일 (V8.6) ----------
// 설정 항목 하나(S-holidays)에 { date, name } 목록으로 둔다. 동기화는 다른 설정처럼 항목 단위
const HOL_ID = 'S-holidays';
export function holidays(doc) {
  const s = doc.settings.find(x => x.id === HOL_ID && !x.deleted_at);
  return (Array.isArray(s?.days) ? s.days : []).filter(h => /^\d{4}-\d{2}-\d{2}$/.test(h?.date || '')).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
function setHolidays(doc, days) {
  let s = doc.settings.find(x => x.id === HOL_ID);
  const ts = nowIso();
  if (!s) { s = { id: HOL_ID, days: [], created_at: ts, updated_at: ts, deleted_at: null }; doc.settings.push(s); }
  Object.assign(s, { days, updated_at: ts, deleted_at: null });
}
export function addHoliday(doc, date, name) {
  date = String(date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: '날짜를 고르세요' };
  name = String(name || '').trim().slice(0, 30);
  const list = holidays(doc).filter(h => h.date !== date);
  list.push({ date, name });
  setHolidays(doc, list.sort((a, b) => (a.date < b.date ? -1 : 1)));
  return { ok: true };
}
export function removeHoliday(doc, date) { setHolidays(doc, holidays(doc).filter(h => h.date !== date)); }
// v2.8.23 챙길 Task "오늘은 그만 보기": 설정 항목 하나에 { day(업무일), ids }. 날이 바뀌면 저절로 풀린다
const GL_ID = 'S-glance';
export function glanceOff(doc) { const s = doc.settings.find(x => x.id === GL_ID && !x.deleted_at); return s && s.day === workToday() && Array.isArray(s.ids) ? s.ids : []; }
export function addGlanceOff(doc, id) {
  const ids = [...new Set([...glanceOff(doc), id])], ts = nowIso();
  let s = doc.settings.find(x => x.id === GL_ID);
  if (!s) { s = { id: GL_ID, created_at: ts }; doc.settings.push(s); }
  Object.assign(s, { day: workToday(), ids, updated_at: ts, deleted_at: null });
}
export const holidayOf = (doc, date) => holidays(doc).find(h => h.date === date) || null;
// 쉬는 날 종류: 'sun' | 'sat' | 'hol' | ''
export function restKind(doc, date) {
  if (holidayOf(doc, date)) return 'hol';
  const w = weekdayOf(date);
  return w === 0 ? 'sun' : w === 6 ? 'sat' : '';
}

export function createTicker(doc, text) {
  text = String(text || '').trim().slice(0, 120);
  if (!text) return null;
  const ts = nowIso();
  const k = { id: uniqueId('K-', doc.ticker), text, enabled: true, level: 'normal', start_date: null, expire_date: null, daily_from: null, daily_to: null, created_at: ts, updated_at: ts, deleted_at: null };
  doc.ticker.push(k);
  return k;
}
export function inDailyWindow(time, from, to) {
  if (!from || !to || from === to) return true;
  return from < to ? time >= from && time < to : time >= from || time < to;
}
// v2.8.23 표시 방식 k.when: 없음(기간·항상: start_date~expire_date) | 'week'(w_from~w_to 요일) | 'month'(m_from~m_to 일, 31은 말일) | 'rep'(rep_sid: 주기 관리 항목)
//   'rep'은 그 할 일이 오늘 목록에 올라와 있는 동안만 흐르고, 완료하면 다음 차례까지 멈춘다. 'date'가 아니면 기간 값은 보지 않는다
export const tickerWhen = k => (['week', 'month', 'rep'].includes(k.when) ? k.when : 'date');
const between = (x, a, b) => (a <= b ? x >= a && x <= b : x >= a || x <= b); // 끝이 앞서면 주말·월말을 넘긴다
export const repBySid = (doc, sid) => (sid ? repChecks(doc).find(c => c.rep.sid === sid) || null : null);
// 'scheduled'(시작일 전) | 'expired'(종료일 지남) | 'off' | 'outside'(매일 시간대 밖) | 'waiting'(차례 전) | 'unlinked'(연결한 항목이 없음) | 'on'
export function tickerState(k, now = nowKST(), doc = null) {
  const when = tickerWhen(k);
  if (when === 'date') {
    if (k.expire_date && now.date > k.expire_date) return 'expired';
    if (k.start_date && now.date < k.start_date) return 'scheduled';
  }
  if (when === 'rep') {
    const c = doc && repBySid(doc, k.rep_sid);
    if (!c) return 'unlinked';
    if (!k.enabled) return 'off';
    if (!isActiveCheck(c)) return 'waiting';
  }
  if (when === 'week' && k.enabled && !between((weekdayOf(now.date) + 6) % 7, (k.w_from + 6) % 7, (k.w_to + 6) % 7)) return 'waiting';
  if (when === 'month' && k.enabled) {
    const [y, m, d] = now.date.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (!between(d, Math.min(k.m_from, last), k.m_to < k.m_from ? k.m_to : Math.min(k.m_to, last))) return 'waiting';
  }
  if (!k.enabled) return 'off';
  if (!inDailyWindow(now.time, k.daily_from, k.daily_to)) return 'outside';
  return 'on';
}

// ---------- 작업 이력 ----------
// 별도 문서 { schema: 'tm2-logs', logs: [{ id, task_ids, label_ids, topic_ids, work_date, body, ... }] } (V3에서 월별 파일로 나눈다)
// V5.5: 이력은 Task뿐 아니라 라벨·주제에도 연결할 수 있다 (섞어서 여러 개). 날짜별 체크·손댄 날은 Task 연결만 반영
export const LOG_SCHEMA = 'tm2-logs';
export const LOG_SOFT_LIMIT = 2000;
export const emptyLogs = () => ({ schema: LOG_SCHEMA, version: VERSION, updated_at: nowIso(), logs: [] });
// 이력 종류: 'work'(내가 한 작업, 기본) | 'event'(그 Task와 관련해 일어난 일) | 'plan'(V8.8: 앞으로 할 일, 날짜 = 목표일)
// 날짜별 체크·손댄 날·자동 상태 전환은 작업만, 계획은 카드의 "예정" 상자에만 쓰인다 (이력 개수·마지막 이력에서도 빠진다)
export const LOG_KINDS = { work: '작업', event: '이벤트', plan: '계획' };
export const logKind = l => (l?.kind === 'event' ? 'event' : l?.kind === 'plan' ? 'plan' : 'work');
export const isPlan = l => logKind(l) === 'plan';
export const planDone = l => !!l?.done_at;
let logIdx = new Map(); // taskId → Map(작업일 → 개수) — 작업만
let evIdx = new Map(); // taskId → Map(발생일 → 개수) — 이벤트만
let planIdx = new Map(); // taskId → 남은(완료 표시 안 한) 계획의 목표일 배열 (오름차순)
export function indexLogs(ld) {
  logIdx = new Map(); evIdx = new Map(); planIdx = new Map();
  for (const l of ld.logs) {
    if (l.deleted_at) continue;
    const k = logKind(l);
    if (k === 'plan') {
      if (l.done_at) continue;
      for (const tid of l.task_ids) { if (!planIdx.has(tid)) planIdx.set(tid, []); planIdx.get(tid).push(l.work_date); }
      continue;
    }
    const idx = k === 'event' ? evIdx : logIdx;
    for (const tid of l.task_ids) {
      if (!idx.has(tid)) idx.set(tid, new Map());
      const m = idx.get(tid);
      m.set(l.work_date, (m.get(l.work_date) || 0) + 1);
    }
  }
  planIdx.forEach(a => a.sort());
}
export const hasEventOn = (t, date) => !!evIdx.get(t.id)?.has(date);
// 오늘 이후(오늘 포함) 남은 계획: { date: 가장 가까운 목표일, n: 남은 계획 수 } | null
export function nextPlan(taskId, today) {
  const a = (planIdx.get(taskId) || []).filter(d => d >= today);
  return a.length ? { date: a[0], n: a.length } : null;
}
export const compareLogs = (a, b) => (a.work_date !== b.work_date ? (a.work_date < b.work_date ? 1 : -1) : a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0);
export const logById = (ld, id) => ld.logs.find(l => l.id === id && !l.deleted_at) || null;
export const logsOfTask = (ld, taskId) => ld.logs.filter(l => !l.deleted_at && l.task_ids.includes(taskId)).sort(compareLogs);
// 카드 요약용: 작업·이벤트를 센다 (계획은 빼고)
export const logCount = taskId => { let n = 0; for (const idx of [logIdx, evIdx]) idx.get(taskId)?.forEach(c => { n += c; }); return n; };
// 마지막 이벤트일 (V8.3): 카드에서 "마지막 작업"보다 최근 이벤트가 있으면 덧붙인다
export const lastEventDate = taskId => { let d = ''; evIdx.get(taskId)?.forEach((_, k) => { if (k > d) d = k; }); return d; };
export const lastLogDate = taskId => { let d = ''; for (const idx of [logIdx, evIdx]) idx.get(taskId)?.forEach((_, k) => { if (k > d) d = k; }); return d; };
// 연결 개수 (Task + 라벨 + 주제)
export const logLinkCount = l => l.task_ids.length + (l.label_ids?.length || 0) + (l.topic_ids?.length || 0);
export function createLog(ld, { task_ids = [], label_ids = [], topic_ids = [], work_date, body, kind = 'work' }) {
  const ts = nowIso();
  const l = { id: uniqueId('L-', ld.logs), kind: kind === 'event' || kind === 'plan' ? kind : 'work', task_ids: [...new Set(task_ids)], label_ids: [...new Set(label_ids)], topic_ids: [...new Set(topic_ids)], work_date, body: String(body || ''), created_at: ts, updated_at: ts, deleted_at: null };
  ld.logs.push(l);
  indexLogs(ld);
  return l;
}
export function updateLog(ld, l, patch) {
  Object.assign(l, patch, { updated_at: nowIso() });
  for (const k of ['task_ids', 'label_ids', 'topic_ids']) if (patch[k]) l[k] = [...new Set(patch[k])];
  indexLogs(ld);
  return l;
}
// 이 Task에서만 빼기: 연결이 이것 하나뿐이면(라벨·주제 연결 포함) 이력 자체를 지운다
export function detachLog(ld, l, taskId) {
  if (logLinkCount(l) <= 1) { l.deleted_at = nowIso(); l.updated_at = l.deleted_at; }
  else { l.task_ids = l.task_ids.filter(x => x !== taskId); l.updated_at = nowIso(); }
  indexLogs(ld);
}
// v2.8.11: "작업으로 기록"한 계획은 남기지 않는다. 예전 방식(계획 ✓로 남김)으로 남은 계획을 지운다 (삭제 표시 → 다른 기기에도 동기화)
export function purgeDonePlans(ld) {
  const ts = nowIso(); let n = 0;
  for (const l of ld.logs) if (!l.deleted_at && logKind(l) === 'plan' && l.done_at) { l.deleted_at = ts; l.updated_at = ts; n++; }
  if (n) indexLogs(ld);
  return n;
}
export function deleteLog(ld, l) { l.deleted_at = nowIso(); l.updated_at = l.deleted_at; indexLogs(ld); }
export function normalizeLogs(ld) {
  const d = { ...emptyLogs(), ...ld };
  if (!Array.isArray(d.logs)) d.logs = [];
  const cut = new Date(Date.now() - PURGE_DAYS * 86400000).toISOString();
  const arr = x => (Array.isArray(x) ? x : []);
  d.logs = d.logs.filter(l => l && (!l.deleted_at || l.deleted_at > cut) && l.work_date)
    .map(l => (Array.isArray(l.task_ids) && Array.isArray(l.label_ids) && Array.isArray(l.topic_ids) ? l : { ...l, task_ids: arr(l.task_ids), label_ids: arr(l.label_ids), topic_ids: arr(l.topic_ids) }));
  return d;
}

// ---------- 오늘 할 일 (V5.7) ----------
// core 문서의 checks 배열. Task와 별개로 "오늘 지금 할 일"과 그 순서를 관리한다
// { id: 'C-…', title, task_id|null, first_day(최초 작성일, 바뀌지 않음), day(오늘 목록에 올라온 날 / Keep이면 다시 꺼낼 날|null),
//   keep, order, done_at, done_day, marked(완료하며 연결 Task의 날짜별 체크를 찍었는지), created_at, updated_at, deleted_at }
// v2.8.20 추가 필드 (없으면 예전과 같다)
//   space: 'home' (없으면 'work')
//   win: { from, to } "기간 안에" 할 일. win_today가 true면 "오늘 하기"로 오늘 목록에 내려온 상태
//   rep: { sid(묶음 ID), seq, due(이번 예정일), mode: 'after'(완료일부터 n일) | 'week'(days: 요일들) | 'month'(day: 1~31, 짧은 달은 말일) }
//     v2.8.21: mode 'none'(기록만: 날짜 없이 며칠째인지만 센다, day·due는 null), count(횟수 세기), from(첫 기록 전에 마지막으로 한 날)
//     v2.8.23: to(기간 안에 한 번) — 'week'는 끝 요일(days는 시작 요일 하나), 'month'는 끝 날짜. 시작일(due)에 올라와 repEnd까지 한 번만 하면 된다.
//       시작일이 등록한 공휴일이면 직전 근무일에 미리 올린다(repRise)
//     v2.8.30: 기간이 아닌 매주·매월도 미리 올린다. held: 사용자가 날짜를 직접 미뤘다는 표시(그 날짜 그대로 올린다, 다음 차례에는 없앤다)
//     반복마다 끝나지 않은 항목은 항상 하나. 완료하면 다음 항목을 만들어 Keep에 넣고 rep_next에 그 ID를 남긴다(완료 취소용)
//   step_id: 이어진 Next step 줄 ID (v2.8.14). step_auto: Task를 연결하면서 그 줄이 생겼는지 (v2.8.24, 연결을 풀면 줄도 거둔다)
//   uses: 이번 주기의 사용 횟수 (rep.count일 때). 완료하면 그 기록에 남고 다음 항목은 0부터
// 못 끝낸 항목은 다음 날 그대로 남고(day는 그대로라 +N일로 보인다), Keep 날짜가 된 항목은 오늘 목록 맨 아래로 돌아온다
export const liveChecks = doc => live(doc.checks);
const byOrder = (a, b) => ordOf(a) - ordOf(b) || (a.created_at < b.created_at ? -1 : 1);
export const spaceOf = c => (c.space === 'home' ? 'home' : 'work');
export const isWinCheck = c => !c.deleted_at && !c.done_at && !c.keep && !!c.win && !c.win_today;
export const isActiveCheck = c => !c.deleted_at && !c.done_at && !c.keep && !isWinCheck(c);
export const activeChecks = doc => liveChecks(doc).filter(isActiveCheck).sort(byOrder);
export const winChecks = doc => liveChecks(doc).filter(isWinCheck)
  .sort((a, b) => (a.win.to !== b.win.to ? (a.win.to < b.win.to ? -1 : 1) : a.win.from !== b.win.from ? (a.win.from < b.win.from ? -1 : 1) : a.created_at < b.created_at ? -1 : 1));
export const repChecks = doc => liveChecks(doc).filter(c => c.rep && !c.done_at)
  .sort((a, b) => ((a.day || '9999') < (b.day || '9999') ? -1 : (a.day || '9999') > (b.day || '9999') ? 1 : byOrder(a, b)));
// 오늘 챙겨야 하는 개수: 오늘 목록 + 마지막 날이거나 지난 "기간 안에" (빨간 점·메뉴 개수)
export const dueCount = (doc, space, today = workToday()) => liveChecks(doc)
  .filter(c => spaceOf(c) === space && (isActiveCheck(c) || (isWinCheck(c) && c.win.to <= today))).length;
export const doneChecksOn = (doc, date) => liveChecks(doc).filter(c => c.done_at && c.done_day === date).sort((a, b) => (a.done_at < b.done_at ? -1 : 1));
export const keptChecks = doc => liveChecks(doc).filter(c => !c.done_at && c.keep && !(c.rep?.mode === 'none' && !c.day))
  .sort((a, b) => (a.day || '9999') < (b.day || '9999') ? -1 : (a.day || '9999') > (b.day || '9999') ? 1 : byOrder(a, b));
export const checkById = (doc, id) => doc.checks.find(c => c.id === id && !c.deleted_at) || null;
const nextOrder = doc => activeChecks(doc).reduce((m, c) => Math.max(m, ordOf(c) === 1e9 ? -1 : c.order), -1) + 1;
export function createCheck(doc, { title, task_id = null, space = 'work' }) {
  title = String(title || '').trim().slice(0, 200);
  if (!title) return null;
  const ts = nowIso(), today = workToday();
  const c = { id: uniqueId('C-', doc.checks), title, task_id: task_id || null, first_day: today, day: today, keep: false, order: nextOrder(doc), done_at: null, done_day: null, marked: false, created_at: ts, updated_at: ts, deleted_at: null };
  if (space === 'home') c.space = 'home';
  doc.checks.push(c);
  return c;
}
// Keep 날짜가 된 항목을 오늘 목록 맨 아래로 돌려놓는다. 바뀐 개수를 돌려준다
export function rollChecks(doc, today = workToday()) {
  const due = liveChecks(doc).filter(c => !c.done_at && c.keep && c.day && (c.day <= today || repRise(doc, c) <= today)).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : byOrder(a, b)));
  let o = nextOrder(doc);
  const ts = nowIso();
  for (const c of due) Object.assign(c, { keep: false, day: c.day, order: o++, updated_at: ts });
  // 두 기기에서 따로 고쳐 같은 반복이 둘 남았으면 뒤의 것만 남긴다
  const last = new Map(), reps = repChecks(doc);
  for (const c of reps) if (c.rep.seq > (last.get(c.rep.sid) || 0)) last.set(c.rep.sid, c.rep.seq);
  const dup = reps.filter(c => c.rep.seq < last.get(c.rep.sid));
  for (const c of dup) c.deleted_at = c.updated_at = ts;
  return due.length + dup.length;
}
// ---------- 반복 (v2.8.20) ----------
const monthDay = (y, m, day) => { // m은 0부터. 그 달에 없는 날이면 말일
  const end = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, end))).toISOString().slice(0, 10);
};
// "정해진 날" 규칙에서 from 이후(그날 포함) 첫 날짜
export function repFirst(rule, from) {
  if (rule.mode === 'week') { for (let i = 0; i < 7; i++) { const d = addDays(from, i); if (rule.days.includes(weekdayOf(d))) return d; } }
  if (rule.mode === 'month') {
    const [y, m] = from.split('-').map(Number);
    const d = monthDay(y, m - 1, rule.day);
    return d >= from ? d : monthDay(y, m, rule.day);
  }
  return from;
}
// ---------- 기간 안에 한 번 (v2.8.23) ----------
export const isSpan = r => !!r && Number.isInteger(r.to) && (r.mode === 'week' || r.mode === 'month');
export function spanEnd(r, start) {
  if (r.mode === 'week') return addDays(start, (r.to - weekdayOf(start) + 7) % 7);
  const [y, m, d] = start.split('-').map(Number);
  const end = monthDay(y, m - 1, r.to);
  return end >= start && r.to >= r.day ? end : r.to >= r.day ? start : monthDay(y, m, r.to);
}
export const repEnd = c => (isSpan(c.rep) && c.rep.due ? spanEnd(c.rep, c.rep.due) : null);
// base가 들어 있거나 그 뒤에 오는 첫 기간의 시작일 (from 이후에서 찾는다)
export function spanFirst(r, base, from = addDays(base, -45)) {
  let d = repFirst(r, from);
  while (spanEnd(r, d) < base) d = repFirst(r, addDays(d, 1));
  return d;
}
// 오늘 할 일로 올라오는 날. Work의 매주·매월만 예정일이 쉬는 날이면 직전 근무일로 당긴다 (매주는 공휴일만, 매월은 토·일도).
// 날짜를 직접 미룬 항목은 그 날짜 그대로. 매주 여러 요일이라 당긴 날에도 원래 차례가 있으면 겹치므로 당기지 않는다
export function repRise(doc, c) {
  const r = c.rep;
  if (!r || (r.mode !== 'week' && r.mode !== 'month') || spaceOf(c) !== 'work' || r.held || !c.day || c.day !== r.due) return c.day;
  if (r.mode === 'week' ? !holidayOf(doc, c.day) : !restKind(doc, c.day)) return c.day;
  let d = c.day;
  for (let i = 0; i < 14 && restKind(doc, d); i++) d = addDays(d, -1);
  return r.mode === 'week' && !isSpan(r) && r.days.includes(weekdayOf(d)) ? c.day : d;
}
// base(완료일 또는 건너뛴 날) 다음 날짜. 정해진 날은 이번 예정일보다도 뒤여야 한다 (미리 끝냈을 때 같은 날이 또 나오지 않게)
export const repNext = (rep, base) => (rep.mode === 'none' ? null : isSpan(rep) ? spanFirst(rep, base, addDays(rep.due, 1)) : rep.mode === 'after' ? addDays(base, rep.n) : repFirst(rep, addDays(base > rep.due ? base : rep.due, 1)));
// 날짜를 정한다: 오늘까지면 오늘 목록, 뒤면 Keep
export function placeCheck(doc, c, day) {
  if (!day || day > workToday()) keepCheck(c, day);
  else if (c.keep || isWinCheck(c)) unkeepCheck(doc, c);
}
export function setRep(doc, c, rule, day) {
  const moved = !c.rep || day !== (isSpan(rule) && isSpan(c.rep) ? c.rep.due : c.day);
  const held = !moved && c.rep.held;
  c.rep = { ...rule, sid: c.rep?.sid || c.id, seq: c.rep?.seq || 1, due: moved ? day : c.rep.due };
  if (held) c.rep.held = true;
  if (moved) placeCheck(doc, c, day);
  delete c.win; delete c.win_today;
  c.updated_at = nowIso();
}
// 완료한 항목의 다음 항목. ID가 묶음 ID·순번으로 정해져 두 기기에서 따로 완료해도 하나
export function spawnRep(doc, c) {
  const id = `${c.rep.sid}.${c.rep.seq + 1}`, day = repNext(c.rep, c.done_day), ts = nowIso();
  let n = doc.checks.find(x => x.id === id);
  if (n && !n.deleted_at) return null;
  if (!n) { n = { id }; doc.checks.push(n); }
  Object.assign(n, { title: c.title, task_id: c.task_id, first_day: workToday(), day, keep: true, order: nextOrder(doc), done_at: null, done_day: null, marked: false,
    created_at: ts, updated_at: ts, deleted_at: null, rep: { ...c.rep, seq: c.rep.seq + 1, due: day } });
  delete n.rep.held;
  if (c.space === 'home') n.space = 'home'; else delete n.space;
  if (c.rep.count) n.uses = 0; else delete n.uses;
  c.rep_next = id;
  return n;
}
// 완료 취소: 만들어 둔 다음 항목을 거둔다. 그사이 바꾼 반복 설정은 가져오고, 다음 것까지 이미 끝냈으면 이 항목만 반복에서 뺀다
export function unspawnRep(doc, c) {
  const n = c.rep_next && checkById(doc, c.rep_next);
  delete c.rep_next;
  if (!n) return;
  if (n.done_at) { delete c.rep; return; }
  c.rep = { ...n.rep, seq: c.rep.seq, due: c.rep.due };
  if (n.uses) c.uses = (c.uses || 0) + n.uses;
  n.deleted_at = n.updated_at = nowIso();
}
export function skipRep(c, today = workToday()) {
  const day = repNext(c.rep, c.rep.due > today ? c.rep.due : today);
  c.rep = { ...c.rep, due: day };
  delete c.rep.held;
  keepCheck(c, day);
  return day;
}
// 주기 기록 (v2.8.21): 끝낸 항목마다 { c, start(앞 기록의 완료일 | rep.from | null), days(걸린 날 | null), uses(횟수 | null) }. 오래된 것부터
export function repCycles(doc, c) {
  let start = c.rep.from || null;
  return liveChecks(doc).filter(x => x.done_day && x.rep?.sid === c.rep.sid)
    .sort((a, b) => (a.done_day !== b.done_day ? (a.done_day < b.done_day ? -1 : 1) : a.rep.seq - b.rep.seq))
    .map(x => {
      const days = start && x.done_day > start ? dayDiff(start, x.done_day) : null;
      const r = { c: x, start, days, uses: Number.isFinite(x.uses) ? x.uses : null };
      start = x.done_day;
      return r;
    });
}
// 지금 주기와 평균. days: 지난 날 수(오늘 했으면 0), due: 기록만 항목이 평균의 90%면 'near', 평균에 닿으면 'now' (두 번 이상 잰 뒤부터)
export function repStats(doc, c, today = workToday()) {
  const cycles = repCycles(doc, c), start = cycles.length ? cycles[cycles.length - 1].c.done_day : c.rep.from || null;
  const avg = k => { const v = cycles.map(r => r[k]).filter(x => x !== null); return { n: v.length, v: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null }; };
  const days = start ? dayDiff(start, today) : null, avgDays = avg('days'), avgUses = c.rep.count ? avg('uses') : { n: 0, v: null };
  const ratio = Math.max(avgDays.n > 1 && days !== null ? days / avgDays.v : 0, avgUses.n > 1 && avgUses.v ? (c.uses || 0) / avgUses.v : 0);
  return { cycles, start, days, avgDays, avgUses, due: c.rep.mode !== 'none' ? '' : ratio >= 1 ? 'now' : ratio >= 0.9 ? 'near' : '' };
}
// 기록을 지우면 그 기간과 횟수는 바로 다음 기록(없으면 지금 주기)에 합쳐진다
export function removeRepRecord(doc, c, id) {
  const list = repCycles(doc, c).map(r => r.c), i = list.findIndex(x => x.id === id);
  if (i < 0) return;
  const x = list[i], to = list[i + 1] || c, ts = nowIso();
  if (x.uses && Number.isFinite(to.uses)) { to.uses += x.uses; to.updated_at = ts; }
  x.deleted_at = x.updated_at = ts;
}
export function keepCheck(c, day = null) { Object.assign(c, { keep: true, day: day || null, updated_at: nowIso() }); }
// 사용자가 직접 미룬다. 주기 항목은 공휴일이어도 고른 날짜에 올라오게 표시해 둔다
export function postponeCheck(c, day = null) { keepCheck(c, day); if (c.rep) c.rep = { ...c.rep, held: true }; }
export function unkeepCheck(doc, c) { Object.assign(c, { keep: false, day: workToday(), order: nextOrder(doc), updated_at: nowIso() }); }
// 순서 바꾸기: ids는 오늘 목록의 새 순서. 바뀐 것만 updated_at을 고친다
export function reorderChecks(doc, ids) {
  const ts = nowIso();
  ids.forEach((id, n) => { const c = checkById(doc, id); if (c && c.order !== n) { c.order = n; c.updated_at = ts; } });
}
export function checkToTop(doc, c) {
  const list = activeChecks(doc).filter(x => x.id !== c.id && spaceOf(x) === spaceOf(c));
  reorderChecks(doc, [c.id, ...list.map(x => x.id)]);
}
export const carryDays = (c, today = workToday()) => (c.day && c.day < today ? dayDiff(c.day, today) : 0);

// ---------- 흐름 (v2.8.27) ----------
// core 문서의 flows 배열. 여러 Task를 가로지르는 처리 순서. Task는 ID로 가리키기만 하고 상태를 복사하지 않는다 (계산은 flow.js)
// { id: 'F-…', name, label_id|null, nodes: [마디], created_at, updated_at, deleted_at }
// 마디: { id: 'Y…', kind: 'mail'|'do'|'wait', title(비면 종류·받는 사람으로 만든다), to, cc, links, done: 'YYYY-MM-DD'|null, log_ids: [이력 ID] }
// links: [{ tid, until: { k: 'ms'(마일스톤)|'st'(Next step 줄), id, text(지워졌을 때 보일 이름) } | null, note, end(이 마디가 끝나면 완료할 Task) }]
export const liveFlows = doc => live(doc.flows);
export const flowById = (doc, id) => (id && (doc.flows || []).find(f => f.id === id && !f.deleted_at)) || null;
export function createFlow(doc, { name, label_id = null }) {
  const ts = nowIso();
  const f = { id: uniqueId('F-', doc.flows), name: String(name || '').trim().slice(0, 60), label_id, nodes: [], created_at: ts, updated_at: ts, deleted_at: null };
  doc.flows.push(f);
  return f;
}

// ---------- 쪽지 (V8) ----------
// 별도 문서 { schema: 'tm2-slips', slips: [] } (Drive에는 쪽지 날짜 기준 월별 파일)
// 쪽지: { id: 'P-…', day(쓴 날, KST), body(마크다운), task_ids, label_ids, topic_ids, order(같은 날 수동 순서|null),
//        filed_at(작업 이력으로 옮긴 시각|null), log_id, created_at, updated_at, deleted_at }
// 쓸 때는 아무것도 붙이지 않고, 나중에 여러 장을 골라 Task·라벨·주제를 붙인다 (여러 개 가능)
export const SLIP_SCHEMA = 'tm2-slips';
export const emptySlips = () => ({ schema: SLIP_SCHEMA, version: VERSION, updated_at: nowIso(), slips: [] });
export const liveSlips = sd => live(sd?.slips);
export const slipById = (sd, id) => (id && sd ? sd.slips.find(p => p.id === id && !p.deleted_at) || null : null);
const slipOrd = p => (Number.isFinite(p.order) ? p.order : null);
// 같은 날 안의 순서: 둘 다 수동 순서가 있으면 그 순서, 아니면 생성 시각
export function compareSlips(a, b) {
  const x = slipOrd(a), y = slipOrd(b);
  if (x !== null && y !== null && x !== y) return x - y;
  return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
}
// 여러 날에 걸친 목록: 날짜 내림차순 → 그날 순서
export const compareSlipsAcross = (a, b) => (a.day !== b.day ? (a.day < b.day ? 1 : -1) : compareSlips(a, b));
export const slipsOn = (sd, day) => liveSlips(sd).filter(p => p.day === day).sort(compareSlips);
export const slipDays = sd => [...new Set(liveSlips(sd).map(p => p.day))].sort();
export const slipLinkCount = p => p.task_ids.length + p.label_ids.length + p.topic_ids.length;
export const slipsOfTask = (sd, taskId) => liveSlips(sd).filter(p => p.task_ids.includes(taskId)).sort(compareSlipsAcross);
export function createSlip(sd, { day = todayKST(), body = '', task_ids = [], label_ids = [], topic_ids = [] } = {}) {
  const ts = nowIso();
  const same = slipsOn(sd, day);
  const manual = same.some(p => slipOrd(p) !== null);
  const order = manual ? same.reduce((m, p) => Math.max(m, slipOrd(p) ?? -1), -1) + 1 : null;
  const p = { id: uniqueId('P-', sd.slips), day, body: String(body || ''), task_ids: [...task_ids], label_ids: [...label_ids], topic_ids: [...topic_ids], order, filed_at: null, log_id: null, created_at: ts, updated_at: ts, deleted_at: null };
  sd.slips.push(p);
  return p;
}
// 그날 순서 다시 매기기: ids는 그날 쪽지 중 일부(한 묶음)의 새 순서. 그 쪽지들이 차지하던 자리에 새 순서대로 넣는다
export function reorderSlips(sd, day, ids) {
  const list = slipsOn(sd, day);
  const set = new Set(ids);
  const slots = list.map((p, i) => (set.has(p.id) ? i : -1)).filter(i => i >= 0);
  const moved = ids.map(id => list.find(p => p.id === id)).filter(Boolean);
  if (moved.length !== slots.length) return false;
  slots.forEach((slot, k) => { list[slot] = moved[k]; });
  const ts = nowIso();
  list.forEach((p, n) => { if (p.order !== n) { p.order = n; p.updated_at = ts; } });
  return true;
}
// 쪽지를 다른 날로 옮기면 그날 맨 뒤로 (수동 순서가 있는 날이면 순서도 붙인다)
export function moveSlipDay(sd, p, day) {
  if (p.day === day) return;
  const same = slipsOn(sd, day);
  const manual = same.some(x => slipOrd(x) !== null);
  Object.assign(p, { day, order: manual ? same.reduce((m, x) => Math.max(m, slipOrd(x) ?? -1), -1) + 1 : null, updated_at: nowIso() });
}
export function normalizeSlips(sd) {
  const d = { ...emptySlips(), ...sd };
  if (!Array.isArray(d.slips)) d.slips = [];
  const cut = new Date(Date.now() - PURGE_DAYS * 86400000).toISOString();
  const arr = x => (Array.isArray(x) ? x : []);
  d.slips = d.slips.filter(p => p && p.day && (!p.deleted_at || p.deleted_at > cut))
    .map(p => { // 키 순서를 바꾸지 않는다 (동기화가 내용 해시로 변경을 판단하므로)
      const q = { ...p };
      for (const k of ['task_ids', 'label_ids', 'topic_ids']) q[k] = arr(q[k]);
      if (typeof q.body !== 'string') q.body = String(q.body ?? '');
      for (const k of ['order', 'filed_at', 'log_id']) if (!(k in q)) q[k] = null;
      return q;
    });
  return d;
}

// ---------- Task 문서 (v2.8.17) ----------
// 별도 문서 { schema: 'tm2-docs', docs: [] } (Drive에는 문서마다 파일 하나: tm2-doc-<id>.json)
// 문서: { id: 'task.T-…', kind: 'task'(나중에 'topic'), ref: Task ID, body(마크다운),
//        conflict: { body, at } | null (다른 기기에서 고친 내용과 겹쳤을 때 보관한 그쪽 내용), created_at, updated_at, deleted_at }
// Task당 하나. id가 kind·ref로 정해져 있어 두 기기에서 따로 만들어도 하나로 합쳐진다
export const DOC_SCHEMA = 'tm2-docs';
export const DOC_MAX = 100000;
export const emptyDocs = () => ({ schema: DOC_SCHEMA, version: VERSION, updated_at: nowIso(), docs: [] });
export const docId = (kind, ref) => `${kind}.${ref}`;
export const docOf = (dd, kind, ref) => (dd ? dd.docs.find(d => d.id === docId(kind, ref) && !d.deleted_at) || null : null);
export const hasDocBody = d => !!(d && String(d.body || '').trim());
export function ensureDoc(dd, kind, ref) {
  const id = docId(kind, ref);
  let d = dd.docs.find(x => x.id === id);
  if (!d) {
    const ts = nowIso();
    d = { id, kind, ref, body: '', conflict: null, created_at: ts, updated_at: ts, deleted_at: null };
    dd.docs.push(d);
  } else if (d.deleted_at) { d.deleted_at = null; d.updated_at = nowIso(); }
  return d;
}
// 문서 머리(#~####) 목록: 접힌 상태에서 목차로 보여 준다 (코드 블록 안은 제외)
export function docOutline(body) {
  const out = [];
  let code = false;
  String(body || '').split('\n').forEach((raw, i) => {
    if (/^\s*```/.test(raw)) { code = !code; return; }
    const m = !code && raw.match(/^(#{1,4})\s+(.*\S)/);
    if (m) out.push({ line: i, level: m[1].length, text: m[2].replace(/[*_=~`]/g, '').replace(/\|\|[^|]*\|\|/g, '…') });
  });
  return out;
}
export function normalizeDocs(dd) {
  const d = { ...emptyDocs(), ...dd };
  if (!Array.isArray(d.docs)) d.docs = [];
  d.docs = d.docs.filter(x => x && typeof x.id === 'string' && x.ref).map(x => { // 키 순서를 바꾸지 않는다 (동기화 해시)
    const q = { ...x };
    if (typeof q.body !== 'string') q.body = String(q.body ?? '');
    if (!('conflict' in q)) q.conflict = null;
    if (!('deleted_at' in q)) q.deleted_at = null;
    return q;
  });
  return d;
}

// ---------- 문서 정리 ----------
const CORE_LISTS = ['labels', 'topics', 'tasks', 'views', 'ticker', 'settings', 'checks', 'flows'];
// 빠진 필드를 채우고, 30일 지난 삭제 항목을 실제로 지운다
export function normalize(doc) {
  const d = { ...emptyDoc(), ...doc };
  for (const k of CORE_LISTS) if (!Array.isArray(d[k])) d[k] = [];
  for (const t of d.tasks) {
    for (const k of ['label_ids', 'topic_ids', 'marked_days', 'milestones']) if (!Array.isArray(t[k])) t[k] = [];
  }
  for (const f of d.flows) {
    if (!Array.isArray(f.nodes)) f.nodes = [];
    for (const n of f.nodes) if (!Array.isArray(n.links)) n.links = [];
  }
  const cut = new Date(Date.now() - PURGE_DAYS * 86400000).toISOString();
  for (const k of CORE_LISTS) d[k] = d[k].filter(x => !x.deleted_at || x.deleted_at > cut);
  return d;
}

// ---------- IndexedDB ----------
let mem = null;
function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) return reject(new Error('no indexedDB'));
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function tx(mode, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(req && req.result); };
    t.onerror = t.onabort = () => { db.close(); reject(t.error); };
  }));
}
export async function load() {
  try {
    const d = await tx('readonly', s => s.get(KEY));
    if (d && d.schema === SCHEMA) return normalize(d);
  } catch { storageOk = false; }
  return mem || emptyDoc();
}
export async function save(doc) {
  doc.updated_at = nowIso();
  mem = doc;
  try { await tx('readwrite', s => s.put(JSON.parse(JSON.stringify(doc)), KEY)); storageOk = true; }
  catch { storageOk = false; }
  return storageOk;
}
let memLogs = null;
export async function loadLogs() {
  let ld = null;
  try { const d = await tx('readonly', s => s.get(LKEY)); if (d && d.schema === LOG_SCHEMA) ld = normalizeLogs(d); }
  catch { storageOk = false; }
  ld = ld || memLogs || emptyLogs();
  indexLogs(ld);
  return ld;
}
export async function saveLogs(ld) {
  ld.updated_at = nowIso();
  memLogs = ld;
  try { await tx('readwrite', s => s.put(JSON.parse(JSON.stringify(ld)), LKEY)); storageOk = true; }
  catch { storageOk = false; }
  return storageOk;
}
let memSlips = null;
export async function loadSlips() {
  let sd = null;
  try { const d = await tx('readonly', s => s.get(SKEY)); if (d && d.schema === SLIP_SCHEMA) sd = normalizeSlips(d); }
  catch { storageOk = false; }
  return sd || memSlips || emptySlips();
}
export async function saveSlips(sd) {
  sd.updated_at = nowIso();
  memSlips = sd;
  try { await tx('readwrite', s => s.put(JSON.parse(JSON.stringify(sd)), SKEY)); storageOk = true; }
  catch { storageOk = false; }
  return storageOk;
}
let memDocs = null;
export async function loadDocs() {
  let dd = null;
  try { const d = await tx('readonly', s => s.get(DKEY)); if (d && d.schema === DOC_SCHEMA) dd = normalizeDocs(d); }
  catch { storageOk = false; }
  return dd || memDocs || emptyDocs();
}
export async function saveDocs(dd) {
  dd.updated_at = nowIso();
  memDocs = dd;
  try { await tx('readwrite', s => s.put(JSON.parse(JSON.stringify(dd)), DKEY)); storageOk = true; }
  catch { storageOk = false; }
  return storageOk;
}
// 보안 영역용 일반 저장 (키: vault-meta, vault, vault-device)
export async function kvGet(key) { try { return (await tx('readonly', s => s.get(key))) ?? null; } catch { storageOk = false; return null; } }
export async function kvPut(key, value) { try { await tx('readwrite', s => s.put(JSON.parse(JSON.stringify(value)), key)); return true; } catch { storageOk = false; return false; } }
export async function kvDel(key) { try { await tx('readwrite', s => s.delete(key)); } catch { /* 무시 */ } }
export async function clearAll() {
  mem = null; memLogs = null; memSlips = null; memDocs = null;
  try { await tx('readwrite', s => { for (const k of [LKEY, SKEY, DKEY, 'vault-meta', 'vault', 'vault-device']) s.delete(k); return s.delete(KEY); }); } catch { /* 무시 */ }
}
export { stamp, live };
