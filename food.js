import { buildFrame, CMD, GAP_MS, parseFrames, READ, sampleWindow, toGrams, WRITE } from './dot-protocol.js';
import {setPwaBusy} from './pwa-update.js';

import {formatChinaParts} from './gitee.js';
import {syncFoodPending} from './food-sync.js';
import {CONFIRM_MS, foodGroups, makeFoodEvent, OPEN_MS, recentLabels} from './food-events.js';

const COPY = {
  title:'食物 · 凛', food:'食物', scale:'体重', tape:'软尺', settings:'设置',
  weigh:'称重', today:'今天', before:'吃前', after:'吃后', net:'净重', single:'直接记净重',
  weighAction:{before:'记下吃前', after:'记下吃后', single:'记下净重'},
  label:'食物名称', placeholder:'写菜名，如牛肉饭（可不填）', unnamed:'未命名',
  emptyBowl:'放的是空碗', bowlHint:'吃光了，就把空碗放上去', finished:'吃光了', bowl:'空碗',
  livePrefix:(label,g) => `${label} 吃前 ${g} g`, liveEaten:'，这次吃了 ', liveHeavy:'比吃前还重',
  connect:'连接秤', waitScale:'等秤醒来', waitConnect:'等秤连上', sleeping:'秤在休眠',
  connected:'Dot', disconnect:'断开连接', wakeHint:'按一下秤的开关就行',
  firstHint:'先点下面的按钮连上秤', hint:'醒来会自动连上，不用重新选秤。连碗一起称，不用去皮。',
  firstBody:'连碗一起称，不用去皮。', activeTitle:'进行中', doneTitle:'已完成', editHint:'点一条可修改',
  finishedCount:'称完', total:'共吃', allSynced:'✓ 全部', countPending:n => `待上传 ${n}`, retrySummary:'点此补传',
  noDone:'今天还没有称完的', noActive:'没有待称吃后的', goAfter:'去称吃后',
  historyTitle:'全部记录', legacyTitle:'旧版记录（仅本机）', debug:'蓝牙调试日志', copy:'复制调试日志',
  cancelPair:'取消这份', reweigh:'重称吃后', void:'作废这条', dismiss:'取消', confirmAfterAction:'确认记下吃后',
  synced:'已传给凛', pendingShort:'待上传', uploading:'上传中…', delivered:'已传给凛，记账时会问你要不要用',
  pending:'待上传（有网会自动发，点此重试）', retry:'点此重试', pendingHint:'待上传 · ',
  voided:'这组已作废', saved:(r) => `已记下 ${r.label || '这份'} ${r.event === 'before' ? '吃前 ' : ''}${r.grams} g`,
  heavyAfter:'比吃前还重。是不是放错碗、选错了那一份，或吃前按过去皮？',
  lowAfter:'吃后读数低于 −5 g，请检查秤是否归零', needFood:'先把食物连碗放到秤上', invalidWeight:'请检查秤上的读数',
  confirmVoid:(action,name) => `确定${action}「${name}」吗？`, confirmAfter:time => `这是 ${time} 那份的吃后吗？`,
  retryUpload:'补传未完成，请检查网络及设置页的同步配置', dash:'– –', unit:'g', gramsUnit:' g',
  date:(m,d,w) => `${m}月${d}日 周${'日一二三四五六'[w]}`,
  waitFrames:'等待蓝牙报文', copied:'日志已复制', manualCopy:'请长按下方日志，手动复制。', noRecords:'暂无记录',
  readError:'无法读取本机记录', overload:'已过载，请取下物品', waitUnit:'已收到重量，等待秤确认单位',
  stable:'已稳定', settling:'放稳中…', stale:'读数中断，等待秤上报', saveError:'保存失败，请检查本机浏览器存储',
  fresh:'等待新的读数', rxPart:'RX片段 ', more:' 等待续帧', unknown:' 未识别帧头',
  tareOK:'秤已确认去皮', tareRefused:'秤拒绝去皮，可再次点去皮试另一格式', ended:'连接已结束',
  tareWait:'等待秤确认去皮', tare:'去皮', tareTimeout:'未收到去皮确认，请看秤面；仍未归零可再次点去皮',
  tareFail:'去皮写入失败：', waiting:'等待读数', queryActive:'查询活动状态', keepalive:'保活',
  connectFail:'连接失败：', dropped:'秤已断线', handshake:'已订阅，正在握手', readBattery:'读取电量',
  readUnit:'读取秤面单位', retryUnit:'补读单位', retryBattery:'补读电量', notSelected:'未选择秤，可重新连接',
  selectFail:'无法选择设备：', disconnected:'已断开连接', offline:'未连接', needChrome:'请在安卓 Chrome 中通过 HTTPS 打开',
  battery:n => ` · ${n}%`, elapsed:m => `已过 ${m} 分钟`, elapsedLong:m => `已过 ${Math.floor(m/60)} 小时 ${m%60} 分`,
  eaten:(label,g) => `${label || '这份'}吃了 ${g} g`,
  beforeMeta:r => `${r.measured_at.slice(11,16)} 吃前 ${r.grams} g`,
  historyRow:(r, action) => [r.measured_at.slice(5,16).replace('T',' '), action,
    r.grams === null ? '' : r.grams+' g', r.label].filter(Boolean).join(' · '),
  legacyRow:r => new Date(r.at).toLocaleString('zh-CN', {hour12:false}) + ' · ' + r.grams.toFixed(1) + ' g',
};

