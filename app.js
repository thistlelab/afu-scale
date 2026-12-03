import {SERVICE_UUID, WRITE_UUID, NOTIFY_UUID, DEVICE_INFO_SERVICE_UUID, Scale27Protocol,
  bytesToHex, normalizeImpedances, encodeTimeAndUserInfo27} from './protocol.js';
import {APP_VERSION, setPwaBusy} from './pwa-update.js';
import {formatChinaParts} from './gitee.js';
import {COMMON_COPY, CONFIG, RECORDS, applyCopy, configured, importFromLink, pageUI,
  readConfig, readRows, scaleProfile, storeWeight, syncWeightPending} from './settings.js';

const COPY = {
  ...COMMON_COPY, title:'体重 · 凛', guide:'点击连接体脂秤，然后赤脚上秤',
  advice:'固定早上起床、上完厕所、空腹、光脚、脚底干燥时称，更方便比较。',
  remembered:'已记住你的秤：直接赤脚站上去，秤一亮就自动连接',
  unsupported:'请在 Android Chrome 或 Edge 中通过 HTTPS 打开。微信内置浏览器不支持蓝牙直连。',
  noTrend:'多称几天就能看到走势', metrics:'身体指标', history:'最近记录', more:'查看更多', less:'收起',
  connect:'连接体脂秤并称重', scan:'找不到秤？扫描附近所有蓝牙设备', disconnect:'断开连接',
  off:'未连接', wait:'等你站上秤', on:'已连接', disconnected:'已断开，需要时再点连接',
  connecting:name=>'正在连接 '+(name || '设备')+'…', retryConnect:n=>'还没连上，继续重试（第 '+n+' 次）…踩一下秤能加快',
  comparing:n=>'比上次 '+(n>0?'+':n<0?'−':'')+Math.abs(n), noRecords:'还没有称重记录',
  delete:'删除这条', localOnly:'云端副本会保留。', deleted:'已删除本地记录',
  today:'今天', yesterday:'昨天', monthDay:(month,day)=>Number(month)+'月'+Number(day)+'日', bmi:'BMI ',
  log:'蓝牙调试日志', copyLog:'复制调试日志', copied:'调试日志已复制', manualCopy:'请长按调试日志复制',
  measuring:'等待测量', bia:'来自本地 BIA 阻抗估算', onlyWeight:'仅体重，未测到阻抗', noProfile:'收到阻抗，未填写资料',
  bmiOnly:'无有效阻抗，仅 BMI 估算', savedProfile:'体重已保存。填写个人资料后，下次可估算身体指标。',
  savedBia:'体重和体脂都已保存，可以下秤了', savedWeight:'只保存了体重，没测到体脂（下次请赤脚、站稳别动）',
  allSynced:'全部已同步', unconfigured:'未配置 Gitee', pendingCount:n=>'待上传 '+n+' 条',
  simulated:'模拟 · ', fat:'体脂 ', metricsList:[['体脂率','body_fat_percent','%'],['BMI','bmi',''],['肌肉量','muscle_mass_kg','kg'],
    ['水分率','water_percent','%'],['骨骼肌','skeletal_muscle_percent','%'],['蛋白质','protein_percent','%'],
    ['骨量','bone_mass_kg','kg'],['阻抗','resistance_ohm','Ω']],
  saveFailed:'记录保存失败，请检查浏览器存储空间或导出已有记录。',
  unfinished:'未完成称重，请唤醒秤后重新连接',
  writeFailed:'个人资料未写入秤，仍可记录体重',
  next:'可以下一次称重了：赤脚站上去',
  locked:'体重已锁定，继续赤脚站着别动，体脂出来后会提示「已保存」…',
  waitingFrames:'等待蓝牙报文',
  selected:'已选择设备',
  unnamed:'(无名称)',
  timeout:'连接秤超时',
  connectFailed:'连接失败',
  closeApp:'：请彻底关闭阿福 App（后台也划掉），踩一下秤再点连接',
  autoConnected:'自动连上秤',
  readServices:'蓝牙已连上，读取服务',
  reading:'已连上，正在读取秤的服务…',
  readTimeout:'读取服务超时',
  noService:'没有 FFB0 服务',
  knownService:'找到已知服务 FFB0',
  listTimeout:'读取服务列表超时',
  services:'秤开放的服务',
  noChannel:'秤没有可订阅的数据通道（已把服务列表写入调试日志，请复制发给助手）',
  allChannels:'未找到 FFB0，改为监听全部通知通道',
  standStill:'请赤脚站稳，等待体重锁定',
  connectedGuide:'已连接，请赤脚站稳。10 秒内没有读数，可打开蓝牙调试日志。',
  end:'连接结束',
  notConnected:'蓝牙连接未完成：',
  failedGuide:'没连上：',
  noWatch:'无法监听广播，改用定时重试',
};

