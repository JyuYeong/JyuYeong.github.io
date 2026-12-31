// 시작과 사용자 동작 처리
import * as S from './store.js';
import * as Sync from './sync.js';
import { alarmHtml, alarmAct, alarmTime, runAlarm, refreshAlarmDlg } from './alarm.js';
import * as Vault from './vault.js';
import { initVaultUi } from './vaultui.js';
import { st, applyDetailMode, clampPanelW, PANEL_DEFAULT_W, DEFAULT_Q, STATUS_LABEL, loadPrefs, savePrefs, persist, persistLogs, persistSlips, liveTasks, taskById, selTask, onSaved } from './state.js';
import { $, esc, ic, stIcon, wide, toast, dlg, openDlg, dlgIs, setDlgBody, openMenu, armed, copyText, download } from './util.js';
import { renderList, renderSide, renderPanel, renderTicker, renderAll, touch, refreshPanelValues, growArea, fitMemos, visibleTasks, tsFootHtml, dueTxt } from './render.js';
import { openComposer, composer, linkTotal, setKind, tl, refreshLinked, refreshSuggest, refreshDateNote, focusLogBody, scrollToLog, relPlan } from './logs.js';
import { applyLgNs, lgNsMsg, finSnap, finishChecks, dropTaskChecks, restoreChecks } from './ns.js';
import { finishMs, msTarget, msAutoBody } from './ms.js';
import { dashOpen, feedMore } from './views.js';
import { openHome } from './today.js';
import { markFiled, lgSlipIds, initSlips } from './slips.js';
import { initGlance } from './glance.js';
import { finishNode } from './flow.js';
import { pullEditor as pullDocEditor, onDocsMerged } from './docs.js';
import { labelsHtml, refreshLabelsDlg, openLabels, openTopicsOf, newLabelDialog, newTopicDialog, filterHtml, settingsHtml, tickerHtml, holidaysHtml, TK_STATE } from './dialogs.js';

const doc = () => st.doc;
const now = () => new Date().toISOString();

const SYNC_LABEL = {
  'needs-auth': ['로그인 필요', 'warn'], syncing: ['동기화 중…', ''], offline: ['오프라인 (대기 중)', ''], error: ['동기화 오류', 'warn'],
};
function renderSyncLabel() {
  const el = $('#syncLabel');
  const stt = Sync.getState();
  let [text, cls] = SYNC_LABEL[stt.status] || [];
  if (stt.status === 'ok') { text = `동기화됨 ${stt.lastSync ? stt.lastSync.slice(-5) : ''}`; cls = 'ok'; }
  if (!text) { text = S.storageOk ? '이 기기에 저장됨' : '저장 불가 (임시)'; cls = S.storageOk ? '' : 'warn'; }
  el.textContent = text;
  el.className = 'sync ' + cls;
  el.title = stt.detail || '';
  if (dlgIs('settings') && !dlg.contains(document.activeElement?.closest('input') || null)) setDlgBody(settingsHtml());
  refreshAlarmDlg();
  if (st.ui.page.kind === 'vault' && !Vault.V.unlocked && !$('#page')?.contains(document.activeElement)) renderList();
}
onSaved(() => { renderSyncLabel(); Sync.schedule(); });

// 다른 기기의 변경이 병합되어 들어왔을 때: 저장하고 다시 그린다 (입력 중인 칸은 건드리지 않음)
async function applyMerged({ core, logs, slips, docs }) {
  if (core) { st.doc = core; await S.save(st.doc); }
  if (logs) { st.logs = logs; const purged = S.purgeDonePlans(st.logs); S.indexLogs(st.logs); await S.saveLogs(st.logs); if (purged) persistLogs(); }
  if (slips) { st.slips = slips; await S.saveSlips(st.slips); }
  if (docs) { st.docs = docs; await S.saveDocs(st.docs); onDocsMerged(); }
  if (!['all', 'none'].includes(st.ui.filter) && !S.labelById(st.doc, st.ui.filter)) st.ui.filter = 'all';
  renderSide(); renderList(); renderTicker();
  const typing = document.activeElement && $('#panel').contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName);
  if (!typing || (st.ui.selectedId && !selTask())) renderPanel();
  const dlgTyping = dlg.contains(document.activeElement?.closest('input, textarea') || null);
  if (!dlgTyping) {
    if (dlgIs('filter')) setDlgBody(filterHtml());
    if (dlgIs('labels')) refreshLabelsDlg();
    if (dlgIs('ticker')) refreshTickerDlg();
    if (dlgIs('holidays')) refreshHolDlg();
  }
}

function goPage(p) {
  st.ui.page = p;
  setRail(false);
  renderList(); renderSide();
  $(p.kind === 'list' ? '#list' : '#page').scrollTop = 0;
}
function setRail(v) { st.ui.railOpen = v; $('.app').classList.toggle('rail-open', v); renderSide(); }
function closePanel() { st.ui.selectedId = null; renderPanel(); renderList(); }
function refreshFilter() { savePrefs(); renderList(); renderSide(); if (dlgIs('filter')) setDlgBody(filterHtml()); }
const tog = (arr, v) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);
const refreshHolDlg = focusSel => { if (dlgIs('holidays')) setDlgBody(holidaysHtml(), focusSel); };
const refreshTickerDlg = focusSel => { if (dlgIs('ticker')) setDlgBody(tickerHtml(), focusSel); };
const tickerById = id => doc().ticker.find(k => k.id === id && !k.deleted_at);
function updateTickerRow(k) {
  const row = dlg.querySelector(`[data-row="${k.id}"]`);
  if (!row) return;
  const [lbl, cls] = TK_STATE[S.tickerState(k, S.nowKST(), doc())];
  const s = row.querySelector('.tkst');
  s.textContent = lbl; s.className = `tkst ${cls}`;
  row.classList.toggle('off', !k.enabled);
  row.querySelector('[data-act="tk-toggle"]').setAttribute('aria-checked', String(k.enabled));
  const cd = row.querySelector('[data-act="tk-clear"][data-v="date"]');
  if (cd) cd.hidden = !(k.start_date || k.expire_date);
  row.querySelector('[data-act="tk-clear"][data-v="daily"]').hidden = !(k.daily_from || k.daily_to);
}

// ---------- Task 변경 ----------
const REVIEW_DAYS = 7;
let delChecks = null; // 마지막으로 지운 Task와 함께 뺀 오늘 할 일 항목 (실행 취소용)
function setStatus(t, v) {
  const was = t.status, snap = finSnap(t);
  t.status = v;
  t.completed_at = v === 'done' ? now() : null;
  // 보류로 들어갈 때 판단일 기본 1주 뒤(지울 수 있음), 나가면 판단일을 지운다
  if (v === 'review' && was !== 'review') { t.review_on = S.addDays(S.todayKST(), REVIEW_DAYS); t.review_kind = 'confirm'; }
  if (v !== 'review') { t.review_on = null; t.review_kind = null; }
  finishChecks(t, snap); // v2.8.29: 완료·취소면 연결된 오늘 할 일도 뺀다
  touch(t);
  if (st.ui.selectedId === t.id) renderPanel();
  else if (v === 'review' && was !== 'review') toast(`보류 · ${+t.review_on.slice(5, 7)}/${+t.review_on.slice(8)}에 다시 판단`, { act: 'open', id: t.id, label: '판단일 바꾸기' });
}
// 이력이 있는 날은 점을 지울 수 없고, 누르면 해당 이력으로 이동한다
// V8.3: 빈 날을 누르면 점만 찍지 않고 그날 작업 이력 작성 창을 연다 (저장하면 그 작업일로 점이 찍힌다).
//       예전에 이력 없이 직접 찍어 둔 점은 누르면 지운다
function openLogsAt(t, date) {
  st.ui.selectedId = t.id; renderPanel(); renderList();
  requestAnimationFrame(() => scrollToLog({ date }));
}
function markDay(t, date, fromPanel = false) {
  if (!t || date > S.todayKST()) return;
  if (S.hasLogOn(t, date)) { openLogsAt(t, date); return; }
  if (t.marked_days.includes(date)) {
    S.toggleMarked(t, date);
    touch(t);
    if (st.ui.selectedId === t.id) renderPanel(fromPanel ? `[data-act="dc-day"][data-d="${date}"]` : undefined);
    toast('이력 없이 찍어 둔 점을 지웠습니다');
    return;
  }
  openComposer(t.id, null, { date });
}