const $ = id => document.getElementById(id);
const recordsKey = 'timemore_dot_food_records_v1';
const frames = [];
let session = null;
let selected = null;
const rememberedKey = 'timemore_dot_ble_v1';
let retryTimer, retryCount = 0, dropped = false, choosing = false, generation = 0;
let watchController;

const eventKey = 'timemore_dot_food_events_v1', configKey = 'afu_scale_config_v1', viewKey = 'afu_food_view_v1';
const readRows = key => JSON.parse(localStorage.getItem(key) || '[]');
let active = [], reweigh = null, pairId = null, mode = 'before';
let expiryTimer, elapsedTimer, toastTimer, uploadingId = null, completionId = null, syncing = false;
let sheetOpener;
document.title = COPY.title;
for (const el of document.querySelectorAll('[data-copy]')) el.textContent = COPY[el.dataset.copy];
$('label').placeholder = COPY.placeholder;
$('label').setAttribute('aria-label', COPY.label);

function node(tag, className, ...children) {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...children);
  return el;
}
function button(label, className, fn) {
  const el = node('button', className, label);
  el.onclick = fn;
  return el;
}
function showSheet(title, detail = '', actions = [], panel = null) {
  if ($('sheet').hidden) sheetOpener = document.activeElement;
  $('sheetTitle').textContent = title;
  $('sheetDetail').textContent = detail;
  $('sheetActions').replaceChildren(...actions);
  for (const id of ['devicePanel','debugPanel','historyPanel']) $(id).hidden = id !== panel;
  $('sheet').hidden = $('scrim').hidden = false;
  $('app').inert = true;
  $('sheet').scrollTop = 0;
  $('sheetTitle').focus();
}
function closeSheet() {
  $('sheet').hidden = $('scrim').hidden = true;
  $('app').inert = false;
  sheetOpener?.focus();
}
$('dismiss').onclick = $('scrim').onclick = closeSheet;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('sheet').hidden) closeSheet(); });

function toast(message, warn = false, recordId = null) {
  clearTimeout(toastTimer);
  completionId = recordId;
  $('toastIcon').textContent = warn ? '!' : '✓';
  $('toast').className = warn ? 'toast warn' : 'toast';
  $('feedback').textContent = message;
  $('toastSync').replaceChildren();
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; completionId = null; }, 3500);
}
function log(line) {
  frames.push(new Date().toISOString() + ' ' + line);
  if (frames.length > 200) frames.shift();
  if (!$('sheet').hidden && !$('debugPanel').hidden) $('log').textContent = frames.join('\n');
}
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
$('debug').onclick = $('deviceDebug').onclick = () => {
  $('log').textContent = frames.join('\n') || COPY.waitFrames;
  $('copied').textContent = '';
  showSheet(COPY.debug, '', [], 'debugPanel');
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(frames.join('\n'));
    $('copied').textContent = COPY.copied;
  } catch { $('copied').textContent = COPY.manualCopy; }
};