// Calendar days follow the same China timezone as the on-disk timestamps.
export function weightSummary(rows, now = Date.now()) {
  const real = rows.map(x=>x.record).filter(r=>!r.simulated && Number.isFinite(r.raw?.weight_kg) && Number.isFinite(Date.parse(r.measured_at)))
    .sort((a,b)=>Date.parse(b.measured_at)-Date.parse(a.measured_at));
  const latest = real[0] ?? null;
  const delta = real.length < 2 ? null : Number((latest.raw.weight_kg-real[1].raw.weight_kg).toFixed(2));
  const day = ms => formatChinaParts(ms).iso.slice(0,10);
  const start = day(now-6*86400000), end = day(now), daily = new Map();
  for (const r of real) {
    const date = day(Date.parse(r.measured_at));
    if (date >= start && date <= end && !daily.has(date)) daily.set(date, r.raw.weight_kg);
  }
  const points = [...daily].reverse().map(([date,weight])=>({date,weight}));
  return {latest,delta,points};
}

const $ = id => document.getElementById(id);
const records = () => readRows(RECORDS);
let session = null, syncing = false, rawFrames = [], expanded = false;
let openSheet, closeSheet, note;
// Common vendor/standard scale services; Web Bluetooth hides any service not listed here.
const PROBE_SERVICES = [0x181b,0x181d,0x1910,0xfee7,0xffe0,0xfff0,0xffa0,0xffc0,0xffd0,0xff00,0xfe95,0xfeb3,0xfef0,0xfce0,0xffcc,
  0xae00,0x1800,0x1801,0x180f,'0000fe00-0000-1000-8000-00805f9b34fb','6e400001-b5a3-f393-e0a9-e50e24dcca9e'];
const PROPS = {read:1,write:1,writeWithoutResponse:1,notify:1,indicate:1};
const withTimeout = (promise,ms,label) => Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(Error(label)),ms))]);
function step(text) { $('guide').textContent=text; note(text); }
function debug(entry) {
  rawFrames.push({at:new Date().toISOString(),...entry});
  if (rawFrames.length>80) rawFrames.shift();
  $('log').textContent=rawFrames.map(x=>JSON.stringify(x)).join('\n');
}