// ---------- 고르는 메뉴 (라벨·주제는 여러 개) ----------
function labelPicker(anchor, t) {
  let armedId = null;
  openMenu(anchor, () => {
    const items = S.liveLabels(doc()).filter(l => !l.archived || t.label_ids.includes(l.id)).map(l => {
      const on = t.label_ids.includes(l.id);
      const lost = on ? S.topicsLostByRemoving(doc(), t, l.id) : [];
      const isArmed = armedId === l.id;
      return {
        label: l.name, check: on, icon: `<span class="dot" style="background:${esc(l.color)}"></span>`, armed: isArmed,
        note: isArmed ? `주제 ${lost.length}개도 함께 해제됩니다 · 다시 누르면 해제` : '',
        onPick: () => {
          if (on && lost.length && armedId !== l.id) { armedId = l.id; return 'keep'; }
          armedId = null;
          S.toggleTaskLabel(doc(), t, l.id);
          if (!on && st.ui.filter === 'none') { /* 미분류 보기에서 라벨을 붙이면 목록에서 빠진다 */ }
          touch(t); refreshPanelValues(t);
          if (!on || !lost.length) return 'keep';
          toast(`라벨과 주제 ${lost.length}개를 해제했습니다`);
          return 'keep';
        },
      };
    });
    if (!items.length) items.push({ label: '아직 라벨이 없습니다', disabled: true });
    items.push({ label: '새 라벨', icon: ic('plus'), add: true, onPick: () => newLabelDialog(t.id) });
    return items;
  });
}
function topicPicker(anchor, t) {
  openMenu(anchor, () => {
    const items = [];
    const ls = S.taskLabels(doc(), t);
    for (const l of ls) {
      const gs = S.topicsOfLabel(doc(), l.id, { archived: true }).filter(g => !g.archived || t.topic_ids.includes(g.id));
      items.push({ head: true, label: l.name, icon: `<span class="dot" style="background:${esc(l.color)}"></span>` });
      gs.forEach(g => items.push({
        label: g.name, sub: g.memo || '', check: t.topic_ids.includes(g.id), icon: ic('tag'),
        onPick: () => { S.toggleTaskTopic(t, g.id); touch(t); refreshPanelValues(t); return 'keep'; },
      }));
      if (!gs.length) items.push({ label: '주제 없음', disabled: true });
    }
    items.push({ label: '새 주제', icon: ic('plus'), add: true, onPick: () => newTopicDialog(t.id, t.label_ids, ls[0]?.id) });
    return items;
  });
}
// v2.8.28: 같은 라벨(하나라도 겹치면)의 Task만, 끝난 Task도 고를 수 있다. 한 Task를 여러 Task의 선행으로 둘 수 있다
function blockerPicker(anchor, t) {
  const pred = t.blocked_by ? taskById(t.blocked_by) : null;
  const shared = c => c.label_ids.some(id => t.label_ids.includes(id));
  const cands = liveTasks().filter(c => c.id !== t.id && shared(c) && !S.wouldCycle(doc(), t.id, c.id));
  const endedAt = c => c.completed_at || c.updated_at || '';
  const open = cands.filter(c => !S.isFin(c)).sort(S.compareDefault);
  const fin = cands.filter(S.isFin).sort((a, b) => endedAt(b).localeCompare(endedAt(a))); // 최근에 끝난 것부터
  const set = id => { t.blocked_by = id; touch(t); renderPanel(); };
  const row = c => ({ label: c.title, sub: c.id, icon: stIcon(S.displayStatus(c)), cur: t.blocked_by === c.id, onPick: () => set(c.id) });
  const items = [{ label: '없음', cur: !pred, onPick: () => set(null) }];
  // 라벨을 바꿔서 이제 다른 라벨이 된 기존 연결은 풀지 않고 따로 보인다
  if (pred && !cands.includes(pred)) items.push({ head: true, label: '지금 연결된 Task (다른 라벨)' }, row(pred));
  if (open.length) items.push({ head: true, label: '끝나지 않은 Task' }, ...open.map(row));
  if (fin.length) items.push({ head: true, label: '종료된 Task' }, ...fin.map(row));
  if (!cands.length) items.push({ label: t.label_ids.length ? '같은 라벨에 고를 수 있는 Task가 없습니다' : '라벨을 먼저 지정하면 같은 라벨의 Task를 고를 수 있습니다', disabled: true });
  openMenu(anchor, items);
}

