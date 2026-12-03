import { buildFrame, CMD, GAP_MS, parseFrames, READ, sampleWindow, toGrams, WRITE } from './dot-protocol.js';
import {setPwaBusy} from './pwa-update.js';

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
$('debug').ontoggle = () => { if ($('debug').open) $('log').textContent = frames.join('\n') || '等待蓝牙报文'; };
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(frames.join('\n'));
    $('copied').textContent = '日志已复制';
  } catch { $('copied').textContent = '请长按下方日志，手动复制。'; }
};

function records() { return JSON.parse(localStorage.getItem(recordsKey) || '[]'); }
function renderHistory(rows) {
  const items = rows.map(({ at, grams }) => {
    const li = document.createElement('li');
    li.className = 'history-row';
    const weight = document.createElement('strong');
    weight.textContent = grams.toFixed(1) + ' g';
    li.append(new Date(at).toLocaleString('zh-CN', { hour12: false }), weight);
    return li;
  });
  $('history').replaceChildren(...(items.length ? items : ['暂无记录']));
}
try { renderHistory(records()); } catch { $('feedback').textContent = '无法读取本机记录'; }

function resetWeight(s, label) {
  clearTimeout(s.staleTimer);
  s.samples = [];
  s.stable = false;
  $('weight').textContent = '—';
  $('state').textContent = label;
  $('state').dataset.stable = 'false';
  $('save').disabled = true;
}

function reading(s, event) {
  if (event.overload) return resetWeight(s, '已过载，请取下物品');
  const grams = toGrams(event.raw, s.unit);
  if (grams === null) return resetWeight(s, '已收到重量，等待秤确认单位');
  const now = performance.now();
  const { samples, stable } = sampleWindow(s.samples, now, grams);
  Object.assign(s, { samples, stable, grams, lastWeight: now });
  $('weight').textContent = grams.toFixed(1);
  $('state').textContent = stable ? '已稳定' : '等待稳定';
  $('state').dataset.stable = String(stable);
  $('save').disabled = !stable || !s.ready || s.taring;
  clearTimeout(s.staleTimer);
  s.staleTimer = setTimeout(() => resetWeight(s, '读数中断，等待秤上报'), GAP_MS);
}

$('save').onclick = () => {
  const s = session;
  if (!s?.ready || s.taring || !s.stable || performance.now() - s.lastWeight >= GAP_MS) return;
  try {
    const rows = records();
    rows.unshift({ at: new Date().toISOString(), grams: Number(s.grams.toFixed(1)) });
    localStorage.setItem(recordsKey, JSON.stringify(rows));
    renderHistory(rows);
    $('feedback').textContent = '已记下 ' + s.grams.toFixed(1) + ' g';
  } catch { $('feedback').textContent = '保存失败，请检查本机浏览器存储'; }
};

function finishTare(s, ok, message) {
  clearTimeout(s.ackTimer);
  s.taring = false;
  if (!ok) s.paddedTare = !s.paddedTare;
  $('feedback').textContent = message;
  $('tare').disabled = false;
  resetWeight(s, '等待新的读数');
}

function receive(s, value) {
  if (s !== session) return;
  const chunk = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  const merged = new Uint8Array(s.rest.length + chunk.length);
  merged.set(s.rest);
  merged.set(chunk, s.rest.length);
  const parsed = parseFrames(merged);
  s.rest = parsed.rest;
  if (!parsed.frames.length || s.rest.length) log('RX片段 ' + hex(chunk) + (s.rest.length ? ' 等待续帧' : ' 未识别帧头'));
  for (const { frame, event } of parsed.frames) {
    log('RX ' + hex(frame) + ' ' + JSON.stringify(event));
    if (event.type === 'weight') reading(s, event);
    if (event.type === 'battery') {
      s.battery = event.percent;
      $('battery').textContent = '电量 ' + event.percent + '%';
    }
    if (event.type === 'unit' && s.unit !== event.unit) {
      s.unit = event.unit;
      resetWeight(s, '等待新的读数');
    }
    if (event.type === 'ack' && event.cmd === CMD.tare && s.taring)
      finishTare(s, event.ok, event.ok ? '秤已确认去皮' : '秤拒绝去皮，可再次点去皮试另一格式');
  }
}

