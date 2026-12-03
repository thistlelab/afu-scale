import {SERVICE_UUID, WRITE_UUID, NOTIFY_UUID, DEVICE_INFO_SERVICE_UUID, Scale27Protocol,
  bytesToHex, normalizeImpedances, encodeTimeAndUserInfo27} from './protocol.js';
import {estimateBodyComposition} from './bodycomp.js';
import {formatChinaParts, testGiteeConnection, prepareUpload, sanitizeErrorMessage} from './gitee.js';

const $ = id => document.getElementById(id);
const RECORDS = 'afu_scale_records_v1', CONFIG = 'afu_scale_config_v1';
const profileFields = ['height','age','sex','offset','unit'], destFields = ['owner','repo','branch','token'];
const cfgFields = [...profileFields,...destFields];
const metrics = [['BMI','bmi',''],['体脂率','body_fat_percent','%'],['肌肉量','muscle_mass_kg',' kg'],
  ['水分率','water_percent','%'],['蛋白质','protein_percent','%'],['骨量','bone_mass_kg',' kg'],
  ['骨骼肌','skeletal_muscle_percent','%'],['阻抗','resistance_ohm',' Ω']];
const note = msg => { $('notice').textContent = msg; };
const records = () => JSON.parse(localStorage.getItem(RECORDS) || '[]');
let config = JSON.parse(localStorage.getItem(CONFIG) || '{}');
let session = null, syncing = false, rawFrames = [];
// Common vendor/standard scale services; Web Bluetooth hides any service not listed here.
const PROBE_SERVICES = [0x181b,0x181d,0x1910,0xfee7,0xffe0,0xfff0,0xffa0,0xffc0,0xffd0,0xff00,0xfe95,0xfeb3,0xfef0,0xfce0,0xffcc,
  0xae00,0x1800,0x1801,0x180f,'0000fe00-0000-1000-8000-00805f9b34fb','6e400001-b5a3-f393-e0a9-e50e24dcca9e'];
const PROPS = {read:1,write:1,writeWithoutResponse:1,notify:1,indicate:1};
const APP_VERSION = 'v10';
const withTimeout = (promise,ms,label) => Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(Error(label)),ms))]);
function step(text) { $('guide').textContent=text; note(text); }
function debug(entry) {
  rawFrames.push({at:new Date().toISOString(),...entry});
  if (rawFrames.length>80) rawFrames.shift();
  $('log').textContent=rawFrames.map(x=>JSON.stringify(x)).join('\n');
}

