import { buildFrame, CMD, GAP_MS, parseFrames, READ, sampleWindow, toGrams, WRITE } from './dot-protocol.js';
import {setPwaBusy} from './pwa-update.js';

import {buildFoodPath, prepareUpload} from './gitee.js';
import {CONFIRM_MS, foodGroups, makeFoodEvent, OPEN_MS, recentLabels} from './food-events.js';

const COPY = {
  title:'TIMEMORE Dot 食物秤',
  back:'返回体重秤',
  label:'食物名称',
  placeholder:'写菜名，如牛肉饭（可不填）',
  labelHint:'同时称几份，写个名字好分',
  activeTitle:'待称吃后',
  doneTitle:'今天称完的',
  noDone:'今天还没有称完的记录',
  historyTitle:'本机记录',
  legacyTitle:'旧版记录（仅本机）',
  debug:'蓝牙调试日志',
  copy:'复制调试日志',
  footer:'用这个页面时请先关掉泰摩 App（秤只能连一台）。',
  connect:'连接秤',
  disconnect:'断开连接',
  before:'吃前称',
  after:'吃后称',
  ateAll:'空碗称（吃光了）',
  cancel:'取消',
  reweigh:'重称吃后',
  void:'作废',
  single:'直接记净重',
  netHint:'不用称吃后，适合水果、零食、已去皮的食物',
  weighHint:'连碗一起称最稳；要去皮的话，吃前吃后之间别关秤',
  synced:'已传给凛',
  uploading:'上传中…',
  pending:'待上传（有网会自动发，点此重试）',
  noActive:'暂无待称吃后的记录',
  voided:'这组已作废',
  started:'已记下吃前重量',
  saved:'已记下',
  heavyAfter:'现在比吃前还重，是不是放错碗或选错了那一份？',
  lowAfter:'吃后读数低于 −5 g，请检查秤是否归零',
  needFood:'先把食物连碗放到秤上',
  invalidWeight:'请检查秤上的读数',
  confirmVoid:(action,name) => `确定${action}「${name}」这组记录吗？`,
  confirmAfter:time => `这是 ${time} 那份的吃后吗？`,
  retryUpload:'补传未完成，请检查网络及首页 Gitee 配置',
  dash:'—',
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
  noBattery:'电量 —',
  queryActive:'查询活动状态',
  keepalive:'保活',
  connectFail:'连接失败：',
  dropped:'秤已断线',
  connecting:'正在连接 ',
  scale:'食物秤',
  handshake:'已订阅，正在握手',
  readBattery:'读取电量',
  readUnit:'读取秤面单位',
  connected:'蓝牙已连接',
  retryUnit:'补读单位',
  retryBattery:'补读电量',
  notSelected:'未选择秤，可重新连接',
  selectFail:'无法选择设备：',
  disconnected:'已断开连接',
  offline:'蓝牙未连接',
  needChrome:'请在安卓 Chrome 中通过 HTTPS 打开',
  battery:n => `电量 ${n}%`, reconnect:'秤已断开，打开秤后点这里重连',
  eaten:(label,g) => `${label || '这份'}吃了 ${g} g`,
  sending:meal => `${meal}，正在传给凛…`,
  delivered:meal => `${meal}，已传给凛，记账时会问你要不要用`,
  doneRow:(after,meal) => `${after.measured_at.slice(11,16)} · ${meal}`,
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
let retryTimer, retryCount = 0;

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
let expiryTimer, syncing = false, hasActive = false;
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
    const action = btn.dataset.action || btn.dataset.copy;
    const waiting = session?.ready && !stable && !['cancel','void'].includes(action);
    const title = waiting ? COPY.settling : COPY[action];
    if (btn.textContent !== title) btn.textContent = title;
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
  rowActions.push(btn);
  return btn;
}

function updateLabelHint() {
  $('labelHint').hidden = !hasActive || Boolean($('label').value.trim());
}
$('label').oninput = updateLabelHint;

function pairCard(title, pairId, names) {
  const li = document.createElement('li'), actions = document.createElement('div');
  li.className = 'history-row';
  actions.className = 'actions';
  actions.append(...names.map(action => pairButton(action, pairId)));
  li.append(title, actions);
  return li;
}

