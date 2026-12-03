import { buildFrame, CMD, GAP_MS, parseFrames, READ, sampleWindow, toGrams, WRITE } from './dot-protocol.js';
import {setPwaBusy} from './pwa-update.js';

import {buildFoodPath, formatChinaParts, prepareUpload} from './gitee.js';
import {CONFIRM_MS, foodGroups, makeFoodEvent, OPEN_MS, recentLabels} from './food-events.js';

const COPY = {
  title:'食物秤',
  back:'‹ 体重秤',
  unnamed:'未命名',
  edit:'改',
  finished:'吃光了',
  placeholder:'写菜名，如牛肉饭（可不填）',
  labelHint:'同时称几份，写个名字好分',
  activeTitle:'待称吃后',
  doneTitle:'今天称完的',
  noDone:'今天还没有称完的',
  historyTitle:'全部记录',
  legacyTitle:'旧版记录（仅本机）',
  debug:'蓝牙调试日志',
  copy:'复制调试日志',
  footer:'用这个页面时请先关掉泰摩 App（秤只能连一台）。',
  connect:'连接秤',
  disconnect:'断开',
  before:'吃前称',
  after:'吃后称',
  ateAll:'空碗称（吃光了）',
  cancel:'取消这份',
  reweigh:'重称吃后',
  void:'作废',
  single:'直接记净重',
  netHint:'不用称吃后，适合水果、零食、已去皮的食物',
  weighHint:'连碗一起称，不用去皮。吃饭时秤休眠没关系，吃完开秤会自动连回来。',
  synced:'已传给凛',
  uploading:'上传中…',
  pending:'待上传（有网会自动发，点此重试）',
  pendingShort:'待上传 · 点此重试',
  pendingHint:'待上传（有网会自动发，',
  retry:'点此重试',
  noActive:'没有待称吃后的',
  voided:'这组已作废',
  started:'已记下吃前重量',
  saved:'已记下',
  heavyAfter:'比吃前还重。是不是放错碗、选错了那一份，或吃前按过去皮？',
  lowAfter:'吃后读数低于 −5 g，请检查秤是否归零',
  needFood:'先把食物连碗放到秤上',
  invalidWeight:'请检查秤上的读数',
  confirmVoid:(action,name) => `确定${action}「${name}」这组记录吗？`,
  confirmAfter:time => `这是 ${time} 那份的吃后吗？`,
  retryUpload:'补传未完成，请检查网络及首页 Gitee 配置',
  dash:'--.-',
  unit:'g',
  waitFrames:'等待蓝牙报文',
  copied:'日志已复制',
  manualCopy:'请长按下方日志，手动复制。',
  noRecords:'暂无记录',
  readError:'无法读取本机记录',
  overload:'已过载，请取下物品',
  waitUnit:'已收到重量，等待秤确认单位',
  stable:'已稳定',
  settling:'放稳中…',
  stale:'读数中断，等待秤上报',
  saveError:'保存失败，请检查本机浏览器存储',
  fresh:'等待新的读数',
  rxPart:'RX片段 ',
  more:' 等待续帧',
  unknown:' 未识别帧头',
  tareOK:'秤已确认去皮',
  tareRefused:'秤拒绝去皮，可再次点去皮试另一格式',
  ended:'连接已结束',
  tareWait:'等待秤确认去皮',
  tare:'去皮',
  tareTimeout:'未收到去皮确认，请看秤面；仍未归零可再次点去皮',
  tareFail:'去皮写入失败：',
  waiting:'等待读数',
  waitScale:'等待秤',
  queryActive:'查询活动状态',
  keepalive:'保活',
  connectFail:'连接失败：',
  dropped:'秤已断线',
  connecting:'连接中',
  handshake:'已订阅，正在握手',
  readBattery:'读取电量',
  readUnit:'读取秤面单位',
  connected:'已连接',
  retryUnit:'补读单位',
  retryBattery:'补读电量',
  notSelected:'未选择秤，可重新连接',
  selectFail:'无法选择设备：',
  disconnected:'已断开连接',
  offline:'未连接',
  needChrome:'请在安卓 Chrome 中通过 HTTPS 打开',
  battery:n => ` · ${n}%`, reconnect:'现在重连',
  sleeping:'秤休眠了，按一下秤的开关会自动连回来',
  elapsed:m => `已过 ${m} 分钟`,
  elapsedLong:m => `已过 ${Math.floor(m / 60)} 小时 ${m % 60} 分`,
  eaten:(label,g) => `${label || '这份'}吃了 ${g} g`,
  sending:meal => `${meal}，正在传给凛…`,
  delivered:meal => `${meal}，已传给凛，记账时会问你要不要用`,
  beforeMeta:r => `${r.measured_at.slice(11,16)} 吃前 `,
  activeRow:r => `${r.label ? r.label+' · ' : ''}${r.measured_at.slice(11,16)} 吃前 ${r.grams} g`,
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

function log(line) {
  frames.push(new Date().toISOString() + ' ' + line);
  if (frames.length > 200) frames.shift();
  if ($('debug').open) $('log').textContent = frames.join('\n');
}
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
$('debug').ontoggle = () => { if ($('debug').open) $('log').textContent = frames.join('\n') || COPY.waitFrames; };
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(frames.join('\n'));
    $('copied').textContent = COPY.copied;
  } catch { $('copied').textContent = COPY.manualCopy; }
};