// ---------- 클릭 ----------
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  const id = el.dataset.id;
  const t = id ? taskById(id) : null;
  const cur = selTask();

  switch (act) {
    case 'filter': st.ui.filter = el.dataset.v; st.ui.page = { kind: 'list', id: null }; setRail(false); renderList(); renderSide(); $('#list').scrollTop = 0; break;

    // 페이지: 대시보드 · 라벨 보기 · 주제 보기
    case 'page-today': goPage({ kind: 'today', id: null }); break;
    case 'glance-go': st.ui.filter = 'all'; goPage({ kind: 'list', id: null }); break;
    case 'page-slips': goPage({ kind: 'slips', id: null }); break;
    case 'page-dash': goPage({ kind: 'dash', id: null }); break;
    case 'label-view': e.stopPropagation(); goPage({ kind: 'label', id }); break;
    case 'topic-view': e.stopPropagation(); goPage({ kind: 'topic', id }); break;
    case 'label-mode': st.ui.labelMode = el.dataset.v === 'all' ? 'all' : 'group'; savePrefs(); renderList(); $(`#page [data-act="label-mode"][data-v="${st.ui.labelMode}"]`)?.focus(); break;
    case 'dash-toggle': dashOpen.has(id) ? dashOpen.delete(id) : dashOpen.add(id); renderList(); $(`#page [data-act="dash-toggle"][data-id="${id}"]`)?.focus(); break;
    case 'go-list': {
      const [kind, sid] = el.dataset.scope.split(':');
      const k = el.dataset.st;
      st.q = { ...DEFAULT_Q, statuses: k === 'all' ? [] : [k], hideDone: k === 'all' ? false : true };
      st.ui.filter = 'all';
      if (kind === 'label') st.ui.filter = sid;
      if (kind === 'topic') { const g = S.topicById(doc(), sid); if (g) { st.ui.filter = g.label_id; st.q.topics = [g.id]; } }
      savePrefs();
      goPage({ kind: 'list', id: null });
      break;
    }
    case 'rail-toggle': setRail(!st.ui.railOpen); break;
    case 'open': st.ui.selectedId = id; renderPanel(); renderList(); break;
    case 'close-panel': closePanel(); break;
    case 'copy-id': e.stopPropagation(); toast((await copyText(id)) ? `${id} 복사됨` : `복사 실패: ${id}`); break;

    // 상태·속성
    case 'menu-status': if (t) openMenu(el, ['todo', 'in_progress', 'review', 'done', 'canceled'].map(v => ({ label: STATUS_LABEL[v], icon: stIcon(v), cur: t.status === v, onPick: () => setStatus(t, v) }))); break;
    case 'set-status': if (cur) setStatus(cur, el.dataset.v); break;
    case 'set-urgency': if (cur) { cur.urgency = el.dataset.v; touch(cur); renderPanel(); } break;
    case 'menu-labels': if (cur) labelPicker(el, cur); break;
    case 'menu-topics': if (cur) topicPicker(el, cur); break;
    case 'menu-blocker': if (cur) blockerPicker(el, cur); break;
    case 'clear-blocker': if (cur) { cur.blocked_by = null; touch(cur); renderPanel(); } break;
    case 'rv-in': if (cur && S.isReview(cur)) { cur.review_on = S.addDays(S.todayKST(), +el.dataset.n); touch(cur); renderPanel(); } break;
    case 'clear-review_on': if (cur) { cur.review_on = null; touch(cur); renderPanel(); } break;
    case 'set-rvkind': if (cur && S.isReview(cur)) { cur.review_kind = el.dataset.v === 'paused' ? 'paused' : 'confirm'; touch(cur); renderPanel(`[data-act="set-rvkind"][data-v="${cur.review_kind}"]`); } break;
    case 'clear-start_date': case 'clear-due_date': {
      if (!cur) break;
      const f = act.slice(6);
      const pd = S.dueOf(cur);
      cur[f] = null;
      if (f === 'due_date') cur.due_time = null;
      const de = S.noteDueChange(cur, pd, null); // 예약 Task는 시작일이 마감이라 시작일을 지워도 마감이 바뀐다
      touch(cur); renderPanel(); askDueWhy(cur, de);
      break;
    }
    case 'toggle-reserve': { // v2.8.12 예약: 켜면 마감일을 비우고(시작일이 마감) 시작~종료 시간을 넣는다
      if (!cur) break;
      const pd = S.dueOf(cur);
      cur.reserve = !cur.reserve;
      cur.due_date = null; cur.due_time = null;
      if (cur.reserve) { if (!cur.start_date) cur.start_date = S.todayKST(); }
      else { cur.start_time = null; cur.end_time = null; }
      const de = S.noteDueChange(cur, pd, null);
      touch(cur); renderPanel('[data-act="toggle-reserve"]'); askDueWhy(cur, de);
      break;
    }
    case 'due-why': { // v2.8.13 마감 변경 이력 줄을 누르면 사유 적기·고치기
      const e = cur && (cur.due_history || []).find(x => x.at === el.dataset.at);
      if (e) askDueWhy(cur, e);
      break;
    }
    case 'due-why-pick': { // 자주 쓰는 사유는 한 번 누르면 바로 저장
      const f = el.closest('form');
      if (f) { f.elements.why.value = el.dataset.v; f.requestSubmit(); }
      break;
    }
    case 'toggle-props': st.ui.propsOpen = !st.ui.propsOpen; savePrefs(); renderPanel('[data-act="toggle-props"]'); break;
    case 'toggle-cal': st.ui.calOpen = !st.ui.calOpen; savePrefs(); renderPanel('[data-act="toggle-cal"]'); break;
    case 'toggle-daycheck': if (cur) { cur.day_check = !cur.day_check; if (cur.day_check) st.ui.calOpen = true; touch(cur); renderPanel('[data-act="toggle-daycheck"]'); } break;
    case 'dc-today': if (t) markDay(t, S.todayKST()); break;
    case 'dc-day': markDay(cur, el.dataset.d, true); break;
    case 'toggle-active': st.ui.activeOpen = !st.ui.activeOpen; savePrefs(); renderList(); $('#list [data-act="toggle-active"]')?.focus(); break;
    case 'delete': {
      if (!t) break;
      t.deleted_at = now(); t.updated_at = t.deleted_at;
      delChecks = { id: t.id, ids: dropTaskChecks(t) }; // v2.8.29: 연결된 오늘 할 일도 함께
      persist();
      if (st.ui.selectedId === id) st.ui.selectedId = null;
      renderAll();
      toast(`삭제했습니다${delChecks.ids.length ? ` · 오늘 할 일 ${delChecks.ids.length}개도 함께 뺐습니다` : ''}`, { act: 'undo', id, label: '실행 취소' });
      break;
    }
    case 'undo': {
      const d = doc().tasks.find(x => x.id === id);
      if (d) { d.deleted_at = null; d.updated_at = now(); if (delChecks?.id === id) restoreChecks(delChecks.ids); delChecks = null; persist(); renderAll(); }
      $('#toast').hidden = true;
      break;
    }

    // 라벨·주제 관리
    case 'labels': if (st.ui.railOpen) setRail(false); openLabels(); break;
    case 'label-topics': openTopicsOf.has(id) ? openTopicsOf.delete(id) : openTopicsOf.add(id); refreshLabelsDlg(`[data-act="label-topics"][data-id="${id}"]`); break;
    case 'label-color': {
      const l = S.labelById(doc(), id);
      if (!l) break;
      l.color = S.PALETTE[(S.PALETTE.indexOf(l.color) + 1) % S.PALETTE.length]; l.updated_at = now();
      persist(); renderAll(); refreshLabelsDlg(`[data-act="label-color"][data-id="${id}"]`);
      break;
    }
    case 'label-up': case 'label-down': {
      if (!S.moveLabel(doc(), id, act === 'label-up' ? -1 : 1)) break;
      persist(); renderAll();
      refreshLabelsDlg();
      const same = dlg.querySelector(`[data-act="${act}"][data-id="${id}"]`);
      (same && !same.disabled ? same : dlg.querySelector(`[data-id="${id}"][data-act^="label-"]:not([disabled])`))?.focus();
      break;
    }
    case 'label-archive': {
      const l = S.labelById(doc(), id);
      if (!l) break;
      l.archived = !l.archived; l.updated_at = now();
      if (l.archived && st.ui.filter === l.id) st.ui.filter = 'all';
      persist(); renderAll(); refreshLabelsDlg();
      break;
    }
    case 'label-del': {
      const l = S.labelById(doc(), id);
      if (!l) break;
      const u = S.labelUsage(doc(), id);
      if (!armed(el, `한 번 더 누르면 삭제 (주제 ${u.topics.length}개 삭제, Task ${u.tasks.length}건에서 해제)`)) { toast(`“${l.name}” 삭제: 주제 ${u.topics.length}개 함께 삭제, Task ${u.tasks.length}건에서 해제 — 한 번 더 누르세요`); break; }
      const r = S.deleteLabel(doc(), l);
      if (st.ui.filter === id) st.ui.filter = 'all';
      st.q.labels = st.q.labels.filter(x => x !== id); savePrefs();
      persist(); renderAll(); refreshLabelsDlg();
      toast(`라벨 “${l.name}” 삭제 (주제 ${r.topics}개, Task ${r.tasks}건에서 해제)`);
      break;
    }
    case 'topic-archive': {
      const g = S.topicById(doc(), id);
      if (!g) break;
      g.archived = !g.archived; g.updated_at = now();
      persist(); renderAll(); refreshLabelsDlg();
      break;
    }
    case 'topic-del': {
      const g = S.topicById(doc(), id);
      if (!g) break;
      if (!armed(el, '한 번 더 누르면 삭제')) { toast('한 번 더 누르면 주제를 삭제합니다'); break; }
      const n = S.deleteTopic(doc(), g);
      st.q.topics = st.q.topics.filter(x => x !== id); savePrefs();
      persist(); renderAll(); refreshLabelsDlg();
      toast(`주제 “${g.name}” 삭제${n ? ` (Task ${n}건에서 해제)` : ''}`);
      break;
    }

    // 필터·뷰
    case 'filter-sheet': openDlg('filter', '필터·정렬', filterHtml()); break;
    case 'q-status': st.q.statuses = tog(st.q.statuses, el.dataset.v); refreshFilter(); break;
    case 'q-urg': st.q.urgencies = tog(st.q.urgencies, el.dataset.v); refreshFilter(); break;
    case 'q-label': st.q.labels = tog(st.q.labels, el.dataset.v); refreshFilter(); break;
    case 'set-qlmode': st.q.labelMode = el.dataset.v; refreshFilter(); break;
    case 'q-topic': st.q.topics = tog(st.q.topics, el.dataset.v); refreshFilter(); break;
    case 'q-due': st.q.due = el.dataset.v; refreshFilter(); break;
    case 'q-sort': st.q.sort = el.dataset.v; refreshFilter(); break;
    case 'q-dir': st.q.dir = el.dataset.v; refreshFilter(); break;
    case 'q-group': st.q.group = el.dataset.v; refreshFilter(); break;
    case 'q-hide': st.q.hideDone = !st.q.hideDone; refreshFilter(); break;
    case 'q-wait': st.q.wait = !st.q.wait; refreshFilter(); break;
    case 'q-ns': st.q.nextStep = !st.q.nextStep; refreshFilter(); break;
    case 'q-reset': st.q = { ...DEFAULT_Q }; st.ui.filter = 'all'; refreshFilter(); break;
    case 'toggle-views': st.ui.viewsOpen = !st.ui.viewsOpen; savePrefs(); renderSide(); break;
    case 'apply-view': {
      setRail(false);
      const v = doc().views.find(x => x.id === id && !x.deleted_at);
      if (!v) break;
      st.q = { ...DEFAULT_Q, ...v.q };
      st.ui.filter = v.filter === 'all' || v.filter === 'none' || S.labelById(doc(), v.filter) ? v.filter : 'all';
      savePrefs(); renderSide(); renderList();
      if (dlgIs('filter')) dlg.close();
      break;
    }
    case 'del-view': {
      const v = doc().views.find(x => x.id === id);
      if (v) { v.deleted_at = now(); v.updated_at = v.deleted_at; persist(); refreshFilter(); renderSide(); }
      break;
    }

    // 티커
    case 'ticker': if (st.ui.railOpen) setRail(false); openDlg('ticker', '티커', tickerHtml()); break;
    case 'set-tkcolor': case 'set-tkpos': {
      const v = el.dataset.v;
      S.setTickerSettings(doc(), act === 'set-tkcolor' ? { color: v } : { position: v });
      persist(); renderTicker();
      refreshTickerDlg(`[data-act="${act}"][data-v="${v}"]`);
      break;
    }
    case 'tk-toggle': { const k = tickerById(id); if (k) { k.enabled = !k.enabled; k.updated_at = now(); persist(); renderTicker(); updateTickerRow(k); } break; }
    case 'tk-level': {
      const k = tickerById(id);
      if (!k || S.tickerLevel(k) === el.dataset.v) break;
      k.level = el.dataset.v; k.updated_at = now();
      persist(); renderTicker();
      el.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === el)));
      break;
    }
    case 'tk-clear': { // 기간(항상) 또는 매일 시간대(종일) 지우기
      const k = tickerById(id);
      if (!k) break;
      const fs = el.dataset.v === 'date' ? ['start_date', 'expire_date'] : ['daily_from', 'daily_to'];
      fs.forEach(f => { k[f] = null; const inp = el.closest('.tw')?.querySelector(`[data-kf="${f}"]`); if (inp) inp.value = ''; });
      k.updated_at = now(); persist(); renderTicker(); updateTickerRow(k);
      toast(el.dataset.v === 'date' ? '기간을 지웠습니다 — 켜 두는 동안 항상 표시' : '시간대를 지웠습니다 — 하루 종일 표시');
      break;
    }
    case 'tk-del': {
      const k = tickerById(id);
      if (!k || !armed(el, '한 번 더 누르면 삭제')) break;
      k.deleted_at = now(); k.updated_at = k.deleted_at;
      persist(); renderTicker(); refreshTickerDlg('#tkForm input');
      break;
    }

    // 설정
    case 'settings': {
      if (st.ui.railOpen) setRail(false);
      openDlg('settings', '설정', settingsHtml());
      if (settingsHtml.persisted === undefined && navigator.storage?.persisted) {
        navigator.storage.persisted().then(v => { settingsHtml.persisted = v; if (dlgIs('settings')) setDlgBody(settingsHtml()); });
      }
      break;
    }
    case 'alarm': openDlg('alarm', '알림', alarmHtml()); break;
    case 'al-on': case 'al-grant': case 'al-test': alarmAct(act); break;
    case 'holidays': openDlg('holidays', '공휴일', holidaysHtml()); break;
    case 'hol-del': S.removeHoliday(doc(), id); persist(); renderList(); renderPanel(); refreshHolDlg('#holForm input[name="date"]'); break;
    case 'set-dmode': st.ui.detailMode = el.dataset.v; savePrefs(); renderPanel(); setDlgBody(settingsHtml(), `[data-act="set-dmode"][data-v="${el.dataset.v}"]`); break;
    case 'toggle-showactive': st.ui.showActive = !st.ui.showActive; savePrefs(); renderList(); setDlgBody(settingsHtml(), '[data-act="toggle-showactive"]'); break;
    case 'export-json': download(`tm2-backup-${S.todayKST().replaceAll('-', '')}.json`, JSON.stringify({ core: doc(), logs: st.logs, slips: st.slips, docs: st.docs }, null, 2)); break;
    case 'wipe': if (armed(el, '정말 삭제합니다 — 한 번 더 누르세요')) { Sync.resetSeen(); await S.clearAll(); location.reload(); } break;
    case 'close-dlg': dlg.close(); break;

    // 작업 이력
    case 'log-new': if (cur) openComposer(cur.id); break;
    case 'log-menu': { const l = S.logById(st.logs, id); if (l && cur) logMenu(el, l); break; }
    case 'log-undo': {
      const [lid, tid] = id.split('|');
      const l = st.logs.logs.find(x => x.id === lid);
      if (!l) break;
      if (tid) { if (!l.task_ids.includes(tid)) l.task_ids.push(tid); }
      l.deleted_at = null; l.updated_at = now();
      S.indexLogs(st.logs); persistLogs(); renderList(); renderPanel();
      $('#toast').hidden = true;
      break;
    }
    case 'lg-link': { const k = LINK_KEY[el.dataset.type] || 'taskIds'; if (!composer[k].includes(id)) composer[k].push(id); composer.query = ''; $('#lgSearch').value = ''; refreshLinked(); $('#lgSearch').focus(); break; }
    case 'lg-unlink': { const k = LINK_KEY[el.dataset.type] || 'taskIds'; if (linkTotal() > 1) { composer[k] = composer[k].filter(x => x !== id); refreshLinked(); } break; }
    case 'log-new-for': openComposer({ labelIds: el.dataset.label ? [el.dataset.label] : [], topicIds: el.dataset.topic ? [el.dataset.topic] : [] }); break;
    case 'feed-log-menu': { const l = S.logById(st.logs, id); if (l) feedLogMenu(el, l); break; }
    case 'feed-more': feedMore(); renderList(); break;
    case 'lg-day': $('#lgDate').value = el.dataset.d; refreshDateNote(); break;
    case 'lg-kind': setKind(el.dataset.v); break;
    case 'plan-done': { const l = S.logById(st.logs, id); if (l && S.isPlan(l) && !S.planDone(l)) openComposer(PLAN_TARGET(l), null, { planId: l.id }); break; }
    case 'q-plan': st.q.plan = !st.q.plan; refreshFilter(); break;
    case 'tl-filter': tl.filter = el.dataset.v; renderPanel('[data-act="tl-filter"][aria-pressed="true"]'); break;
    case 'sync-click': if (Sync.getState().signedIn) Sync.syncNow(); else openDlg('settings', '설정', settingsHtml()); break;
    case 'sign-in': Sync.signIn(); break;
    case 'sign-out': if (armed(el, '한 번 더 누르면 동기화 중지')) { Sync.signOut(); toast('동기화를 중지했습니다. 이 기기의 데이터는 그대로 남아 있습니다.'); } break;
    case 'sync-now': Sync.syncNow(); break;
  }
});