function fill(values) {
  for (const key of cfgFields) if (values[key] !== undefined) $(key).value = values[key];
}
const formData = () => Object.fromEntries(cfgFields.map(k=>[k,$(k).value.trim()]));
const configured = () => Boolean(config.owner && config.repo && config.token);
function profile(c) {
  const height = Number(c.height), age = Number(c.age), calibrationOffset = Number(c.offset || 0);
  if (!(Number.isInteger(height) && height > 0 && height <= 255 && Number.isInteger(age) && age > 0 && age <= 120 &&
    ['male','female'].includes(c.sex) && Number.isFinite(calibrationOffset))) return null;
  return {height,age,sex:c.sex,unit:'kg',calibrationOffset};
}
function drawMetrics(values={}) {
  $('metrics').replaceChildren(...metrics.map(([label,key,unit])=>{
    const box=document.createElement('div'), dt=document.createElement('dt'), dd=document.createElement('dd');
    dt.textContent=label; dd.textContent=values[key] == null ? '—' : values[key]+unit;
    box.append(dt,dd); return box;
  }));
}
function persist(rows) { localStorage.setItem(RECORDS,JSON.stringify(rows)); renderHistory(); }
function renderHistory() {
  const rows=records(), pending=rows.filter(x=>x.status !== 'synced').length;
  $('queue').textContent=!configured()?'未配置 Gitee':pending?'待补传 '+pending+' 条':'已同步';
  $('history').replaceChildren(...rows.slice(0,30).map(({record:r,status})=>{
    const row=document.createElement('div'), info=document.createElement('div'), sub=document.createElement('small');
    row.className='history-row';
    info.textContent=r.measured_at.slice(0,19).replace('T',' ')+' · '+r.raw.weight_kg+' kg';
    const c=r.composition || {};
    sub.textContent='体脂 '+(c.body_fat_percent ?? '—')+' % · 阻抗 '+(c.resistance_ohm ?? '—')+' Ω · '+
      (r.simulated?'模拟 · ':'')+({synced:'已同步',failed:'同步失败',pending:'待同步'}[status] || '待同步');
    info.append(document.createElement('br'),sub);
    const del=document.createElement('button'); del.textContent='删除';
    del.onclick=()=>{if(confirm('删除手机上的这条记录？云端副本会保留。')) persist(records().filter(x=>x.record.record_id!==r.record_id));};
    row.append(info,del); return row;
  }));
  if (!rows.length) $('history').textContent='还没有称重记录';
}
function mark(id,status) {
  const rows=records(), item=rows.find(x=>x.record.record_id===id);
  if (item) { item.status=status; persist(rows); }
}
async function syncPendingRecords() {
  if (syncing) return;
  if (!configured()) { note('请先保存 Gitee 配置'); return; }
  syncing=true; $('sync').disabled=true;
  const attempted=new Set(), dest=config;
  try {
    if (!records().some(x=>x.status!=='synced')) { note('所有记录已同步'); return; }
    const upload=await prepareUpload(dest);
    while (dest === config) {
      const item=records().find(x=>x.status!=='synced' && !attempted.has(x.record.record_id));
      if (!item) break;
      const id=item.record.record_id;
      attempted.add(id);
      try { await upload(item.record); mark(id,'synced'); }
      catch(e) { mark(id,'failed'); throw e; }
    }
    note('本次补传完成');
  } catch(e) { note('补传暂停：'+sanitizeErrorMessage(e.message,dest.token)); }
  finally { syncing=false; $('sync').disabled=false; renderHistory(); }
}
function saveRecord(weight, adcs, impedances, user, deviceName, simulated=false) {
  const composition=user ? estimateBodyComposition({weightKg:weight,heightCm:user.height,age:user.age,sex:user.sex,
    calibrationOffset:user.calibrationOffset,impedances}) : null;
  const record={schema_version:1,record_id:crypto.randomUUID(),measured_at:formatChinaParts(Date.now()).iso,
    device_name:deviceName,simulated,calibration_offset:user?.calibrationOffset ?? 0,
    raw:{weight_kg:weight,adcs,impedances,has_impedance:impedances.length>0},composition};
  persist([{record,status:'pending'},...records()]);
  $('weight').textContent=String(weight);
  drawMetrics({...composition,resistance_ohm:composition?.resistance_ohm ?? impedances.find(r=>r>=100 && r<=1500)});
  $('provenance').textContent=composition?.has_impedance?'来自本地 BIA 阻抗估算':
    !impedances.length?'仅体重，未测到阻抗':!user?'收到阻抗，未填写资料':'无有效阻抗，仅 BMI 估算';
  $('guide').textContent=simulated?'模拟记录已保存':!user?'体重已保存。填写个人资料后，下次可估算身体指标。':impedances.some(v=>v>0)?'✅ 体重和体脂都已保存，可以下秤了':'⚠️ 只保存了体重，没测到体脂（下次请赤脚、站稳别动）';
  if (configured()) void syncPendingRecords();
}
function finish(s, weight=s.lastStableWeight, adcs=[], impedances=[]) {
  if (s.finalizedForSession || !(weight>0)) return;
  clearTimeout(s.fallbackTimer);
  try {
    saveRecord(weight,adcs,impedances,s.user,s.device.name || 'AFU-WL');
    s.finalizedForSession=true;
  } catch { note('记录保存失败，请检查浏览器存储空间或导出已有记录。'); }
}
function disconnected(s) {
  if (session!==s) return;
  for (const c of s.notifyChars||[]) c.removeEventListener('characteristicvaluechanged',s.listener);
  s.device?.removeEventListener('gattserverdisconnected',s.onDisconnect);
  clearTimeout(s.fallbackTimer);
  finish(s); session=null;
  $('ble').textContent='蓝牙未连接'; $('disconnect').hidden=true;
  $('connect').disabled=$('scan').disabled=!navigator.bluetooth;
  if (s.auto && !s.connected) return;
  if (!s.finalizedForSession) $('guide').textContent='未完成称重，请唤醒秤后重新连接';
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
      } catch { note('个人资料未写入秤，仍可记录体重'); }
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
      $('guide').textContent='可以下一次称重了：赤脚站上去';
      continue;
    }
    if (s.finalizedForSession) break;
    if (e.kind==='weight' && e.weight_kg>0) {
      $('weight').textContent=String(e.weight_kg);
      if (e.stable) {
        s.lastStableWeight=e.weight_kg;
        $('guide').textContent='体重已锁定，继续赤脚站着别动，体脂出来后会提示「已保存」…';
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
    fallbackTimer:null,user:profile(config),auto};
  session=s;
  $('connect').disabled=$('scan').disabled=true;
  try {
    if (!auto) { rawFrames=[]; $('log').textContent='等待蓝牙报文'; }
    s.device=knownDevice || await navigator.bluetooth.requestDevice({...(scanAll?{acceptAllDevices:true}:
      {filters:[{namePrefix:'AFU'},{services:[SERVICE_UUID]}]}),optionalServices:[SERVICE_UUID,DEVICE_INFO_SERVICE_UUID,...PROBE_SERVICES]});
    if (!auto) { debug({step:'已选择设备',name:s.device.name||'(无名称)'}); step('正在连接 '+(s.device.name||'设备')+'…（最多等 15 秒）'); }
    s.onDisconnect=()=>disconnected(s);
    s.device.addEventListener('gattserverdisconnected',s.onDisconnect);
    let server;
    const deadline=Date.now()+45000;
    for (let attempt=1; ; attempt++) {
      try { server=await withTimeout(s.device.gatt.connect(),auto?6000:8000,'连接秤超时'); break; }
      catch(e) {
        if (auto) throw e;
        debug({step:'连接失败',attempt,error:e.message});
        try { s.device.gatt.disconnect(); } catch { /* Already closed. */ }
        if (Date.now()>deadline || session!==s) throw Error(e.message+'：请彻底关闭阿福 App（后台也划掉），踩一下秤再点连接');
        step('还没连上，继续重试（第 '+(attempt+1)+' 次）…上次的连接可能还没释放，踩一下秤能加快');
        await new Promise(r=>setTimeout(r,1000));
      }
    }
    if (auto) { rawFrames=[]; debug({step:'自动连上秤',name:s.device.name||''}); }
    s.connected=true; debug({step:'蓝牙已连上，读取服务'}); step('已连上，正在读取秤的服务…');
    s.listener=ev=>notification(s,ev.target.value,ev.target.uuid);
    let service=null;
    try { service=await withTimeout(server.getPrimaryService(SERVICE_UUID),10000,'读取服务超时'); } catch(e) { debug({step:'没有 FFB0 服务',error:e.message}); }
    if (service) {
      s.notifyChars=[await service.getCharacteristic(NOTIFY_UUID)];
      try { s.writeChar=await service.getCharacteristic(WRITE_UUID); } catch { /* Read-only measurement. */ }
      debug({step:'找到已知服务 FFB0'});
    } else {
      // Unknown scale layout: list every visible service and subscribe to all notify/indicate characteristics.
      const services=server.getPrimaryServices?await withTimeout(server.getPrimaryServices(),10000,'读取服务列表超时'):[];
      debug({step:'秤开放的服务',services:services.map(x=>x.uuid)});
      s.notifyChars=[];
      for (const sv of services) {
        const chars=await sv.getCharacteristics().catch(()=>[]);
        debug({service:sv.uuid,chars:chars.map(c=>({uuid:c.uuid,props:Object.keys(PROPS).filter(k=>c.properties[k])}))});
        for (const c of chars) if (c.properties.notify||c.properties.indicate) s.notifyChars.push(c);
      }
      if (!s.notifyChars.length) throw Error('秤没有可订阅的数据通道（已把服务列表写入调试日志，请复制发给助手）');
      debug({step:'未找到 FFB0，改为监听全部通知通道',count:s.notifyChars.length});
    }
    if (session!==s) return;
    $('weight').textContent='--.-'; drawMetrics(); $('provenance').textContent='等待测量';
    $('guide').textContent='请赤脚站稳，等待体重锁定';
    for (const c of s.notifyChars) {
      c.addEventListener('characteristicvaluechanged',s.listener);
      try { await c.startNotifications(); } catch(e) { debug({subscribeFailed:c.uuid,error:e.message}); }
    }
    s.notify=s.notifyChars[0];
    if (session!==s) return;
    $('ble').textContent='蓝牙已连接'; $('disconnect').hidden=false;
    note('已连接，请赤脚站稳；10 秒内没有读数请展开「原始蓝牙报文与排错」复制日志');
    remember(s.device);
  } catch(e) {
    try { if (s.device?.gatt.connected) s.device.gatt.disconnect(); } catch { /* Closed. */ }
    disconnected(s);
    if (auto && !s.connected) { showWaiting(); return; }
    debug({step:'连接结束',error:e.message}); note('蓝牙连接未完成：'+e.message); $('guide').textContent='没连上：'+e.message;
  }
}
// Auto-connect: after the scale is picked once, keep trying it whenever the page is visible.
let autoDevice=null, autoTimer=null, watching=false, autoPaused=false;
function showWaiting() {
  if (!autoDevice || session || autoPaused) return;
  $('ble').textContent='自动等待秤'; $('guide').textContent='已记住秤：直接赤脚站上去，秤一亮就会自动连接';
}
function remember(device) {
  if (!device || autoDevice===device) return;
  autoDevice=device;
  if (device.watchAdvertisements && !watching) {
    device.addEventListener('advertisementreceived',()=>{ if (!session && document.visibilityState==='visible') void connect(false,device,true); });
    device.watchAdvertisements().then(()=>{ watching=true; }).catch(e=>debug({auto:'无法监听广播，改用定时重试',error:e.message}));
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
(function importFromLink() {
  const m=(globalThis.location?.hash||'').match(/^#cfg=([A-Za-z0-9_-]+)$/);
  if (!m) return;
  try {
    const raw=atob(m[1].replace(/-/g,'+').replace(/_/g,'/'));
    const values=JSON.parse(new TextDecoder().decode(Uint8Array.from(raw,c=>c.charCodeAt(0))));
    const picked=Object.fromEntries(cfgFields.filter(k=>['string','number'].includes(typeof values[k])).map(k=>[k,String(values[k])]));
    if (picked.owner && picked.repo && picked.token) { config={...config,...picked}; localStorage.setItem(CONFIG,JSON.stringify(config)); note('已从专属链接自动导入配置'); }
  } catch { note('专属链接里的配置无效'); }
  history.replaceState(null,'',location.pathname+location.search);
})();
fill(config); drawMetrics(); renderHistory(); void restoreRememberedScale();
$('unsupported').hidden=Boolean(navigator.bluetooth);
$('connect').disabled=$('scan').disabled=!navigator.bluetooth;
$('connect').onclick=()=>{ autoPaused=false; return connect(false); }; $('scan').onclick=()=>connect(true);
$('disconnect').onclick=()=>{ autoPaused=true; clearTimeout(autoTimer); session?.device.gatt.disconnect(); $('guide').textContent='已断开，需要时再点连接'; };
// Release the link when the page goes away, otherwise the scale stays "occupied" and the reopened page cannot connect.
window.addEventListener('pagehide',()=>{ try { session?.device.gatt.disconnect(); } catch { /* Closed. */ } });
document.addEventListener?.('visibilitychange',()=>{ if (document.visibilityState==='visible' && autoDevice && !session && !autoPaused) { clearTimeout(autoTimer); void connect(false,autoDevice,true).finally(autoLoop); } });
$('sync').onclick=syncPendingRecords;
$('form').onsubmit=e=>{
  e.preventDefault(); const values=formData();
  localStorage.setItem(CONFIG,JSON.stringify(values)); config=values; renderHistory(); note('配置已保存');
};
$('show').onclick=()=>{
  const hidden=$('token').type==='password'; $('token').type=hidden?'text':'password';
  $('show').textContent=hidden?'隐藏令牌':'显示令牌';
};
$('test').onclick=async()=>{
  const result=await testGiteeConnection(formData());
  note(result.error || result.warning || '私有仓库连接成功，默认分支 '+result.defaultBranch);
};
$('cfgExport').onclick=()=>{
  const {token,...shareable}=formData();
  $('configText').value=JSON.stringify(shareable); $('configText').select(); note('配置串已生成，复制后请妥善保管');
};
$('cfgImport').onclick=()=>{
  try {
    const values=JSON.parse($('configText').value);
    if (!values || typeof values!=='object' || Array.isArray(values)) throw Error();
    const picked=Object.fromEntries(cfgFields.filter(k=>['string','number'].includes(typeof values[k])).map(k=>[k,String(values[k])]));
    fill(picked);
    if (picked.token && picked.owner && picked.repo) {
      const merged={...formData(),...picked}; localStorage.setItem(CONFIG,JSON.stringify(merged)); config=merged; renderHistory();
      $('configText').value=''; note('配置已导入并保存（含令牌），可以点「测试 Gitee 连接」确认');
    } else note('配置已填入，请补填令牌后点「保存配置」');
  } catch { note('配置串不是有效的 JSON 对象'); }
};
$('copy').onclick=async()=>{
  try { await navigator.clipboard.writeText(rawFrames.map(x=>JSON.stringify(x)).join('\n')); note('调试日志已复制'); }
  catch { note('请长按调试日志复制'); }
};
$('simulate').onclick=()=>saveRecord(70,[510],[510],profile(config),'模拟秤',true);
$('export').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(records().map(x=>x.record),null,2)],{type:'application/json'}));
  const link=document.createElement('a'); link.href=url; link.download='afu-scale-local.json'; link.click(); setTimeout(()=>URL.revokeObjectURL(url),3000);
};
window.addEventListener('online',()=>{if(configured()) void syncPendingRecords();});
window.addEventListener('storage',ev=>{if(ev.key===RECORDS) renderHistory();});
if ('serviceWorker' in navigator) {
  const hadController=Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange',()=>{ if (hadController) location.reload(); });
  navigator.serviceWorker.register('./sw.js').then(r=>r.update()).catch(()=>note('离线缓存未就绪，请联网重新打开'));
}
$('log').textContent='等待蓝牙报文（网页版本 '+APP_VERSION+'）';
$('version').textContent='网页版本 '+APP_VERSION;
if (configured() && navigator.onLine && records().some(x=>x.status!=='synced')) void syncPendingRecords();