// Serialize writes to FFF2, including keepalive and button actions.
function send(s, op, cmd, payload, label) {
  const bytes = buildFrame(op, cmd, payload);
  const next = s.queue.then(async () => {
    if (session !== s) throw Error('连接已结束');
    log('TX ' + hex(bytes) + ' ' + label);
    await s.writer.writeValueWithoutResponse(bytes);
  });
  s.queue = next.catch(() => {});
  return next;
}

$('tare').onclick = async () => {
  const s = session;
  if (!s?.ready || s.taring) return;
  s.taring = true;
  $('tare').disabled = true;
  $('feedback').textContent = '等待秤确认去皮';
  resetWeight(s, '等待新的读数');
  try {
    await send(s, WRITE, CMD.tare, s.paddedTare ? [0, 0] : [], '去皮');
    if (session === s && s.taring)
      s.ackTimer = setTimeout(() => finishTare(s, false, '未收到去皮确认，请看秤面；仍未归零可再次点去皮'), 2000);
  } catch (e) {
    if (session === s) finishTare(s, false, '去皮写入失败：' + e.message);
  }
};

function end(s, message, retry) {
  if (s !== session) return;
  session = null;
  setPwaBusy(false);
  clearInterval(s.keepalive);
  clearTimeout(s.ackTimer);
  resetWeight(s, '等待读数');
  s.notify?.removeEventListener('characteristicvaluechanged', s.onValue);
  s.device.removeEventListener('gattserverdisconnected', s.onDrop);
  if (s.device.gatt.connected) s.device.gatt.disconnect();
  $('tare').disabled = true;
  $('battery').textContent = '电量 —';
  $('feedback').textContent = '';
  $('connection').textContent = message;
  log(message);
  if (retry && selected) {
    const delay = Math.min(2 ** Math.min(retryCount++, 4), 15);
    $('connection').textContent += '，' + delay + ' 秒后重连';
    retryTimer = setTimeout(() => { if (selected && !session) void connect(selected); }, delay * 1000);
  } else {
    $('connect').hidden = false;
    $('disconnect').hidden = true;
    $('connect').disabled = !navigator.bluetooth;
  }
}

async function heartbeat(s) {
  await send(s, READ, CMD.active, [], '查询活动状态');
  await send(s, WRITE, CMD.active, [1, 0], '保活');
}

async function connect(device) {
  const s = { device, queue: Promise.resolve(), samples: [], rest: new Uint8Array(), unit: null, taring: false };
  session = s;
  setPwaBusy(true);
  const fail = e => end(s, '连接失败：' + e.message, true);
  s.onDrop = () => end(s, '秤已断线', true);
  s.onValue = e => receive(s, e.target.value);
  $('connect').hidden = true;
  $('disconnect').hidden = false;
  $('feedback').textContent = '';
  $('connection').textContent = '正在连接 ' + (device.name || '食物秤');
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
    $('connection').textContent = '已订阅，正在握手';
    await new Promise(resolve => setTimeout(resolve, 500));
    await send(s, READ, CMD.battery, [], '读取电量');
    await send(s, READ, CMD.unit, [], '读取秤面单位');
    await heartbeat(s);
    if (session !== s) return;
    s.ready = true;
    retryCount = 0;
    $('connection').textContent = '蓝牙已连接';
    $('tare').disabled = false;
    s.keepalive = setInterval(async () => {
      if (s.refreshing) return;
      s.refreshing = true;
      try {
        if (s.unit === null) await send(s, READ, CMD.unit, [], '补读单位');
        if (s.battery == null) await send(s, READ, CMD.battery, [], '补读电量');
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
    $('connection').textContent = e.name === 'NotFoundError' ? '未选择秤，可重新连接' : '无法选择设备：' + e.message;
    $('connect').disabled = false;
  }
};

function stop() {
  selected = null;
  retryCount = 0;
  clearTimeout(retryTimer);
  if (session) end(session, '已断开连接', false);
  else {
    $('connection').textContent = '蓝牙未连接';
    $('disconnect').hidden = true;
    $('connect').hidden = false;
    $('connect').disabled = !navigator.bluetooth;
  }
}
$('disconnect').onclick = stop;
window.addEventListener('pagehide', stop);
if (!navigator.bluetooth) {
  $('connect').disabled = true;
  $('connection').textContent = '请在安卓 Chrome 中通过 HTTPS 打开';
}