const timeOf = r => r.measured_at.slice(11,16);
const round = v => Math.round(v * 10) / 10;
const target = () => reweigh || active.find(g => g.before.pair_id === pairId);
function canRead() {
  const s = session;
  return s?.ready && !s.taring && s.stable && performance.now() - s.lastWeight < GAP_MS;
}
function updateButtons() {
  const ready = session?.ready, waiting = Boolean(selected || choosing), stable = canRead();
  $('connect').disabled = ready ? !stable : waiting || !navigator.bluetooth;
  $('ctaText').textContent = ready ? (stable ? COPY.weighAction[mode] : COPY.settling) : (waiting ? COPY.waitConnect : COPY.connect);
  $('ctaGrams').textContent = stable ? session.grams.toFixed(1) + COPY.gramsUnit : '';
  const before = mode === 'after' && target()?.before;
  $('live').replaceChildren();
  if (!before) return;
  $('live').append(COPY.livePrefix(before.label || COPY.unnamed, before.grams));
  if (!ready || session.taring || !session.samples.length) return;
  const diff = round(before.grams - round(session.grams));
  if (diff <= 0) $('live').append(' · ', node('b', 'bad', COPY.liveHeavy));
  else $('live').append(COPY.liveEaten, node('b', '', String(diff)), COPY.gramsUnit);
}
function setView(next, updateHash = false) {
  const today = next === 'today';
  localStorage.setItem(viewKey, next);
  $('todayView').hidden = !today;
  $('weighView').hidden = $('cta').hidden = $('connection').hidden = today;
  $('date').hidden = !today;
  $('screen').className = today ? 'screen' : 'screen has-cta';
  for (const [id, on] of [['showToday',today],['showWeigh',!today]]) {
    $(id).className = on ? 'on' : ''; $(id).setAttribute('aria-pressed', String(on));
  }
  if (updateHash) {
    const url = new URL(location.href);
    url.hash = today ? 'today' : '';
    history.replaceState(history.state, '', url);
    window.scrollTo(0, 0);
  }
}
$('showWeigh').onclick = () => setView('weigh', true);
$('showToday').onclick = () => setView('today', true);
window.addEventListener('hashchange', () => setView(location.hash === '#today' ? 'today' : 'weigh'));
function chooseMode(next, id = null, doneGroup = null) {
  if (next === 'after' && !doneGroup && !active.length) return;
  mode = next; pairId = id; reweigh = doneGroup;
  $('ateAll').checked = Boolean(doneGroup?.after.ate_all);
  renderModes();
}
function renderModes() {
  if (mode === 'after' && !reweigh && !active.some(g => g.before.pair_id === pairId)) {
    pairId = active[0]?.before.pair_id;
    $('ateAll').checked = false;
    if (!pairId) mode = 'before';
  }
  const after = mode === 'after';
  $('after').disabled = !active.length && !reweigh;
  $('activeCount').hidden = !active.length;
  $('activeCount').textContent = String(active.length);
  for (const id of ['before','after','single']) {
    $(id).className = id === mode ? 'on' : '';
    $(id).setAttribute('aria-pressed', String(id === mode));
  }
  $('nameCard').hidden = after;
  $('afterCard').hidden = !after;
  $('cancelPair').hidden = Boolean(reweigh);
  $('ateAll').disabled = Boolean(reweigh);
  $('pick').replaceChildren(...(after ? (reweigh ? [reweigh, ...active] : active).map(group => {
    const r = group.before;
    const pick = button('', r.pair_id === pairId ? 'on' : '', () => chooseMode('after', r.pair_id, group.after ? group : null));
    pick.replaceChildren(node('b','', r.label || COPY.unnamed), node('span','', COPY.beforeMeta(r)));
    return pick;
  }) : []));
  updateButtons();
}
for (const id of ['before','after','single']) $(id).onclick = () => chooseMode(id);
$('cancelPair').onclick = () => requestVoid(pairId, COPY.cancelPair, target()?.before);