const eventKey = 'timemore_dot_food_events_v1';
const configKey = 'afu_scale_config_v1';
const readRows = key => JSON.parse(localStorage.getItem(key) || '[]');
let expiryTimer, elapsedTimer, syncing = false, hasActive = false;
let uploadingId = null, completion = null;
let rowActions = [];
document.title = COPY.title;
for (const el of document.querySelectorAll('[data-copy]')) el.textContent = COPY[el.dataset.copy];
$('label').placeholder = COPY.placeholder;

function canRead() {
  const s = session;
  return s?.ready && !s.taring && s.stable && performance.now() - s.lastWeight < GAP_MS;
}
function updateButtons() {
  const stable = Boolean(canRead());
  for (const btn of [$('before'), $('save'), ...rowActions]) {
    btn.disabled = !stable;
    const caption = btn === $('save') ? $('singleText') : btn;
    const action = btn === $('save') ? 'single' : btn.dataset.action || btn.dataset.copy;
    const title = session?.ready && !stable ? COPY.settling : COPY[action];
    if (caption.textContent !== title) caption.textContent = title;
  }
}

function button(text, action) {
  const btn = document.createElement('button');
  btn.textContent = text;
  btn.onclick = action;
  return btn;
}
function pairButton(action, pairId) {
  const btn = button(COPY[action], () => save(action, pairId));
  btn.dataset.action = action;
  if (!['cancel','void'].includes(action)) rowActions.push(btn);
  return btn;
}

function updateLabelHint() {
  $('labelHint').hidden = !hasActive || Boolean($('label').value.trim());
}
$('label').oninput = updateLabelHint;

function node(tag, className, ...children) {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...children);
  return el;
}

function syncBadge(id, status, pendingText = COPY.pendingShort) {
  if (status === 'synced') return node('span', 'sync ok', COPY.synced);
  if (uploadingId === id) return node('span', 'sync up', COPY.uploading);
  const retry = button(pendingText, syncPending);
  retry.className = 'sync wait';
  return retry;
}

const eatenGrams = (before, after) => Math.round((before.grams - after.grams)*10)/10;
const eatenText = (before, after) => COPY.eaten(before.label, eatenGrams(before, after));
const timeOf = r => r.measured_at.slice(11,16);

function refreshElapsed(badge, record, now) {
  const age = Math.max(0, now - Date.parse(record.measured_at));
  const minutes = Math.floor(age / 60000);
  badge.className = age > CONFIRM_MS ? 'elapsed long' : 'elapsed';
  badge.textContent = age > CONFIRM_MS ? COPY.elapsedLong(minutes) : COPY.elapsed(minutes);
}

function pendingCard(r, badge, status) {
  const after = pairButton('after', r.pair_id), cancel = pairButton('cancel', r.pair_id);
  after.className = 'primary';
  cancel.className = 'link-btn';
  return node('article', 'pending',
    node('div', 'p-head', node('b', '', r.label || COPY.unnamed), badge),
    node('p', 'p-meta', COPY.beforeMeta(r), node('b', '', r.grams + ' g'), ' · ', syncBadge(r.id, status)),
    node('div', 'p-actions', after, pairButton('ateAll', r.pair_id)), cancel);
}

// For a pair, r is its latest after event; for a single it is the sole reading.
function doneCard({before, r}, status) {
  const id = before ? before.pair_id : r.id;
  const detail = before
    ? `${timeOf(before)} → ${timeOf(r)} · ${r.ate_all ? COPY.finished : before.grams + '→' + r.grams}`
    : `${timeOf(r)} · ${COPY.single}`;
  const more = node('details', 'more', node('summary', '', COPY.edit));
  if (before) more.append(pairButton('reweigh', id));
  const remove = pairButton('void', id);
  remove.className = 'danger';
  more.append(remove);
  return node('div', 'done', node('div', '', node('b', '', r.label || COPY.unnamed),
    node('small', '', detail + ' · ', syncBadge(r.id, status))),
    node('strong', '', String(before ? eatenGrams(before, r) : r.grams), node('span', '', COPY.unit)), more);
}