document.addEventListener('pointerdown', e => { if (st.ui.railOpen && !e.target.closest('#side')) setRail(false); });
$('#backdrop').addEventListener('click', closePanel);
$('#swHide').addEventListener('click', () => { st.q.hideDone = !st.q.hideDone; savePrefs(); renderList(); });
// v2.8.18: 목록을 제목 줄만 보기 ↔ 펼쳐 보기 (기기별 기억)
$('#btnCompact').addEventListener('click', () => { st.ui.compact = !st.ui.compact; savePrefs(); renderList(); });
$('#ticker').addEventListener('click', e => e.currentTarget.classList.toggle('paused'));

// ---------- 입력 (자동 저장) ----------
document.addEventListener('input', e => {
  const f = e.target.dataset?.f;
  if (!f || !e.target.closest('#panel')) return;
  const t = selTask();
  if (!t) return;
  const v = e.target.value;
  if (f === 'title' || f === 'memo') {
    const one = v.replace(/[\r\n]+/g, ' ');
    if (one !== v) e.target.value = one;
    if (f === 'title') { if (one.trim()) { t.title = one.trim(); touch(t); } }
    else { t.memo = one; touch(t); }
    growArea(e.target);
  }
});
document.addEventListener('keydown', e => {
  // 가운데 창·시트로 연 상세는 Esc로 닫는다 (다이얼로그·메뉴가 열려 있으면 그쪽이 먼저)
  if (e.key === 'Escape' && document.body.classList.contains('sheet-open') && !dlg.open && !document.querySelector('#menuRoot .pop')) { closePanel(); return; }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.closest?.('#lgEd')) { e.preventDefault(); $('#logForm')?.requestSubmit(); return; }
  if (e.key === 'Enter' && e.target.id === 'lgSearch') { e.preventDefault(); $('#lgSug .sug')?.click(); return; }
  if (e.key === 'Enter' && e.target.matches?.('#f-title, #f-memo')) { e.preventDefault(); e.target.blur(); }
});
document.addEventListener('change', e => {
  const f = e.target.dataset?.f;
  if (!f || !e.target.closest('#panel')) return;
  const t = selTask();
  if (!t) return;
  const v = e.target.value;
  if (f === 'title' && !v.trim()) { e.target.value = t.title; return; }
  const pd = S.dueOf(t);
  if (f === 'start_date' || f === 'due_date') {
    t[f] = v || null;
    if (f === 'due_date') t.due_time = null; // 마감 시각은 v2.8.12부터 쓰지 않는다
    const de = S.noteDueChange(t, pd, null);
    touch(t); renderPanel(); askDueWhy(t, de);
  } else if (f === 'review_on') { t.review_on = v || null; touch(t); renderPanel();
  } else if (f === 'start_time' || f === 'end_time') { t[f] = v || null; touch(t); renderPanel(); }
});