function badge(id, status, pendingLabel = COPY.pending) {
  if (status === 'synced') return node('span', 'sync', COPY.synced);
  if (uploadingId === id) return node('span', 'sync up', COPY.uploading);
  return button(pendingLabel, 'sync wait', () => syncPending(true));
}
function ongoingCard({before:r}, ticks) {
  const ring = node('i','ring'), detail = node('small','');
  const card = node('div','ongoing',ring,node('div','',node('b','',r.label || COPY.unnamed),detail),
    button(COPY.goAfter,'btn-pill',() => { chooseMode('after',r.pair_id); setView('weigh',true); }));
  ticks.push(now => {
    const age = Math.max(0, now - Date.parse(r.measured_at)), minutes = Math.floor(age/60000);
    card.className = age > CONFIRM_MS ? 'ongoing long' : 'ongoing';
    ring.style.setProperty('--p', Math.min(100, minutes/180*100) + '%');
    detail.textContent = COPY.beforeMeta(r) + ' · ' + (age > CONFIRM_MS ? COPY.elapsedLong(minutes) : COPY.elapsed(minutes));
  });
  return card;
}
const eaten = ({before,r}) => before ? round(before.grams-r.grams) : r.grams;
function doneCard(item, status) {
  const {before,r} = item, name = r.label || COPY.unnamed, grams = eaten(item);
  const detail = before ? (r.ate_all ? COPY.finished+' · ' : '') + before.grams+' → '+r.grams : COPY.single;
  const actions = () => {
    const buttons = [];
    if (before) buttons.push(button(COPY.reweigh, 'btn-soft', () => {
      closeSheet(); chooseMode('after', before.pair_id, {before,after:r}); setView('weigh',true);
    }));
    buttons.push(button(COPY.void, 'btn-soft danger', () => requestVoid(before?.pair_id || r.id, COPY.void, before || r)));
    const info = before ? COPY.beforeMeta(before)+' → '+timeOf(r)+' '+(r.ate_all ? COPY.bowl : COPY.after)+' '+r.grams+COPY.gramsUnit
      : timeOf(r)+' · '+detail;
    showSheet(name+' · '+grams+COPY.gramsUnit, info, buttons);
  };
  const row = button('', 'item', actions);
  // The row opens editing; retry is available independently in the summary, toast and history.
  const sync = status === 'synced' ? node('em','sync',COPY.synced) : uploadingId === r.id
    ? node('em','sync up',COPY.uploading) : node('em','sync wait',COPY.pendingShort);
  row.replaceChildren(node('span','time', timeOf(r)), node('span','',node('b','',name),node('small','',detail)),
    node('span','g',String(grams),node('small','',COPY.gramsUnit),sync));
  return row;
}
function renderHistory(rows, groups) {
  $('history').replaceChildren(...(rows.length ? rows.slice().reverse().map(({record:r,status}) => {
    const li = node('li','card', node('div','', COPY.historyRow(r,r.ate_all ? COPY.finished : COPY[r.event])), badge(r.id,status));
    if (r.event === 'before' && groups.get(r.pair_id)?.status === 'open') {
      li.append(button(COPY.cancelPair,'btn-soft danger', () => requestVoid(r.pair_id,COPY.cancelPair,r)));
    }
    return li;
  }) : [node('li','empty',COPY.noRecords)]));
  const legacy = readRows(recordsKey);
  $('legacyBox').hidden = !legacy.length;
  $('legacy').replaceChildren(...legacy.map(r => node('li','card',COPY.legacyRow(r))));
}
$('allRecords').onclick = () => {
  showSheet(COPY.historyTitle, '', [], 'historyPanel');
  render();
};
function render() {
  const rows = readRows(eventKey), events = rows.map(x => x.record), now = Date.now();
  const grouped = foodGroups(events, now);
  active = grouped.active.sort((a,b) => Date.parse(a.before.measured_at) - Date.parse(b.before.measured_at));
  if (reweigh) reweigh = grouped.done.find(g => g.before.pair_id === pairId) || null;
  const today = formatChinaParts(now).iso.slice(0,10);
  $('date').textContent = COPY.date(+today.slice(5,7), +today.slice(8), new Date(today).getUTCDay());
  $('labels').replaceChildren(...recentLabels(events).map(label => button(label,'',() => { $('label').value = label; })));
  const ticks = [];
  $('active').replaceChildren(...(active.length ? active.map(g => ongoingCard(g,ticks)) : [node('p','empty',COPY.noActive)]));
  const refresh = () => ticks.forEach(tick => tick(Date.now()));
  clearInterval(elapsedTimer);
  if (ticks.length) { refresh(); elapsedTimer = setInterval(refresh, 60000); }
  const midnight = Date.parse(today+'T00:00:00+08:00') + 86400000;
  const next = Math.min(midnight, ...active.map(g => Date.parse(g.before.measured_at)+OPEN_MS+1));
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(render, Math.max(1,next-now));

  const voidIds = new Set(events.filter(r => r.event === 'void').map(r => r.pair_id));
  const completed = grouped.done.map(({before,after:r}) => ({before,r}));
  for (const r of events) if (r.event === 'single' && r.measured_at.startsWith(today) && !voidIds.has(r.id)) completed.push({r});
  completed.sort((a,b) => Date.parse(b.r.measured_at) - Date.parse(a.r.measured_at));
  const statuses = new Map(rows.map(({record,status}) => [record.id,status]));
  $('done').replaceChildren(...(completed.length ? completed.map(item => doneCard(item,statuses.get(item.r.id))) : [node('p','empty',COPY.noDone)]));
  $('doneCount').textContent = String(completed.length);
  $('total').textContent = String(round(completed.reduce((sum,item) => sum+eaten(item),0)));
  const pending = rows.filter(x => x.status !== 'synced').length;
  if (pending) {
    const retry = button('', '', () => syncPending(true));
    retry.replaceChildren(node('b','warn',COPY.countPending(pending)),node('span','',COPY.retrySummary));
    $('summarySync').replaceChildren(retry);
  } else $('summarySync').replaceChildren(node('b','ok',COPY.allSynced),node('span','',COPY.synced));
  if (!$('sheet').hidden && !$('historyPanel').hidden) renderHistory(rows, grouped.groups);
  if (completionId) {
    const status = statuses.get(completionId);
    if (status === 'synced') $('toastSync').textContent = COPY.delivered;
    else if (uploadingId === completionId) $('toastSync').textContent = COPY.uploading;
    else $('toastSync').replaceChildren(COPY.pendingHint,badge(completionId,status,COPY.retry));
  }
  renderModes();
}