function node(tag, cls, value) {
  const el = document.createElement(tag); el.className = cls;
  if (value != null) el.textContent = value;
  return el;
}
function drawMetrics(values={}) {
  $('metrics').replaceChildren(...COPY.metricsList.map(([label,key,unit])=>{
    const box=node('div',''), number=node('b','',values[key] ?? '—');
    if (values[key] != null) number.append(node('small','',unit));
    box.append(node('span','',label),number); return box;
  }));
}
function renderTrend(points) {
  const enough = points.length >= 2;
  $('axis').hidden = !enough; $('noTrend').hidden = enough;
  // SVGElement does not implement the HTMLElement.hidden property.
  $('spark').toggleAttribute('hidden', !enough);
  if (!enough) return;
  const weights = points.map(p=>p.weight), min = Math.min(...weights), max = Math.max(...weights);
  const first = points[0], last = points.at(-1), start = Date.parse(first.date);
  const coords = points.map(p=>[
    4+312*(Date.parse(p.date)-start)/(Date.parse(last.date)-start),
    max===min ? 23 : 40-34*(p.weight-min)/(max-min)
  ]);
  const path = coords.map(([x,y],i)=>(i?'L':'M')+x+' '+y).join(' ');
  $('line').setAttribute('d',path); $('area').setAttribute('d',path+' L316 46 L4 46 Z');
  $('lastPoint').setAttribute('cx',coords.at(-1)[0]); $('lastPoint').setAttribute('cy',coords.at(-1)[1]);
  const label = p=>p.date.slice(5)+' · '+p.weight+' kg';
  $('firstDay').textContent=label(first); $('lastDay').textContent=label(last);
}
function savedGuide(record) {
  if (!record.composition) return COPY.savedProfile;
  return record.raw.impedances?.some(v=>v>0) ? COPY.savedBia : COPY.savedWeight;
}
function weightTime(stamp, now = Date.now()) {
  // Older local timestamps without a timezone also represent China time.
  const epoch = Date.parse(/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(stamp) ? stamp+'+08:00' : stamp);
  if (!Number.isFinite(epoch)) return {shortDate:'—',date:'—',relative:'—',clock:'—'};
  const {iso,MM,DD,HH,mm} = formatChinaParts(epoch);
  const day = iso.slice(0,10), date = COPY.monthDay(MM,DD);
  let relative = date;
  if (day===formatChinaParts(now).iso.slice(0,10)) relative=COPY.today;
  else if (day===formatChinaParts(now-86400000).iso.slice(0,10)) relative=COPY.yesterday;
  return {shortDate:MM+'-'+DD,date,relative,clock:HH+':'+mm};
}
function savedStatus(record) {
  const {relative,clock} = weightTime(record.measured_at);
  return relative+' '+clock+' · '+savedGuide(record);
}
function renderLatest() {
  const {latest,delta,points} = weightSummary(records());
  $('weight').textContent = latest?.raw.weight_kg ?? '--.-';
  $('delta').hidden = delta === null; $('delta').className = delta>0 ? 'delta up' : 'delta';
  if (delta !== null) $('delta').textContent = COPY.comparing(delta);
  const c = latest?.composition, imp = latest?.raw.impedances || [];
  drawMetrics({...c,resistance_ohm:c?.resistance_ohm ?? imp.find(r=>r>=100 && r<=1500)});
  $('provenance').textContent = !latest ? COPY.measuring : c?.has_impedance ? COPY.bia :
    !imp.length ? COPY.onlyWeight : !c ? COPY.noProfile : COPY.bmiOnly;
  if (!session) $('guide').textContent = latest ? savedStatus(latest) :
    autoDevice && !autoPaused ? COPY.wait : COPY.guide;
  renderTrend(points);
}
function renderHistory() {
  const rows=records(), pending=rows.filter(x=>x.status!=='synced').length;
  $('queue').textContent = pending ? COPY.pendingCount(pending) : configured(readConfig()) ? COPY.allSynced : COPY.unconfigured;
  $('history').replaceChildren(...rows.slice(0,expanded?30:5).map(({record:r,status})=>{
    const {shortDate,date,clock}=weightTime(r.measured_at);
    const row=node('button','item'), time=node('span','time',shortDate), info=node('span',''), state=node('span','g');
    row.type='button'; row.setAttribute('aria-haspopup','dialog');
    time.append(node('br',''),clock);
    const amount=r.raw.weight_kg+' kg', fat=COPY.fat+(r.composition?.body_fat_percent ?? '—')+'%';
    info.append(node('b','',amount),node('small','',(r.simulated?COPY.simulated:'')+fat));
    if (status!=='synced') state.append(node('em','sync wait',COPY.pending));
    row.onclick=()=>{
      $('deleteSheetTitle').textContent=amount+' · '+date+' '+clock;
      $('deleteDetail').textContent=fat+' · '+COPY.bmi+(r.composition?.bmi ?? '—');
      $('delete').onclick=()=>{
        localStorage.setItem(RECORDS,JSON.stringify(records().filter(x=>x.record.record_id!==r.record_id)));
        renderHistory(); if (!session || session.finalizedForSession) renderLatest(); closeSheet(); note(COPY.deleted);
      };
      openSheet('deleteSheet');
    };
    row.append(time,info,state); return row;
  }));
  if (!rows.length) $('history').replaceChildren(node('p','empty',COPY.noRecords));
  $('more').hidden=rows.length<=5; $('more').textContent=expanded?COPY.less:COPY.more;
}
async function syncPendingRecords() {
  if (syncing) return;
  const dest=readConfig();
  if (!configured(dest)) { note(COPY.missingRepo); return; }
  syncing=true;
  try {
    await syncWeightPending(dest,()=>{ renderHistory(); note(COPY.uploading); });
    if (records().some(x=>x.status!=='synced')) note(COPY.pending,syncPendingRecords);
    else note(COPY.syncDone);
  } catch(e) { note(COPY.syncPaused+e.message,syncPendingRecords); }
  finally { syncing=false; renderHistory(); }
}
function saveRecord(weight, adcs, impedances, user, deviceName) {
  const record=storeWeight(weight,adcs,impedances,user,deviceName);
  renderLatest(); renderHistory();
  $('guide').textContent=savedStatus(record);
  note(savedGuide(record)+' · '+COPY.pending,syncPendingRecords);
  if (configured(readConfig())) void syncPendingRecords();
}
function updateDevice() {
  const connected=Boolean(session?.connected), remembered=Boolean(autoDevice && !autoPaused);
  $('ble').textContent=connected?COPY.on:remembered?COPY.wait:COPY.off;
  $('deviceDot').className=connected?'dot on':remembered?'dot wait':'dot';
  $('cta').hidden=connected||remembered; $('scan').hidden=$('cta').hidden;
  $('screen').className=$('cta').hidden?'screen':'screen has-cta';
  $('remembered').hidden=!remembered; $('disconnect').hidden=!connected;
}
function finish(s, weight=s.lastStableWeight, adcs=[], impedances=[]) {
  if (s.finalizedForSession || !(weight>0)) return;
  clearTimeout(s.fallbackTimer);
  try {
    saveRecord(weight,adcs,impedances,s.user,s.device.name || 'AFU-WL');
    s.finalizedForSession=true;
    setPwaBusy(false);
  } catch { note(COPY.saveFailed); }
}
function disconnected(s) {
  if (session!==s) return;
  for (const c of s.notifyChars||[]) c.removeEventListener('characteristicvaluechanged',s.listener);
  s.device?.removeEventListener('gattserverdisconnected',s.onDisconnect);
  clearTimeout(s.fallbackTimer);
  finish(s); session=null;
  setPwaBusy(false);
  updateDevice(); renderLatest();
  $('connect').disabled=$('scan').disabled=!navigator.bluetooth;
  if (s.auto && !s.connected) return;
  if (!s.finalizedForSession) $('guide').textContent=COPY.unfinished;
  setTimeout(showWaiting,4000);
}
function notification(s, value, uuid) {
  if (s!==session) return;
  const bytes=new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
  const parsed=s.protocol.feed(bytes);
  rawFrames.push({at:new Date().toISOString(),ch:(uuid||'').slice(4,8),hex:bytesToHex(bytes),parser:parsed.parser,status:parsed.status,events:parsed.events});
  if (rawFrames.length>80) rawFrames.shift();
  $('log').textContent=rawFrames.map(x=>JSON.stringify(x)).join('\n');
  if (bytes.length<20 && parsed.status==='imperfect' && s.protocol._packets[0]?.length<20) s.protocol=new Scale27Protocol();
  if (bytes[0]===0xac && bytes.length>=20 && !(bytes[1]&128) && !s.wroteProfile && s.user && s.writeChar) {
    s.wroteProfile=true;
    void (async()=>{
      try {
        const data=encodeTimeAndUserInfo27({...s.user,deviceType:bytes[1]});
        const w=s.writeChar;
        if (w.properties.write && w.writeValueWithResponse) await w.writeValueWithResponse(data);
        else if (w.properties.writeWithoutResponse && w.writeValueWithoutResponse) await w.writeValueWithoutResponse(data);
        else await w.writeValue(data);
      } catch { note(COPY.writeFailed); }
    })();
  }
  for (const e of parsed.events) {
    if (!s.finalizedForSession && s.lastStableWeight && e.kind==='weight' && e.weight_kg<2) {
      finish(s); // Stepped off before impedance arrived: keep the locked weight.
      continue;
    }
    if (s.finalizedForSession && e.kind==='weight' && e.weight_kg<2) {
      // Stepped off while the link stays up: arm for the next weighing.
      s.finalizedForSession=false; s.lastStableWeight=null; clearTimeout(s.fallbackTimer); s.fallbackTimer=null;
      $('guide').textContent=COPY.next;
      continue;
    }
    if (s.finalizedForSession) break;
    if (e.kind==='weight' && e.weight_kg>0) {
      setPwaBusy(true);
      $('delta').hidden=true;
      drawMetrics(); $('provenance').textContent=COPY.measuring;
      $('weight').textContent=String(e.weight_kg);
      if (e.stable) {
        s.lastStableWeight=e.weight_kg;
        $('guide').textContent=COPY.locked;
        s.fallbackTimer ??= setTimeout(()=>finish(s),60000);
      }
    }
    // All-zero ADC frames mean the impedance measurement is still running (or no bare feet); keep waiting.
    if (e.kind==='adc' && e.adcs.some(v=>v>0)) {
      const weight=e.weight_kg || s.lastStableWeight;
      if (weight>0) finish(s,weight,e.adcs,normalizeImpedances(e.adcs,weight));
    }
  }
}
async function connect(scanAll, knownDevice=null, auto=false) {
  if (session) return;
  const s={protocol:new Scale27Protocol(),wroteProfile:false,lastStableWeight:null,finalizedForSession:false,
    fallbackTimer:null,user:scaleProfile(readConfig()),auto};
  session=s;
  setPwaBusy(true);
  $('connect').disabled=$('scan').disabled=true;
  try {
    if (!auto) { rawFrames=[]; $('log').textContent=COPY.waitingFrames; }
    s.device=knownDevice || await navigator.bluetooth.requestDevice({...(scanAll?{acceptAllDevices:true}:
      {filters:[{namePrefix:'AFU'},{services:[SERVICE_UUID]}]}),optionalServices:[SERVICE_UUID,DEVICE_INFO_SERVICE_UUID,...PROBE_SERVICES]});
    if (!auto) { debug({step:COPY.selected,name:s.device.name||COPY.unnamed}); step(COPY.connecting(s.device.name)); }
    s.onDisconnect=()=>disconnected(s);
    s.device.addEventListener('gattserverdisconnected',s.onDisconnect);
    let server;
    const deadline=Date.now()+45000;
    for (let attempt=1; ; attempt++) {
      try { server=await withTimeout(s.device.gatt.connect(),auto?6000:8000,COPY.timeout); break; }
      catch(e) {
        if (auto) throw e;
        debug({step:COPY.connectFailed,attempt,error:e.message});
        try { s.device.gatt.disconnect(); } catch { /* Already closed. */ }
        if (Date.now()>deadline || session!==s) throw Error(e.message+COPY.closeApp);
        step(COPY.retryConnect(attempt+1));
        await new Promise(r=>setTimeout(r,1000));
      }
    }
    if (auto) { rawFrames=[]; debug({step:COPY.autoConnected,name:s.device.name||''}); }
    s.connected=true; debug({step:COPY.readServices}); step(COPY.reading);
    s.listener=ev=>notification(s,ev.target.value,ev.target.uuid);
    let service=null;
    try { service=await withTimeout(server.getPrimaryService(SERVICE_UUID),10000,COPY.readTimeout); } catch(e) { debug({step:COPY.noService,error:e.message}); }
    if (service) {
      s.notifyChars=[await service.getCharacteristic(NOTIFY_UUID)];
      try { s.writeChar=await service.getCharacteristic(WRITE_UUID); } catch { /* Read-only measurement. */ }
      debug({step:COPY.knownService});
    } else {
      // Unknown scale layout: list every visible service and subscribe to all notify/indicate characteristics.
      const services=server.getPrimaryServices?await withTimeout(server.getPrimaryServices(),10000,COPY.listTimeout):[];
      debug({step:COPY.services,services:services.map(x=>x.uuid)});
      s.notifyChars=[];
      for (const sv of services) {
        const chars=await sv.getCharacteristics().catch(()=>[]);
        debug({service:sv.uuid,chars:chars.map(c=>({uuid:c.uuid,props:Object.keys(PROPS).filter(k=>c.properties[k])}))});
        for (const c of chars) if (c.properties.notify||c.properties.indicate) s.notifyChars.push(c);
      }
      if (!s.notifyChars.length) throw Error(COPY.noChannel);
      debug({step:COPY.allChannels,count:s.notifyChars.length});
    }
    if (session!==s) return;
    $('delta').hidden=true;
    $('guide').textContent=COPY.standStill;
    for (const c of s.notifyChars) {
      c.addEventListener('characteristicvaluechanged',s.listener);
      try { await c.startNotifications(); } catch(e) { debug({subscribeFailed:c.uuid,error:e.message}); }
    }
    s.notify=s.notifyChars[0];
    if (session!==s) return;
    updateDevice();
    note(COPY.connectedGuide);
    remember(s.device);
  } catch(e) {
    try { if (s.device?.gatt.connected) s.device.gatt.disconnect(); } catch { /* Closed. */ }
    disconnected(s);
    if (auto && !s.connected) { showWaiting(); return; }
    debug({step:COPY.end,error:e.message}); note(COPY.notConnected+e.message); $('guide').textContent=COPY.failedGuide+e.message;
  }
}
// Auto-connect: after the scale is picked once, keep trying it whenever the page is visible.
let autoDevice=null, autoTimer=null, watching=false, autoPaused=false;
function showWaiting() {
  if (!autoDevice || session || autoPaused) return;
  updateDevice();
  if ($('guide').textContent===COPY.guide) $('guide').textContent=COPY.wait;
}
function remember(device) {
  if (!device) return;
  if (autoDevice===device) { updateDevice(); autoLoop(); return; }
  autoDevice=device;
  updateDevice();
  if (device.watchAdvertisements && !watching) {
    device.addEventListener('advertisementreceived',()=>{ if (!autoPaused && !session && document.visibilityState==='visible') void connect(false,device,true); });
    device.watchAdvertisements().then(()=>{ watching=true; }).catch(e=>debug({auto:COPY.noWatch,error:e.message}));
  }
  autoLoop();
}
function autoLoop() {
  clearTimeout(autoTimer);
  autoTimer=setTimeout(async()=>{
    if (autoPaused) return;
    if (autoDevice && !session && document.visibilityState==='visible') await connect(false,autoDevice,true);
    autoLoop();
  },watching?5000:1500);
}
async function restoreRememberedScale() {
  if (!navigator.bluetooth?.getDevices) return;
  try {
    const known=(await navigator.bluetooth.getDevices()).find(d=>(d.name||'').startsWith('AFU'));
    if (known) { remember(known); showWaiting(); }
  } catch { /* Permission backend unavailable: manual connect once per page load. */ }
}