// ---------- 다이얼로그 입력 ----------
dlg.addEventListener('change', e => {
  const d = e.target.dataset || {};
  if (d.lid) { // 라벨 이름·메모
    const l = S.labelById(doc(), d.lid);
    if (!l) return;
    if (d.lf === 'name') {
      const name = e.target.value.trim().slice(0, 40);
      const dup = name && S.liveLabels(doc()).some(x => x.id !== l.id && x.name.toLowerCase() === name.toLowerCase());
      if (!name || dup) { e.target.value = l.name; if (dup) toast('같은 이름의 라벨이 있습니다'); return; }
      l.name = name;
    } else l.memo = e.target.value.trim().slice(0, 200);
    l.updated_at = now(); persist(); renderAll();
  } else if (d.gid) { // 주제 이름·메모
    const g = S.topicById(doc(), d.gid);
    if (!g) return;
    if (d.gf === 'name') {
      const name = e.target.value.trim().slice(0, 60);
      const dup = name && S.topicsOfLabel(doc(), g.label_id, { archived: true }).some(x => x.id !== g.id && x.name.toLowerCase() === name.toLowerCase());
      if (!name || dup) { e.target.value = g.name; if (dup) toast('같은 라벨에 같은 이름의 주제가 있습니다'); return; }
      g.name = name;
    } else g.memo = e.target.value.trim().slice(0, 200);
    g.updated_at = now(); persist(); renderList(); renderPanel();
  } else if (d.kid) { // 티커 문장
    const k = tickerById(d.kid);
    if (!k) return;
    const v = e.target.value;
    if (d.kf === 'text') { const s = v.trim().slice(0, 120); if (!s) { e.target.value = k.text; return; } k.text = s; }
    else if (['start_date', 'expire_date', 'daily_from', 'daily_to'].includes(d.kf)) {
      k[d.kf] = v || null;
      if (k.start_date && k.expire_date && k.start_date > k.expire_date) toast('시작일이 종료일보다 늦어 이 문장은 표시되지 않습니다');
    }
    else if (d.kf === 'when') { // v2.8.23 표시 방식: 처음 고르면 무난한 값을 넣어 둔다
      if (v === 'date') delete k.when; else k.when = v;
      if (v === 'week' && !Number.isInteger(k.w_from)) { k.w_from = 4; k.w_to = 5; }
      if (v === 'month' && !Number.isInteger(k.m_from)) { k.m_from = 1; k.m_to = 5; }
      k.updated_at = now(); persist(); renderTicker(); refreshTickerDlg(`[data-kid="${k.id}"][data-kf="when"]`);
      return;
    }
    else if (['w_from', 'w_to', 'm_from', 'm_to'].includes(d.kf)) k[d.kf] = +v;
    else if (d.kf === 'rep_sid') k.rep_sid = v || null;
    else return;
    k.updated_at = now(); persist(); renderTicker(); updateTickerRow(k);
  }
});
dlg.addEventListener('change', e => { if (e.target.dataset.al) alarmTime(e.target.dataset.al, e.target.value); });
dlg.addEventListener('input', e => {
  if (e.target.id === 'lgSearch') { composer.query = e.target.value; refreshSuggest(); return; }
  if (e.target.id === 'lgDate') { refreshDateNote(); return; }
  if (e.target.dataset.lgslip) { composer.slipPick.set(e.target.dataset.lgslip, e.target.checked); return; }
  if (e.target.id !== 'q-text') return;
  st.q.text = e.target.value.trim(); savePrefs(); renderList();
  const b = dlg.querySelector('[data-act=close-dlg].primary');
  if (b) b.textContent = `${visibleTasks().length}건 보기`;
});
function saveLog(f) {
  const fd = new FormData(f);
  let body = String(fd.get('body') || '').replace(/\s+$/, '');
  const date = String(fd.get('work_date') || '');
  // v2.8.26: 마일스톤 단계 완료로 연 창
  const msx = composer.ms ? msTarget(composer.ms) : null;
  if (composer.ms && !msx) { toast('이 단계는 이미 처리됐거나 지워졌습니다'); dlg.close(); return; }
  if (msx && composer.msMode === 'link') {
    const l = composer.msLog ? S.logById(st.logs, composer.msLog) : null;
    if (!l) { toast('연결할 이력을 고르세요'); return; }
    if (!date || date > S.todayKST()) { toast('완료일은 오늘 이전이어야 합니다'); return; }
    dlg.close();
    finishMs(msx.t, msx.m, date, l, { linked: true });
    renderList();
    return;
  }
  if (msx && !body.trim()) body = msAutoBody(msx.m.name);
  if (!body.trim()) { toast('내용을 입력하세요'); focusLogBody(); return; }
  const kind = composer.kind;
  let l = composer.editId ? S.logById(st.logs, composer.editId) : null;
  if (!date) { toast('날짜를 입력하세요'); return; }
  if (kind === 'plan') {
    // 계획의 목표일은 오늘부터 (수정 중인 계획이 원래 지난 날짜였으면 그대로 둘 수 있다)
    if (date < S.todayKST() && !(l && S.isPlan(l) && l.work_date === date)) { toast('계획의 목표일은 오늘 이후여야 합니다'); return; }
  } else if (date > S.todayKST()) { toast(kind === 'event' ? '이벤트 날짜는 오늘 이전이어야 합니다' : '작업일은 오늘 이전이어야 합니다'); return; }
  const ids = composer.taskIds.filter(id => taskById(id));
  const lids = composer.labelIds.filter(id => S.labelById(doc(), id));
  const gids = composer.topicIds.filter(id => S.topicById(doc(), id));
  const n = ids.length + lids.length + gids.length;
  if (!n) { toast('연결할 라벨·주제·Task가 없습니다'); return; }
  const links = { task_ids: ids, label_ids: lids, topic_ids: gids };
  const fromSlips = !l && composer.slipIds?.length ? [...composer.slipIds] : [];
  const withSlips = l ? [] : lgSlipIds(composer, date); // v2.8.22: 창에서 켜 둔 "함께 정리할 쪽지"
  if (l) S.updateLog(st.logs, l, { body, work_date: date, kind, ...links, ...(kind !== 'plan' ? { done_at: null, done_log_id: null } : {}) });
  else l = S.createLog(st.logs, { work_date: date, body, kind, ...links });
  // 계획에서 "작업으로 기록"한 것이면 원래 계획은 지운다 (v2.8.11: 예전엔 "계획 ✓"로 남겼다)
  const plan = composer.planId ? S.logById(st.logs, composer.planId) : null;
  if (plan && plan.id !== l.id) S.deleteLog(st.logs, plan);
  const filedN = fromSlips.length ? markFiled(fromSlips, l.id) : 0;
  const withN = withSlips.length ? markFiled(withSlips, l.id, links) : 0; // V8: 쪽지에서 만든 초안이면 쪽지를 정리됨으로
  // 대기 중인 Task에 처음 "작업" 이력을 남기면 진행 중으로 ("이벤트"·"계획"은 상태를 바꾸지 않음)
  const moved = kind === 'work' ? ids.map(taskById).filter(t => t.status === 'todo') : [];
  moved.forEach(t => { t.status = 'in_progress'; t.completed_at = null; t.updated_at = now(); });
  // V7.7 다음 스텝 → v2.8.13 Next step (연결 Task가 하나일 때만 입력칸이 보인다)
  const nsT = kind === 'plan' ? null : applyLgNs();
  if (nsT) nsT.updated_at = now();
  if (moved.length || nsT) persist();
  persistLogs();
  dlg.close();
  if (msx) {
    finishMs(msx.t, msx.m, date, l, { extra: (withN ? ` · 쪽지 ${withN}장 정리됨` : '') + (nsT ? ' · ' + lgNsMsg() : '') });
    renderList();
    return;
  }
  const flMsg = composer.flow && !composer.editId ? finishNode(composer.flow.fid, composer.flow.nid, date, [l.id]) : ''; // v2.8.27
  composer.flow = null;
  renderList(); renderPanel();
  if (flMsg) { toast(flMsg); return; }
  const lid = l.id;
  requestAnimationFrame(() => { if (!scrollToLog({ id: lid })) flashFeed(lid); });
  const nsMsg = (withN ? ` · 쪽지 ${withN}장 정리됨` : '') + (nsT ? ' · ' + lgNsMsg() : '');
  if (filedN) { toast(`저장했습니다 · 쪽지 ${filedN}장 정리됨`); return; }
  if (plan) { toast('작업으로 기록했습니다 · 계획은 지웠습니다' + nsMsg); return; }
  if (kind === 'plan') { toast(`계획을 저장했습니다 · ${relPlan(date, S.todayKST())} 예정`); return; }
  toast((moved.length ? `저장했습니다 · ${moved.length > 1 ? `Task ${moved.length}건을` : '상태를'} “진행 중”으로 바꿨습니다` : (n > 1 ? `${n}곳에 연결해 저장했습니다` : '저장했습니다')) + nsMsg);
}
const LINK_KEY = { task: 'taskIds', label: 'labelIds', topic: 'topicIds' };
// 라벨 보기·주제 보기의 이력 모아 보기에서: 수정·삭제
// 계획의 연결 그대로 작업 이력 창을 연다
const PLAN_TARGET = l => ({ taskIds: l.task_ids.filter(id => taskById(id)), labelIds: (l.label_ids || []).filter(id => S.labelById(doc(), id)), topicIds: (l.topic_ids || []).filter(id => S.topicById(doc(), id)) });
function feedLogMenu(anchor, l) {
  let armedDel = false;
  openMenu(anchor, () => [
    { label: '수정', onPick: () => openComposer(null, l.id) },
    ...(S.isPlan(l) && !S.planDone(l) ? [{ label: '작업으로 기록', note: '이 계획을 초안으로 작업 이력을 쓰고, 저장하면 계획은 지움', onPick: () => openComposer(PLAN_TARGET(l), null, { planId: l.id }) }] : []),

    { label: armedDel ? '한 번 더 누르면 삭제' : '이력 삭제', armed: armedDel, note: S.logLinkCount(l) > 1 && armedDel ? `연결된 ${S.logLinkCount(l)}곳 모두에서 사라집니다` : '', onPick: () => {
      if (!armedDel) { armedDel = true; return 'keep'; }
      S.deleteLog(st.logs, l); persistLogs(); renderList(); renderPanel();
      toast('이력을 삭제했습니다', { act: 'log-undo', id: l.id, label: '실행 취소' });
    } },
  ]);
}
function flashFeed(id) {
  const el = $(`#flog-${id}`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600);
}
function logMenu(anchor, l) {
  const t = selTask();
  let armedDel = false;
  openMenu(anchor, () => [
    { label: '수정', onPick: () => openComposer(t.id, l.id) },
    ...(S.isPlan(l) && !S.planDone(l) ? [{ label: '작업으로 기록', note: '이 계획을 초안으로 작업 이력을 쓰고, 저장하면 계획은 지움', onPick: () => openComposer(PLAN_TARGET(l), null, { planId: l.id }) }] : []),

    ...(S.logLinkCount(l) > 1 ? [{ label: '이 Task에서만 빼기', note: `다른 연결 ${S.logLinkCount(l) - 1}곳에는 남습니다`, onPick: () => { S.detachLog(st.logs, l, t.id); persistLogs(); renderList(); renderPanel(); toast('이 Task에서 뺐습니다', { act: 'log-undo', id: l.id + '|' + t.id, label: '실행 취소' }); } }] : []),
    { label: armedDel ? '한 번 더 누르면 삭제' : '이력 삭제', armed: armedDel, note: S.logLinkCount(l) > 1 && armedDel ? `연결된 ${S.logLinkCount(l)}곳 모두에서 사라집니다` : '', onPick: () => {
      if (!armedDel) { armedDel = true; return 'keep'; }
      S.deleteLog(st.logs, l); persistLogs(); renderList(); renderPanel();
      toast('이력을 삭제했습니다', { act: 'log-undo', id: l.id, label: '실행 취소' });
    } },
  ]);
}