function requestVoid(id, action, r) {
  if (!r) return;
  const detail = (r.label || COPY.unnamed) + ' · ' + timeOf(r);
  showSheet(COPY.confirmVoid(action, detail), '', [button(action, 'btn-soft danger', () => {
    closeSheet(); save({event:'void',pairId:id}, true);
  })]);
}
function save(inputs, confirmed = false) {
  try {
    if (inputs.event !== 'void' && !canRead()) { toast(COPY.settling,true); return; }
    const rows = readRows(eventKey);
    const {record,before,error} = makeFoodEvent(rows.map(x => x.record), {
      ...inputs, grams:session?.grams, label:$('label').value,
    });
    if (error) { toast(COPY[error],true); return; }
    if (!record) { render(); return; }
    if (!confirmed && record.event === 'after' && Date.now()-Date.parse(before.measured_at) > CONFIRM_MS) {
      showSheet(COPY.confirmAfter(timeOf(before)), COPY.beforeMeta(before), [
        button(COPY.confirmAfterAction,'btn-soft',() => { closeSheet(); save(inputs,true); })
      ]);
      return;
    }
    rows.push({record,status:'pending'});
    localStorage.setItem(eventKey, JSON.stringify(rows));
    if (record.event === 'after') {
      pairId = null; reweigh = null; $('ateAll').checked = false;
      toast(COPY.eaten(before.label, round(before.grams-record.grams)), false, record.id);
    } else if (record.event === 'void') toast(COPY.voided);
    else { $('label').value = ''; toast(COPY.saved(record)); }
    render();
    void syncPending();
  } catch { toast(COPY.saveError,true); }
}
async function syncPending(manual = false) {
  if (syncing) return;
  try {
    if (!readRows(eventKey).some(x => x.status !== 'synced')) return;
    const config = JSON.parse(localStorage.getItem(configKey) || '{}');
    if (!(config.owner && config.repo && config.token)) {
      if (manual) toast(COPY.retryUpload,true);
      return;
    }
    syncing = true;
    await syncFoodPending(config, id => { uploadingId = id; render(); });
  } catch { if (manual || !completionId) toast(COPY.retryUpload,true); }
  finally {
    if (syncing) { uploadingId = null; syncing = false; render(); }
  }
}
window.addEventListener('online', () => syncPending());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { render(); void syncPending(); }
});
window.addEventListener('storage', e => {
  if (e.key === eventKey) render();
  if (e.key === configKey) void syncPending();
});
try {
  setView(location.hash === '#today' || localStorage.getItem(viewKey) === 'today' ? 'today' : 'weigh');
  render();
  void syncPending();
} catch { toast(COPY.readError,true); }