function initWeight() {
  applyCopy(COPY);
  ({open:openSheet,close:closeSheet,note}=pageUI());
  importFromLink(note);
  renderLatest(); renderHistory(); updateDevice(); void restoreRememberedScale();
  $('unsupported').hidden=Boolean(navigator.bluetooth);
  $('connect').disabled=$('scan').disabled=!navigator.bluetooth;
  $('connect').onclick=()=>{ autoPaused=false; return connect(false); };
  $('scan').onclick=()=>{ autoPaused=false; return connect(true); };
  $('disconnect').onclick=()=>{ autoPaused=true; clearTimeout(autoTimer); session?.device.gatt.disconnect(); updateDevice(); $('guide').textContent=COPY.disconnected; };
  $('more').onclick=()=>{expanded=!expanded; renderHistory();};
  $('openLog').onclick=()=>openSheet('logSheet');
  $('copy').onclick=async()=>{
    try { await navigator.clipboard.writeText(rawFrames.map(x=>JSON.stringify(x)).join('\n')); note(COPY.copied); }
    catch { note(COPY.manualCopy); }
  };
  $('log').textContent=COPY.waitingFrames+'（'+APP_VERSION+'）';
  window.addEventListener('pagehide',()=>{ try { session?.device.gatt.disconnect(); } catch { /* Closed. */ } });
  document.addEventListener('visibilitychange',()=>{ if (document.visibilityState==='visible' && autoDevice && !session && !autoPaused) { clearTimeout(autoTimer); void connect(false,autoDevice,true).finally(autoLoop); } });
  const refresh=()=>{ renderHistory(); if (!session || session.finalizedForSession) renderLatest(); };
  window.addEventListener('storage',e=>{ if ([CONFIG,RECORDS].includes(e.key)) refresh(); });
  window.addEventListener('pageshow',refresh);
  window.addEventListener('online',()=>{if(configured(readConfig())) void syncPendingRecords();});
  if (configured(readConfig()) && navigator.onLine && records().some(x=>x.status!=='synced')) void syncPendingRecords();
}
if ($('screen')) initWeight();