const eatenText = (before, after) => COPY.eaten(before.label, Math.round((before.grams - after.grams)*10)/10);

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
  $('active').replaceChildren(...(active.length ? active.map(({before:r}) =>
    pairCard(COPY.activeRow(r), r.pair_id, ['after','ateAll','cancel'])) : [COPY.noActive]));
  $('done').replaceChildren(...(done.length ? done.map(({before,after}) =>
    pairCard(COPY.doneRow(after, eatenText(before, after)), before.pair_id, ['reweigh','void'])) : [COPY.noDone]));
  if (hasActive || done.length) {
    const midnight = Date.parse(new Date(now + 8*3600000).toISOString().slice(0,10) + 'T00:00:00+08:00') + 86400000;
    const nextChange = Math.min(midnight, ...active.map(g => Date.parse(g.before.measured_at) + OPEN_MS + 1));
    expiryTimer = setTimeout(render, Math.max(0, nextChange - now));
  }
  $('history').replaceChildren(...(rows.length ? rows.slice().reverse().map(({record:r,status}) => {
    const li = document.createElement('li'), info = document.createElement('div'), sub = document.createElement('small');
    li.className = 'history-row';
    info.textContent = COPY.historyRow(r, COPY[r.ate_all ? 'ateAll' : r.event]);
    if (status === 'synced') sub.textContent = COPY.synced;
    else if (uploadingId === r.id) sub.textContent = COPY.uploading;
    else sub.append(button(COPY.pending, syncPending));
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
    else $('feedback').replaceChildren(completion.meal + '，', button(COPY.pending, syncPending));
  }
  updateButtons();
}

function save(action, pairId) {
  if (!canRead()) return;
  try {
    const rows = readRows(eventKey);
    const event = ({cancel:'void', ateAll:'after', reweigh:'after'})[action] || action;
    const {record, before, error} = makeFoodEvent(rows.map(x => x.record), {
      event, ateAll:action === 'ateAll', reweigh:action === 'reweigh', pairId,
      grams:session.grams, label:$('label').value
    });
    if (error) { completion = null; $('feedback').textContent = COPY[error]; return; }
    if (!record) { render(); return; }
    if (event === 'void' && !window.confirm(COPY.confirmVoid(COPY[action], COPY.activeRow(before)))) return;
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
  $('state').textContent = label;
  $('state').dataset.stable = 'false';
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
  $('state').textContent = stable ? COPY.stable : COPY.settling;
  $('state').dataset.stable = String(stable);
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
      $('battery').textContent = COPY.battery(event.percent);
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
  completion = null;
  setPwaBusy(false);
  clearInterval(s.keepalive);
  clearTimeout(s.ackTimer);
  resetWeight(s, COPY.waiting);
  s.notify?.removeEventListener('characteristicvaluechanged', s.onValue);
  s.device.removeEventListener('gattserverdisconnected', s.onDrop);
  if (s.device.gatt.connected) s.device.gatt.disconnect();
  $('tare').disabled = true;
  $('battery').textContent = COPY.noBattery;
  $('feedback').textContent = '';
  $('connection').textContent = message;
  $('reconnect').hidden = false;
  log(message);
  if (retry && selected) {
    const delay = Math.min(2 ** Math.min(retryCount++, 4), 15);
    retryTimer = setTimeout(() => { if (selected && !session) void connect(selected); }, delay * 1000);
  } else {
    $('connect').hidden = false;
    $('disconnect').hidden = true;
    $('connect').disabled = !navigator.bluetooth;
  }
}

async function heartbeat(s) {
  await send(s, READ, CMD.active, [], COPY.queryActive);
  await send(s, WRITE, CMD.active, [1, 0], COPY.keepalive);
}

async function connect(device) {
  clearTimeout(retryTimer);
  $('reconnect').hidden = true;
  const s = { device, queue: Promise.resolve(), samples: [], rest: new Uint8Array(), unit: null, taring: false };
  session = s;
  setPwaBusy(true);
  const fail = e => end(s, COPY.connectFail + e.message, true);
  s.onDrop = () => end(s, COPY.dropped, true);
  s.onValue = e => receive(s, e.target.value);
  $('connect').hidden = true;
  $('disconnect').hidden = false;
  $('feedback').textContent = '';
  $('connection').textContent = COPY.connecting + (device.name || COPY.scale);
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
    $('connection').textContent = COPY.handshake;
    await new Promise(resolve => setTimeout(resolve, 500));
    await send(s, READ, CMD.battery, [], COPY.readBattery);
    await send(s, READ, CMD.unit, [], COPY.readUnit);
    await heartbeat(s);
    if (session !== s) return;
    s.ready = true;
    retryCount = 0;
    $('connection').textContent = COPY.connected;
    $('tare').disabled = false;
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
  setPwaBusy(true);
  $('connect').disabled = true;
  try {
    selected = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'TIMEMORE' }, { services: [0xfff0] }], optionalServices: [0x180a]
    });
    await connect(selected);
  } catch (e) {
    setPwaBusy(false);
    $('connection').textContent = e.name === 'NotFoundError' ? COPY.notSelected : COPY.selectFail + e.message;
    $('connect').disabled = false;
  }
};

function stop() {
  selected = null;
  retryCount = 0;
  clearTimeout(retryTimer);
  if (session) end(session, COPY.disconnected, false);
  else {
    $('connection').textContent = COPY.offline;
    $('disconnect').hidden = true;
    $('connect').hidden = false;
    $('connect').disabled = !navigator.bluetooth;
  }
}
$('disconnect').onclick = stop;
$('reconnect').onclick = () => {
  if (session) return;
  if (selected) void connect(selected);
  else void $('connect').onclick();
};
window.addEventListener('pagehide', stop);
if (!navigator.bluetooth) {
  $('connect').disabled = true;
  $('connection').textContent = COPY.needChrome;
}