function resetWeight(s, label) {
  clearTimeout(s.staleTimer);
  s.samples = [];
  s.stable = false;
  $('weight').textContent = COPY.dash;
  if (s.ready) {
    $('state').textContent = label;
    $('state').className = 'chip-state wait';
  }
  $('arc').setAttribute('stroke-dashoffset','100');
  updateButtons();
}

function reading(s, event) {
  if (s.taring) return;
  if (event.overload) return resetWeight(s, COPY.overload);
  const grams = toGrams(event.raw, s.unit);
  if (grams === null) return resetWeight(s, COPY.waitUnit);
  const now = performance.now();
  const { samples, stable } = sampleWindow(s.samples, now, grams);
  Object.assign(s, { samples, stable, grams, lastWeight: now });
  if (s.ready) {
    $('weight').textContent = grams.toFixed(1);
    $('state').textContent = stable ? COPY.stable : COPY.settling;
    $('state').className = stable ? 'chip-state' : 'chip-state wait';
  }
  // Use the continuous trailing samples within the protocol's stability tolerance.
  let start = now, low = grams, high = grams;
  for (let i = samples.length-1; i >= 0; i--) {
    low = Math.min(low,samples[i].grams); high = Math.max(high,samples[i].grams);
    if (high-low > 0.5+1e-9) break;
    start = samples[i].at;
  }
  $('arc').setAttribute('stroke-dashoffset', String(stable ? 0 : Math.max(1,100-(now-start)/1500*100)));
  updateButtons();
  clearTimeout(s.staleTimer);
  s.staleTimer = setTimeout(() => resetWeight(s, COPY.stale), GAP_MS);
}

function finishTare(s, ok, message) {
  clearTimeout(s.ackTimer);
  s.taring = false;
  if (!ok) s.paddedTare = !s.paddedTare;
  toast(message,!ok);
  $('tare').disabled = false;
  resetWeight(s, COPY.fresh);
}

function receive(s, value) {
  if (s !== session) return;
  const chunk = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  const merged = new Uint8Array(s.rest.length + chunk.length);
  merged.set(s.rest);
  merged.set(chunk, s.rest.length);
  const parsed = parseFrames(merged);
  s.rest = parsed.rest;
  if (!parsed.frames.length || s.rest.length) log(COPY.rxPart + hex(chunk) + (s.rest.length ? COPY.more : COPY.unknown));
  for (const { frame, event } of parsed.frames) {
    log('RX ' + hex(frame) + ' ' + JSON.stringify(event));
    if (event.type === 'weight') reading(s, event);
    if (event.type === 'battery') {
      s.battery = event.percent;
      if (s.ready) $('battery').textContent = COPY.battery(event.percent);
    }
    if (event.type === 'unit' && s.unit !== event.unit) {
      s.unit = event.unit;
      resetWeight(s, COPY.fresh);
    }
    if (event.type === 'ack' && event.cmd === CMD.tare && s.taring)
      finishTare(s, event.ok, event.ok ? COPY.tareOK : COPY.tareRefused);
  }
}

// Serialize writes to FFF2, including keepalive and button actions.
function send(s, op, cmd, payload, label) {
  const bytes = buildFrame(op, cmd, payload);
  const next = s.queue.then(async () => {
    if (session !== s) throw Error(COPY.ended);
    log('TX ' + hex(bytes) + ' ' + label);
    await s.writer.writeValueWithoutResponse(bytes);
  });
  s.queue = next.catch(() => {});
  return next;
}