function render() {
  clearTimeout(expiryTimer);
  const rows = readRows(eventKey), events = rows.map(x => x.record);
  const now = Date.now();
  const {groups, active, done} = foodGroups(events, now);
  hasActive = active.length > 0;
  rowActions = [];
  $('labels').replaceChildren(...recentLabels(events).map(label =>
    button(label, () => { $('label').value = label; updateLabelHint(); })));
  updateLabelHint();
  const statuses = new Map(rows.map(({record, status}) => [record.id, status]));
  const badges = active.map(() => node('span', 'elapsed'));
  const refresh = () => active.forEach(({before}, i) => refreshElapsed(badges[i], before, Date.now()));
  clearInterval(elapsedTimer);
  if (hasActive) {
    refresh();
    elapsedTimer = setInterval(refresh, 60000);
  }
  $('activeCount').textContent = String(active.length);
  $('active').replaceChildren(...(hasActive ? active.map(({before}, i) =>
    pendingCard(before, badges[i], statuses.get(before.id))) : [node('p', 'empty', COPY.noActive)]));

  const today = formatChinaParts(now).iso.slice(0,10);
  const voidIds = new Set(events.filter(r => r.event === 'void').map(r => r.pair_id));
  const completed = done.map(({before,after}) => ({before, r:after}));
  for (const r of events) {
    if (r.event === 'single' && r.measured_at.startsWith(today) && !voidIds.has(r.id)) completed.push({r});
  }
  completed.sort((a,b) => Date.parse(b.r.measured_at) - Date.parse(a.r.measured_at));
  $('done').replaceChildren(...(completed.length ? completed.map(item => doneCard(item, statuses.get(item.r.id)))
    : [node('p', 'empty', COPY.noDone)]));
  if (hasActive || completed.length) {
    const midnight = Date.parse(today + 'T00:00:00+08:00') + 86400000;
    const nextChange = Math.min(midnight, ...active.map(g => Date.parse(g.before.measured_at) + OPEN_MS + 1));
    expiryTimer = setTimeout(render, Math.max(0, nextChange - now));
  }
  $('history').replaceChildren(...(rows.length ? rows.slice().reverse().map(({record:r,status}) => {
    const li = document.createElement('li'), info = document.createElement('div'), sub = document.createElement('small');
    li.className = 'history-row';
    info.textContent = COPY.historyRow(r, COPY[r.ate_all ? 'ateAll' : r.event]);
    sub.append(syncBadge(r.id, status, COPY.pending));
    info.append(sub);
    li.append(info);
    if (r.event === 'before' && groups.get(r.pair_id).status === 'open' &&
        !active.some(g => g.before.pair_id === r.pair_id)) li.append(pairButton('void', r.pair_id));
    return li;
  }) : [COPY.noRecords]));
  if (completion) {
    const status = rows.find(x => x.record.id === completion.id)?.status;
    if (status === 'synced') $('feedback').textContent = COPY.delivered(completion.meal);
    else if (syncing) $('feedback').textContent = COPY.sending(completion.meal);
    else $('feedback').replaceChildren(completion.meal + '，' + COPY.pendingHint, syncBadge(completion.id, status, COPY.retry), '）');
  }
  updateButtons();
}

function save(action, pairId) {
  if (!['void','cancel'].includes(action) && !canRead()) return;
  try {
    const rows = readRows(eventKey);
    const event = ({cancel:'void', ateAll:'after', reweigh:'after'})[action] || action;
    const {record, before, single, error} = makeFoodEvent(rows.map(x => x.record), {
      event, ateAll:action === 'ateAll', reweigh:action === 'reweigh', pairId,
      grams:session?.grams, label:$('label').value
    });
    if (error) { completion = null; $('feedback').textContent = COPY[error]; return; }
    if (!record) { render(); return; }
    if (event === 'void') {
      const description = single ? (single.label || COPY.unnamed) + ' · ' + timeOf(single) : COPY.activeRow(before);
      if (!window.confirm(COPY.confirmVoid(COPY[action], description))) return;
    }
    if (event === 'after' && Date.now() - Date.parse(before.measured_at) > CONFIRM_MS &&
        !window.confirm(COPY.confirmAfter(before.measured_at.slice(11,16)))) return;
    rows.push({record, status:'pending'});
    localStorage.setItem(eventKey, JSON.stringify(rows));
    if (action === 'before' || action === 'single') $('label').value = '';
    completion = event === 'after' ? {id:record.id, meal:eatenText(before, record)} : null;
    if (!completion) $('feedback').textContent = ({before:COPY.started, single:COPY.saved, void:COPY.voided})[event];
    render();
    void syncPending();
  } catch { $('feedback').textContent = COPY.saveError; }
}