// ---------- 마감 변경 사유 (v2.8.13) ----------
// 마감 변경이 이력에 남으면(만든 날·처음 정함·같은 날 원래대로 되돌림은 제외) 바로 사유를 묻는다. 닫으면 사유 없이 남고,
// 나중에 상세 맨 아래 이력 줄을 눌러 적을 수 있다. 같은 날 다시 고치면 앞서 적은 사유가 미리 채워진다
const DUE_WHY_PRESETS = ['오늘 시간 부족', '다른 일 우선', '회신·자료 대기', '일정 재조율'];
function askDueWhy(t, e) {
  if (!t || !e) return;
  const fd = e.from && e.from.slice(0, 10), td = e.to && e.to.slice(0, 10);
  const n = fd && td ? S.dayDiff(fd, td) : 0;
  const delta = n ? ` <span class="${n > 0 ? 'late' : ''}">(${n > 0 ? '+' : '−'}${Math.abs(n)}일)</span>` : '';
  openDlg('duewhy', '마감 변경 사유', `<form id="dueWhyForm" class="dwhy" data-task="${t.id}" data-at="${esc(e.at)}" autocomplete="off">
    <p class="chg">${esc(t.title)}<br>${esc(dueTxt(e.from))} → ${esc(dueTxt(e.to))}${delta}</p>
    <input class="in" name="why" maxlength="${S.DUE_WHY_MAX}" placeholder="왜 바꾸나요? (짧게)" aria-label="변경 사유" enterkeyhint="done" value="${esc(e.why || '')}">
    <div class="chips2">${DUE_WHY_PRESETS.map(v => `<button type="button" class="chip" data-act="due-why-pick" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>
    <div class="acts"><button type="button" class="btn" data-act="close-dlg">${e.why ? '닫기' : '사유 없이'}</button><button type="submit" class="btn primary">저장</button></div>
  </form>`);
  const inp = $('#dueWhyForm input');
  inp.focus(); inp.select();
}

dlg.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'logForm') { saveLog(f); return; }
  const fd = new FormData(f);
  if (f.id === 'dueWhyForm') {
    const t = taskById(f.dataset.task);
    if (t && S.setDueWhy(t, f.dataset.at, fd.get('why'))) { touch(t); if (st.ui.selectedId === t.id) renderPanel(); }
    dlg.close();
    return;
  }
  if (f.id === 'holForm') {
    const r = S.addHoliday(doc(), fd.get('date'), fd.get('name'));
    if (r.error) { toast(r.error); return; }
    persist(); renderList(); renderPanel(); refreshHolDlg('#holForm input[name="date"]');
  } else if (f.id === 'tkForm') {
    if (S.createTicker(doc(), fd.get('text'))) { persist(); renderTicker(); refreshTickerDlg('#tkForm input'); }
  } else if (f.id === 'viewForm') {
    const v = S.saveView(doc(), fd.get('name'), st.ui.filter, st.q);
    if (v) { persist(); refreshFilter(); renderSide(); toast(`뷰 “${v.name}” 저장됨`); }
  } else if (f.id === 'newLabelMgr' || f.id === 'newLabelForm') {
    const r = S.addLabel(doc(), fd.get('name'));
    if (r.error) { toast(r.error); return; }
    if (r.existed) toast(`같은 이름의 라벨 “${r.label.name}”가 있어 그것을 사용합니다`);
    const forTask = f.dataset.task && taskById(f.dataset.task);
    if (forTask && !forTask.label_ids.includes(r.label.id)) { forTask.label_ids.push(r.label.id); forTask.updated_at = now(); }
    persist(); renderAll();
    if (f.id === 'newLabelMgr') refreshLabelsDlg('#newLabelMgr input'); else dlg.close();
  } else if (f.dataset.newtopic || f.id === 'newTopicForm') {
    const lid = f.dataset.newtopic || String(fd.get('label'));
    const r = S.addTopic(doc(), lid, fd.get('name'), fd.get('memo') || '');
    if (r.error) { toast(r.error); return; }
    if (r.existed) toast(`같은 이름의 주제 “${r.topic.name}”가 있어 그것을 사용합니다`);
    const forTask = f.dataset.task && taskById(f.dataset.task);
    if (forTask && forTask.label_ids.includes(lid) && !forTask.topic_ids.includes(r.topic.id)) { forTask.topic_ids.push(r.topic.id); forTask.updated_at = now(); }
    persist(); renderAll();
    if (f.dataset.newtopic) refreshLabelsDlg(`[data-newtopic="${lid}"] input`); else dlg.close();
  }
});

// ---------- 빠른 추가 ----------
// V8.5: ">" 버튼(또는 Shift+Enter)은 만들고 바로 상세를 연다
let quickDetail = false;
$('#quickInput').addEventListener('keydown', e => { if (e.key === 'Enter' && e.shiftKey && !e.isComposing) { e.preventDefault(); quickDetail = true; $('#quick').requestSubmit(); } });
$('#quick').addEventListener('submit', e => {
  e.preventDefault();
  const detail = quickDetail || e.submitter?.value === 'detail';
  quickDetail = false;
  const input = $('#quickInput');
  const title = input.value.trim();
  if (!title) return;
  // 지금 보고 있는 라벨·주제를 붙여서 만든다
  const p = st.ui.page, f = st.ui.filter;
  let fields = { label_ids: f !== 'all' && f !== 'none' ? [f] : [] };
  if (p.kind === 'label') fields = { label_ids: p.id !== 'none' && S.labelById(doc(), p.id) ? [p.id] : [] };
  if (p.kind === 'topic') { const g = S.topicById(doc(), p.id); fields = g ? { label_ids: [g.label_id], topic_ids: [g.id] } : {}; }
  if (p.kind === 'flow') { const f = S.flowById(doc(), p.id); fields = f?.label_id ? { label_ids: [f.label_id] } : {}; }
  if (p.kind === 'dash') fields = {};
  const t = S.createTask(doc(), { title, ...fields });
  input.value = '';
  persist(); renderSide(); renderList();
  if (detail) {
    st.ui.selectedId = t.id; renderPanel(); renderList();
    input.blur();
    // PC는 메모 칸으로 바로 (휴대폰은 키보드가 덮지 않게 포커스하지 않는다)
    if (innerWidth >= 700) requestAnimationFrame(() => $('#f-memo')?.focus());
    return;
  }
  if (p.kind === 'list') $('#list').scrollTop = 0;
  else toast(`“${t.title}” 추가됨`, { act: 'open', id: t.id, label: '열기' });
});

// ---------- 휴대폰 아래 창: 쓸어내려 닫기 ----------
// 손잡이·머리줄은 어디서든, 본문은 맨 위까지 올라가 있을 때만 아래로 끌면 창이 따라 내려온다.
// 충분히 내리거나(높이의 25% 또는 140px) 빠르게 튕기면 닫고, 아니면 제자리로. 끄는 동안은 새로고침 제스처를 막는다
(() => {
  const panel = $('#panel'), bd = $('#backdrop');
  const NO_DRAG = 'input,textarea,select,[contenteditable="true"],.mslist.editing';
  let g = null;
  const reset = () => { panel.style.transition = panel.style.transform = bd.style.transition = bd.style.opacity = ''; };
  panel.addEventListener('touchstart', e => {
    g = null;
    if (e.touches.length !== 1 || !document.body.classList.contains('dm-sheet') || !document.body.classList.contains('sheet-open')) return;
    const tgt = e.target, pb = panel.querySelector('.pb');
    const head = !!tgt.closest('.sgrip,.ph');
    if (!head) {
      if (!pb || !pb.contains(tgt) || pb.scrollTop > 0 || tgt.closest(NO_DRAG)) return;
    }
    const p = e.touches[0];
    g = { x: p.clientX, y: p.clientY, t: e.timeStamp, on: false, dy: 0, head, pb, lastY: p.clientY, lastT: e.timeStamp, v: 0 };
  }, { passive: true });
  panel.addEventListener('touchmove', e => {
    if (!g) return;
    const p = e.touches[0], dx = p.clientX - g.x, dy = p.clientY - g.y;
    if (!g.on) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) { g = null; return; }
      if (dy < -6) { g = null; return; }            // 위로 밀면 평소처럼 스크롤
      if (dy < 8) return;
      if (!g.head && g.pb.scrollTop > 0) { g = null; return; }
      g.on = true; g.y0 = p.clientY;
      panel.style.transition = 'none'; bd.style.transition = 'none';
    }
    e.preventDefault();
    g.dy = Math.max(0, p.clientY - g.y0);
    const dt = e.timeStamp - g.lastT;
    if (dt > 0) { g.v = (p.clientY - g.lastY) / dt; g.lastY = p.clientY; g.lastT = e.timeStamp; }
    panel.style.transform = `translateY(${g.dy}px)`;
    bd.style.opacity = String(Math.max(0.15, 1 - g.dy / panel.offsetHeight));
  }, { passive: false });
  const end = () => {
    if (!g) return;
    const { on, dy, v } = g; g = null;
    if (!on) return;
    const h = panel.offsetHeight;
    if (dy > Math.min(140, h * 0.25) || (v > 0.6 && dy > 40)) {
      panel.style.transition = 'transform .16s ease-in'; bd.style.transition = 'opacity .16s ease-in';
      panel.style.transform = 'translateY(105%)'; bd.style.opacity = '0';
      setTimeout(() => { closePanel(); reset(); }, 170);
    } else {
      panel.style.transition = 'transform .18s ease'; bd.style.transition = 'opacity .18s ease';
      panel.style.transform = ''; bd.style.opacity = '';
      setTimeout(reset, 200);
    }
  };
  panel.addEventListener('touchend', end);
  panel.addEventListener('touchcancel', end);
})();

// ---------- 오른쪽 패널 폭 조절 (마우스·터치 드래그, 두 번 누르면 기본 폭) ----------
const grip = $('#pgrip');
grip.addEventListener('pointerdown', e => {
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  document.body.classList.add('resizing');
  const move = ev => { st.ui.panelW = clampPanelW(innerWidth - ev.clientX); applyDetailMode(); };
  const up = () => {
    grip.removeEventListener('pointermove', move);
    document.body.classList.remove('resizing');
    savePrefs(); fitMemos();
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up, { once: true });
  grip.addEventListener('pointercancel', up, { once: true });
});
grip.addEventListener('dblclick', () => { st.ui.panelW = PANEL_DEFAULT_W; applyDetailMode(); savePrefs(); fitMemos(); });
grip.addEventListener('keydown', e => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  st.ui.panelW = clampPanelW((st.ui.panelW || PANEL_DEFAULT_W) + (e.key === 'ArrowLeft' ? 24 : -24));
  applyDetailMode(); savePrefs();
});

let tkResize, memoW = 0;
addEventListener('resize', () => {
  const sz = $('#scrSize');
  if (sz) sz.textContent = `${innerWidth} × ${innerHeight}`;
  document.body.classList.toggle('sheet-open', !!st.ui.selectedId && applyDetailMode() !== 'side');
  clearTimeout(tkResize);
  tkResize = setTimeout(() => renderTicker(), 200);
});
new ResizeObserver(es => {
  const w = Math.round(es[0].contentRect.width);
  if (w === memoW) return;
  memoW = w;
  clearTimeout(fitMemos.tm); fitMemos.tm = setTimeout(fitMemos, 120);
}).observe($('#list'));

// ---------- 시작 ----------
(async function init() {
  st.doc = await S.load();
  st.logs = await S.loadLogs();
  const purgedPlans = S.purgeDonePlans(st.logs); // v2.8.11: 예전에 "계획 ✓"로 남긴 계획 정리 (삭제 표시라 동기화로 다른 기기에도)
  st.slips = await S.loadSlips();
  st.docs = await S.loadDocs();
  await Vault.loadVault();
  initVaultUi({ render: () => { renderList(); renderSide(); }, syncInfo: () => ({ ...Sync.getState(), resolveConflict: Sync.resolveVaultConflict }) });
  Vault.onVaultChange(what => {
    if (what === 'saved' || what === 'meta') Sync.schedule(1500);
    if (what === 'unlock') Sync.schedule(300); // 잠긴 동안 미뤄 둔 병합을 바로 처리
    if (what !== 'saved' && ['vault', 'label'].includes(st.ui.page.kind)) { renderList(); renderSide(); }
  });
  loadPrefs();
  if (new URLSearchParams(location.search).get('go') === 'home') { // v2.8.21: 앱 아이콘 길게 누르기 → 주기 관리
    st.ui.page = { kind: 'today', id: null }; openHome();
    history.replaceState(null, '', location.pathname);
  }
  renderAll();
  Sync.init({ getCore: () => st.doc, getLogs: () => st.logs, getSlips: () => st.slips, getDocs: () => { pullDocEditor(); return st.docs; }, apply: applyMerged, onStatus: renderSyncLabel, onSynced: () => runAlarm() });
  if (purgedPlans) persistLogs();
  initSlips();
  initGlance();
  renderSyncLabel();
  navigator.storage?.persist?.().then(v => { settingsHtml.persisted = v; }).catch(() => {});
  setInterval(() => { renderList(); renderSide(); renderTicker(); }, 60000);
  // v2.8.14: 앱으로 돌아오면 사이드도 다시 그린다 (자정을 넘겼으면 그날 할 일이 올라오고 빨간 점이 바뀐다)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { renderTicker(); renderList(); renderSide(); } });
})();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && st.doc) { persist(true); persistLogs(true); persistSlips(true); } });
addEventListener('pagehide', () => { if (st.doc) { persist(true); persistLogs(true); persistSlips(true); } });