$('tare').onclick = async () => {
  const s = session;
  if (!s?.ready || s.taring) return;
  closeSheet();
  s.taring = true;
  $('tare').disabled = true;
  toast(COPY.tareWait);
  resetWeight(s, COPY.fresh);
  try {
    await send(s, WRITE, CMD.tare, s.paddedTare ? [0, 0] : [], COPY.tare);
    if (session === s && s.taring)
      s.ackTimer = setTimeout(() => finishTare(s, false, COPY.tareTimeout), 2000);
  } catch (e) {
    if (session === s) finishTare(s, false, COPY.tareFail + e.message);
  }
};

function end(s, message, retry) {
  if (s !== session) return;
  session = null;
  setPwaBusy(false);
  clearInterval(s.keepalive);
  clearTimeout(s.ackTimer);
  resetWeight(s, COPY.waiting);
  s.notify?.removeEventListener('characteristicvaluechanged', s.onValue);
  s.device.removeEventListener('gattserverdisconnected', s.onDrop);
  if (s.device.gatt.connected) s.device.gatt.disconnect();
  if (retry && selected) {
    dropped ||= Boolean(s.ready);
    scheduleRetry();
  }
  showConnection();
  log(message);
}

function showConnection() {
  const ready = Boolean(session?.ready), waiting = Boolean(selected || choosing) && !ready;
  $('dot').className = ready ? 'dot on' : waiting ? 'dot wait' : 'dot';
  $('connectionText').textContent = ready ? COPY.connected : waiting ? COPY.waitScale : COPY.offline;
  $('battery').textContent = ready && session.battery != null ? COPY.battery(session.battery) : '';
  $('tare').disabled = !ready || session.taring;
  $('disconnect').disabled = !selected;
  $('hint').hidden = ready;
  $('hintTitle').textContent = waiting ? COPY.wakeHint : COPY.firstHint;
  $('hintBody').textContent = waiting ? COPY.hint : COPY.firstBody;
  $('dial').className = ready ? 'dial' : 'dial off';
  if (!ready) {
    $('state').className = 'chip-state off';
    $('state').textContent = waiting ? COPY.sleeping : COPY.offline;
    $('weight').textContent = COPY.dash;
  } else if (!session.samples.length) {
    $('state').className = 'chip-state wait';
    $('state').textContent = COPY.settling;
  } else {
    $('weight').textContent = session.grams.toFixed(1);
    $('state').textContent = session.stable ? COPY.stable : COPY.settling;
    $('state').className = session.stable ? 'chip-state' : 'chip-state wait';
  }
  updateButtons();
}
$('connection').onclick = () => showSheet($('connectionText').textContent + $('battery').textContent,'',[],'devicePanel');

function scheduleRetry() {
  clearTimeout(retryTimer);
  if (document.visibilityState === 'hidden' || !selected || session) return;
  // Restored devices without advertisements poll at 5 s; dropped links back off indefinitely.
  if (!dropped && watchController) return;
  const seconds = dropped ? Math.min(2 ** Math.min(retryCount++, 4), 15) : 5;
  retryTimer = setTimeout(() => {
    if (document.visibilityState !== 'hidden' && selected && !session) void connect(selected);
  }, seconds * 1000);
}

function remember(device) {
  selected = device;
  if (device.id) localStorage.setItem(rememberedKey, device.id);
  if (!device.watchAdvertisements) return;
  const controller = new AbortController();
  watchController = controller;
  device.addEventListener('advertisementreceived', () => {
    if (selected === device && !session && !dropped && document.visibilityState !== 'hidden') void connect(device);
  }, {signal:controller.signal});
  void (async () => {
    try {
      await device.watchAdvertisements({signal:controller.signal});
    } catch {
      if (controller !== watchController) return;
      controller.abort();
      watchController = null;
      if (!session && !dropped) scheduleRetry();
    }
  })();
}