async function syncPending() {
  if (syncing) return;
  try {
    const config = JSON.parse(localStorage.getItem(configKey) || '{}');
    if (!(config.owner && config.repo && config.token) || !readRows(eventKey).some(x => x.status !== 'synced')) return;
    syncing = true;
    render();
    const upload = await prepareUpload({...config, allowPublicRepo:false}, fetch, buildFoodPath);
    while (true) {
      const next = readRows(eventKey).find(x => x.status !== 'synced');
      if (!next) break;
      uploadingId = next.record.id;
      render();
      await upload(next.record);
      const rows = readRows(eventKey), current = rows.find(x => x.record.id === next.record.id);
      if (!current) break;
      current.status = 'synced';
      localStorage.setItem(eventKey, JSON.stringify(rows));
    }
    $('syncNotice').textContent = '';
  } catch { $('syncNotice').textContent = COPY.retryUpload; }
  finally {
    if (syncing) {
      syncing = false;
      uploadingId = null;
      render();
    }
  }
}

for (const [id, action] of [['before','before'], ['save','single']])
  $(id).onclick = () => save(action);
window.addEventListener('online', syncPending);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { render(); void syncPending(); }
});
window.addEventListener('storage', e => {
  if (e.key === eventKey) render();
  if (e.key === configKey) void syncPending();
});
try {
  render();
  void syncPending();
  const legacy = readRows(recordsKey);
  $('legacyBox').hidden = !legacy.length;
  $('legacy').replaceChildren(...legacy.map(r => {
    const li = document.createElement('li');
    li.textContent = COPY.legacyRow(r);
    return li;
  }));
} catch { $('feedback').textContent = COPY.readError; }

function resetWeight(s, label) {
  clearTimeout(s.staleTimer);
  s.samples = [];
  s.stable = false;
  $('weight').textContent = COPY.dash;
  $('stateText').textContent = label;
  $('state').className = 'steady';
  updateButtons();
}

function reading(s, event) {
  if (event.overload) return resetWeight(s, COPY.overload);
  const grams = toGrams(event.raw, s.unit);
  if (grams === null) return resetWeight(s, COPY.waitUnit);
  const now = performance.now();
  const { samples, stable } = sampleWindow(s.samples, now, grams);
  Object.assign(s, { samples, stable, grams, lastWeight: now });
  $('weight').textContent = grams.toFixed(1);
  $('stateText').textContent = stable ? COPY.stable : COPY.settling;
  $('state').className = stable ? 'steady ok' : 'steady';
  updateButtons();
  clearTimeout(s.staleTimer);
  s.staleTimer = setTimeout(() => resetWeight(s, COPY.stale), GAP_MS);
}

function finishTare(s, ok, message) {
  clearTimeout(s.ackTimer);
  s.taring = false;
  if (!ok) s.paddedTare = !s.paddedTare;
  $('feedback').textContent = message;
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
  completion = null;
  s.taring = true;
  $('tare').disabled = true;
  $('feedback').textContent = COPY.tareWait;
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
  const ready = Boolean(session?.ready);
  const waiting = Boolean(selected || choosing) && !ready;
  $('connection').className = ready ? 'pill on' : waiting ? 'pill wait' : 'pill';
  $('connectionText').textContent = ready ? COPY.connected : session || choosing ? COPY.connecting
    : selected ? COPY.waitScale : COPY.offline;
  $('battery').textContent = ready && session.battery != null ? COPY.battery(session.battery) : '';
  $('reconnect').hidden = !dropped;
  $('reconnect').disabled = Boolean(session);
  $('tare').hidden = !ready;
  $('tare').disabled = !ready || session.taring;
  $('connect').hidden = ready || Boolean(session);
  $('connect').disabled = choosing || !navigator.bluetooth;
  $('disconnect').hidden = !selected;
}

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
  if (selected) return connect(selected);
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
    completion = null;
    $('feedback').textContent = e.name === 'NotFoundError' ? COPY.notSelected : COPY.selectFail + e.message;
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
$('disconnect').onclick = () => stop(true);
$('reconnect').onclick = () => { if (selected && !session) void connect(selected); };
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') clearTimeout(retryTimer);
  else if (selected && !session) scheduleRetry();
});
window.addEventListener('pagehide', () => stop(false));
window.addEventListener('pageshow', e => { if (e.persisted) void restoreRememberedScale(); });
showConnection();
if (!navigator.bluetooth) $('feedback').textContent = COPY.needChrome;
else void restoreRememberedScale();
