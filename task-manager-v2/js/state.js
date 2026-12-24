// 앱 상태: 문서, 화면 상태, 필터 조건, 기기별 설정, 저장
import * as S from './store.js';

export const STATUS_LABEL = { todo: '대기', in_progress: '진행 중', delayed: '지연 중', review: '확인 대기', done: '완료', canceled: '취소' };
export const URG_LABEL = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' };
export const URG_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };
export const SORT_LABEL = { due: '마감일', plan: '예정일', start: '시작일', urgency: '긴급도', created: '생성일', title: '제목' };
export const GROUP_LABEL = { none: '없음', label: '라벨', topic: '주제', urgency: '긴급도', status: '상태', due: '마감' };
export const DUE_LABEL = { any: '전체', overdue: '지연', today: '오늘', week: '7일 이내', none: '마감일 없음' };

export const DEFAULT_Q = { text: '', statuses: [], urgencies: [], labels: [], labelMode: 'any', topics: [], due: 'any', sort: 'due', dir: 'asc', group: 'none', hideDone: true, nextStep: false, wait: false, plan: false };

// filter: 사이드바에서 고른 라벨 ('all' | 'none' | 라벨 ID). 새로 열면 항상 'all'
export const st = {
  doc: null,
  logs: null, // 작업 이력 문서 { schema: 'tm2-logs', logs: [] }
  slips: null, // V8 쪽지 문서 { schema: 'tm2-slips', slips: [] }
  docs: null, // v2.8.17 Task 문서 { schema: 'tm2-docs', docs: [] }
  ui: { filter: 'all', selectedId: null, viewsOpen: true, railOpen: false, activeOpen: true, showActive: true, propsOpen: true, calOpen: false, page: { kind: 'slips', id: null }, detailMode: 'auto', panelW: 0, labelMode: 'group', compact: false },
  q: { ...DEFAULT_Q },
};

const PREF_KEY = 'tm2-ui';
export function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || 'null');
    if (!p) return;
    st.q = { ...DEFAULT_Q, ...p.q };
    for (const k of ['viewsOpen', 'activeOpen', 'showActive', 'propsOpen', 'calOpen', 'compact']) if (typeof p[k] === 'boolean') st.ui[k] = p[k];
    if (['auto', 'center', 'side'].includes(p.detailMode)) st.ui.detailMode = p.detailMode;
    if (Number.isFinite(p.panelW)) st.ui.panelW = p.panelW;
    if (['group', 'all'].includes(p.labelMode)) st.ui.labelMode = p.labelMode;
  } catch { /* 무시 */ }
}
export function savePrefs() {
  const { viewsOpen, activeOpen, showActive, propsOpen, calOpen, detailMode, panelW, labelMode, compact } = st.ui;
  try { localStorage.setItem(PREF_KEY, JSON.stringify({ q: st.q, viewsOpen, activeOpen, showActive, propsOpen, calOpen, detailMode, panelW, labelMode, compact })); } catch { /* 무시 */ }
}

let saveTimer;
const afterSave = [];
export const onSaved = fn => afterSave.push(fn);
export function persist(now = false) {
  clearTimeout(saveTimer);
  const run = async () => { await S.save(st.doc); afterSave.forEach(f => f()); };
  if (now) return run();
  saveTimer = setTimeout(run, 250);
}
let logTimer;
export function persistLogs(now = false) {
  clearTimeout(logTimer);
  const run = async () => { await S.saveLogs(st.logs); afterSave.forEach(f => f()); };
  if (now) return run();
  logTimer = setTimeout(run, 250);
}
let slipTimer;
export function persistSlips(now = false) {
  clearTimeout(slipTimer);
  const run = async () => { await S.saveSlips(st.slips); afterSave.forEach(f => f()); };
  if (now) return run();
  slipTimer = setTimeout(run, 250);
}

let docTimer;
export function persistDocs(now = false) {
  clearTimeout(docTimer);
  const run = async () => { await S.saveDocs(st.docs); afterSave.forEach(f => f()); };
  if (now) return run();
  docTimer = setTimeout(run, 400);
}

// ---------- 상세 보기 방식 ----------
// 'side'(오른쪽 패널) | 'center'(가운데 창) | 'sheet'(휴대폰: 아래에서 올라오는 시트)
// 자동: 화면 폭(CSS px)이 SIDE_MIN 이상이면 오른쪽, 700 이상이면 가운데, 그보다 좁으면 시트. 기기별로 고정할 수 있다
export const SIDE_MIN = 1280;
export const PANEL_DEFAULT_W = 440, PANEL_MIN_W = 360;
export function detailMode() {
  if (innerWidth < 700) return 'sheet';
  const p = st.ui.detailMode;
  if (p === 'side' || p === 'center') return p;
  return innerWidth >= SIDE_MIN ? 'side' : 'center';
}
export const panelMax = () => Math.round(innerWidth * 0.6);
export const clampPanelW = w => Math.max(PANEL_MIN_W, Math.min(panelMax(), Math.round(w || PANEL_DEFAULT_W)));
export function applyDetailMode() {
  const m = detailMode(), b = document.body;
  for (const k of ['side', 'center', 'sheet']) b.classList.toggle('dm-' + k, m === k);
  document.documentElement.style.setProperty('--pw', clampPanelW(st.ui.panelW) + 'px');
  return m;
}

// 자주 쓰는 조회
export const doc = () => st.doc;
export const liveTasks = () => st.doc.tasks.filter(t => !t.deleted_at);
export const taskById = id => S.taskById(st.doc, id);
export const selTask = () => (st.ui.selectedId ? S.taskById(st.doc, st.ui.selectedId) : null);