async function restoreRememberedScale() {
  const version = generation;
  if (!navigator.bluetooth?.getDevices) return;
  try {
    const saved = localStorage.getItem(rememberedKey);
    if (saved === 'paused') return;
    const devices = (await navigator.bluetooth.getDevices()).filter(d => d.name?.startsWith('TIMEMORE'));
    if (version !== generation || selected || !devices.length) return;
    remember(devices.find(d => d.id === saved) || devices[0]);
    showConnection();
    scheduleRetry();
  } catch { /* The manual picker is available if permissions cannot be restored. */ }
}

async function heartbeat(s) {
  await send(s, READ, CMD.active, [], COPY.queryActive);
  await send(s, WRITE, CMD.active, [1, 0], COPY.keepalive);
}

async function connect(device) {
  clearTimeout(retryTimer);
  if (session || selected !== device) return;
  const s = { device, queue: Promise.resolve(), samples: [], rest: new Uint8Array(), unit: null, taring: false };
  session = s;
  setPwaBusy(true);
  const fail = e => end(s, COPY.connectFail + e.message, true);
  s.onDrop = () => end(s, COPY.dropped, true);
  s.onValue = e => receive(s, e.target.value);
  showConnection();
  device.addEventListener('gattserverdisconnected', s.onDrop);
  try {
    const server = await device.gatt.connect();
    if (session !== s) {
      if (selected !== device && session?.device !== device && device.gatt.connected) device.gatt.disconnect();
      return;
    }
    const service = await server.getPrimaryService(0xfff0);
    s.writer = await service.getCharacteristic(0xfff2);
    s.notify = await service.getCharacteristic(0xfff1);
    if (session !== s) return;
    s.notify.addEventListener('characteristicvaluechanged', s.onValue);
    await s.notify.startNotifications();
    if (session !== s) return;
    log(COPY.handshake);
    await new Promise(resolve => setTimeout(resolve, 500));
    await send(s, READ, CMD.battery, [], COPY.readBattery);
    await send(s, READ, CMD.unit, [], COPY.readUnit);
    await heartbeat(s);
    if (session !== s) return;
    s.ready = true;
    retryCount = 0;
    dropped = false;
    showConnection();
    updateButtons();
    s.keepalive = setInterval(async () => {
      if (s.refreshing) return;
      s.refreshing = true;
      try {
        if (s.unit === null) await send(s, READ, CMD.unit, [], COPY.retryUnit);
        if (s.battery == null) await send(s, READ, CMD.battery, [], COPY.retryBattery);
        await heartbeat(s);
      } catch (e) { fail(e); }
      finally { s.refreshing = false; }
    }, 10000);
  } catch (e) { fail(e); }
}

$('connect').onclick = async () => {
  if (session?.ready) return save({event:mode, pairId, reweigh:Boolean(reweigh), ateAll:mode === 'after' && $('ateAll').checked});
  if (selected || !navigator.bluetooth) return;
  if (choosing) return;
  const version = ++generation;
  choosing = true;
  setPwaBusy(true);
  showConnection();
  try {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'TIMEMORE' }, { services: [0xfff0] }], optionalServices: [0x180a]
    });
    if (version !== generation) return;
    choosing = false;
    remember(device);
    await connect(device);
  } catch (e) {
    if (version !== generation) return;
    choosing = false;
    setPwaBusy(false);
    showConnection();
    toast(e.name === 'NotFoundError' ? COPY.notSelected : COPY.selectFail + e.message,true);
  }
};

function stop(manual) {
  ++generation;
  choosing = false;
  selected = null;
  dropped = false;
  retryCount = 0;
  clearTimeout(retryTimer);
  watchController?.abort();
  watchController = null;
  if (session) end(session, COPY.disconnected, false);
  else { setPwaBusy(false); showConnection(); }
  if (manual) localStorage.setItem(rememberedKey, 'paused');
}
$('disconnect').onclick = () => { closeSheet(); stop(true); };
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') clearTimeout(retryTimer);
  else if (selected && !session) scheduleRetry();
});
window.addEventListener('pagehide', () => stop(false));
window.addEventListener('pageshow', e => { if (e.persisted) void restoreRememberedScale(); });
showConnection();
if (!navigator.bluetooth) toast(COPY.needChrome,true);
else void restoreRememberedScale();

