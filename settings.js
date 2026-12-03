import {estimateBodyComposition} from './bodycomp.js';
import {base64ToUtf8, formatChinaParts, prepareUpload, testGiteeConnection} from './gitee.js';
import {FOOD_EVENTS, syncFoodPending} from './food-sync.js';

export const COMMON_COPY = {
  food:'食物', weightTab:'体重', tape:'软尺', settings:'设置', cancel:'取消',
  linkImported:'已从专属链接自动导入配置', linkInvalid:'专属链接里的配置无效',
  saved:'已保存', missingRepo:'请先在设置中配置 Gitee 私有仓库', retry:'点此重试',
  uploading:'上传中…', syncDone:'已传给凛', syncPaused:'补传暂停：', pending:'待上传',
};
const COPY = {
  ...COMMON_COPY, title:'设置 · 凛', profile:'个人资料', height:'身高（cm）', age:'年龄（岁）',
  sex:'性别', choose:'请选择', male:'男', female:'女', offset:'体脂校准偏移（%）', unit:'单位',
  syncGroup:'同步给凛', gitee:'Gitee 私有仓库', connected:'已连接', unconfigured:'未配置', test:'测试连接',
  data:'数据与排错', export:'导出全部记录', configText:'配置串（换手机用）', simulate:'生成模拟记录（仅测上传链路）',
  owner:'仓库所有者（owner）', repo:'仓库名称（repo）', branch:'分支', pat:'访问令牌（PAT）',
  show:'显示令牌', hide:'隐藏令牌', save:'保存配置', configHint:'导出不含令牌。换手机时粘贴配置串，再补填令牌。',
  cfgExport:'导出配置串', cfgImport:'导入配置串', invalidConfig:'配置串不是有效的配置对象',
  tokenNeeded:'已导入资料，请补填令牌并保存仓库配置', imported:'配置已导入并保存',
  exported:'配置串已生成，可以复制', invalidField:'请检查输入的数值', tested:'私有仓库连接成功，默认分支 ',
  simulation:'模拟秤', simulated:'模拟记录已保存', count:n=>n+' 条', allSynced:'全部已同步',
};
export const CONFIG = 'afu_scale_config_v1', RECORDS = 'afu_scale_records_v1';
const LEGACY_FOOD = 'timemore_dot_food_records_v1', TAPE = 'afu_tape_records_v1';
const profileFields = ['height','age','sex','offset','unit'], destFields = ['owner','repo','branch','token'];
const $ = id => document.getElementById(id);
export const readRows = key => JSON.parse(localStorage.getItem(key) || '[]');
export const readConfig = () => JSON.parse(localStorage.getItem(CONFIG) || '{}');
export const configured = c => Boolean(c?.owner && c.repo && c.token);
function pick(values, fields) {
  return Object.fromEntries(fields.filter(k=>['string','number'].includes(typeof values?.[k])).map(k=>[k,String(values[k]).trim()]));
}
function saveConfig(values) {
  const merged = {...readConfig(), ...values};
  localStorage.setItem(CONFIG, JSON.stringify(merged));
  return merged;
}
export function importFromLink(note) {
  const match = globalThis.location?.hash?.match(/^#cfg=([A-Za-z0-9_-]+)$/);
  if (!match || history.state?.afuLinkImported) return;
  try {
    const values = JSON.parse(base64ToUtf8(match[1].replace(/-/g,'+').replace(/_/g,'/')));
    const picked = pick(values, [...profileFields, ...destFields]);
    if (!configured(picked)) throw Error();
    saveConfig(picked);
    history.replaceState({...history.state, afuLinkImported:true}, '');
    note(COPY.linkImported);
  } catch { note(COPY.linkInvalid); }
}

export function scaleProfile(c) {
  const height = Number(c.height), age = Number(c.age), calibrationOffset = Number(c.offset || 0);
  if (!(Number.isInteger(height) && height > 0 && height <= 255 && Number.isInteger(age) && age > 0 && age <= 120 &&
    ['male','female'].includes(c.sex) && Number.isFinite(calibrationOffset))) return null;
  return {height,age,sex:c.sex,unit:'kg',calibrationOffset};
}
export function storeWeight(weight, adcs, impedances, user, deviceName, simulated=false) {
  const composition = user ? estimateBodyComposition({weightKg:weight,heightCm:user.height,age:user.age,sex:user.sex,
    calibrationOffset:user.calibrationOffset,impedances}) : null;
  const record = {schema_version:1,record_id:crypto.randomUUID(),measured_at:formatChinaParts(Date.now()).iso,
    device_name:deviceName,simulated,calibration_offset:user?.calibrationOffset ?? 0,
    raw:{weight_kg:weight,adcs,impedances,has_impedance:impedances.length>0},composition};
  localStorage.setItem(RECORDS,JSON.stringify([{record,status:'pending'},...readRows(RECORDS)]));
  return record;
}

export async function syncWeightPending(dest, onProgress = () => {}) {
  if (!configured(dest)) return;
  const next = () => readRows(RECORDS).find(x => x.status !== 'synced');
  if (!next()) return;
  const sameDest = () => {
    const current = readConfig();
    return destFields.every(key => current[key] === dest[key]);
  };
  const upload = await prepareUpload(dest);
  while (sameDest()) {
    const item = next();
    if (!item) break;
    onProgress(item.record.record_id);
    let status = 'failed';
    try { await upload(item.record); status = 'synced'; }
    finally {
      const rows = readRows(RECORDS), current = rows.find(x=>x.record.record_id===item.record.record_id);
      if (current && sameDest()) {
        current.status = status;
        localStorage.setItem(RECORDS, JSON.stringify(rows));
      }
    }
  }
}

export function applyCopy(copy) {
  for (const el of document.querySelectorAll('[data-copy]')) el.textContent = copy[el.dataset.copy];
}
export function pageUI() {
  const toast = $('notice'), scrim = $('scrim');
  let active, opener, timer;
  function close() {
    if (!active) return;
    active.hidden = scrim.hidden = true;
    active = null;
    $('shell').inert = false;
    opener?.focus();
  }
  function open(id) {
    close();
    opener = document.activeElement;
    active = $(id);
    active.hidden = scrim.hidden = false;
    $('shell').inert = true;
    active.focus();
  }
  scrim.onclick = close;
  for (const button of document.querySelectorAll('[data-close]')) button.onclick = close;
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  function note(message, retry = null) {
    clearTimeout(timer);
    toast.className = retry ? 'toast warn' : 'toast';
    toast.replaceChildren(message);
    if (retry) {
      const button = document.createElement('button');
      button.className = 'sync'; button.textContent = COPY.retry; button.onclick = retry;
      toast.append(button);
    }
    toast.hidden = false;
    timer = setTimeout(()=>{ toast.hidden = true; }, 3500);
  }
  return {open,close,note};
}

function initSettings() {
  applyCopy(COPY);
  const {open,close,note} = pageUI();
  importFromLink(note);
  const fill = (values, fields) => {
    for (const k of fields) $(k).value = values[k] ?? ({offset:'0',unit:'kg',branch:'master'}[k] ?? '');
  };
  const pendingCount = () => [RECORDS, FOOD_EVENTS].reduce((n,k)=>n+readRows(k).filter(x=>x.status!=='synced').length,0);
  function render() {
    const ready = configured(readConfig());
    $('connected').textContent = ready ? COPY.connected : COPY.unconfigured;
    $('connected').className = ready ? 'okc' : '';
    $('queue').textContent = COPY.count(pendingCount());
  }
  fill(readConfig(), profileFields);
  for (const key of profileFields) {
    const el = $(key);
    el.disabled = false;
    el.onblur = () => {
      if (!el.checkValidity()) { el.reportValidity(); note(COPY.invalidField); return; }
      if (String(readConfig()[key] ?? '') === el.value.trim()) return;
      saveConfig({[key]:el.value.trim()}); note(COPY.saved);
    };
  }
  function editRepo(values) {
    fill(values, destFields);
    $('token').type = 'password'; $('show').textContent = COPY.show;
    open('giteeSheet');
  }
  $('openGitee').onclick = () => editRepo(readConfig());
  $('show').onclick = () => {
    const reveal = $('token').type === 'password';
    $('token').type = reveal ? 'text' : 'password';
    $('show').textContent = reveal ? COPY.hide : COPY.show;
  };
  $('form').onsubmit = e => {
    e.preventDefault();
    saveConfig(Object.fromEntries(destFields.map(k=>[k,$(k).value.trim()])));
    close(); render(); note(COPY.saved);
  };
  $('test').onclick = async () => {
    const result = await testGiteeConnection(readConfig());
    note(result.error || result.warning || COPY.tested + result.defaultBranch);
  };
  $('openConfig').onclick = () => { $('configText').value=''; open('configSheet'); };
  $('cfgExport').onclick = () => {
    $('configText').value = JSON.stringify(pick(readConfig(), [...profileFields,'owner','repo','branch']));
    $('configText').select(); note(COPY.exported);
  };
  $('cfgImport').onclick = () => {
    try {
      const values = JSON.parse($('configText').value);
      const picked = pick(values, [...profileFields,...destFields]);
      if (!Object.keys(picked).length) throw Error();
      $('configText').value = '';
      if (configured(picked)) {
        saveConfig(picked); close(); note(COPY.imported);
      } else {
        saveConfig(pick(picked,profileFields));
        editRepo({...readConfig(), token:'', ...pick(picked,destFields)}); note(COPY.tokenNeeded);
      }
      fill(readConfig(),profileFields); render();
    } catch { note(COPY.invalidConfig); }
  };
  let syncing = false;
  async function sync() {
    if (syncing) return;
    const config = readConfig();
    if (!pendingCount()) { note(COPY.allSynced); return; }
    if (!configured(config)) { note(COPY.missingRepo); return; }
    syncing = $('sync').disabled = true;
    const progress = () => { render(); note(COPY.uploading); };
    progress();
    try {
      const results = await Promise.allSettled([syncWeightPending(config, progress), syncFoodPending(config, progress)]);
      const failure = results.find(x=>x.status === 'rejected');
      if (failure) note(COPY.syncPaused + failure.reason.message, sync);
      else if (pendingCount()) note(COPY.pending, sync);
      else note(COPY.allSynced);
    } finally { syncing = $('sync').disabled = false; render(); }
  }
  $('sync').onclick = sync;
  $('simulate').onclick = () => {
    const config = readConfig();
    storeWeight(70,[510],[510],scaleProfile(config),COPY.simulation,true);
    render(); note(COPY.simulated);
    if (configured(config)) void sync();
  };
  $('export').onclick = () => {
    const data = {weight:readRows(RECORDS), food:readRows(FOOD_EVENTS), legacyFood:readRows(LEGACY_FOOD), tape:readRows(TAPE)};
    const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const link = document.createElement('a'); link.href = url; link.download = 'afu-health-local.json'; link.click();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
  };
  window.addEventListener('storage', render);
  window.addEventListener('pageshow', e => { if (e.persisted) { fill(readConfig(), profileFields); render(); } });
  render();
}

if (globalThis.document?.getElementById('settingsScreen')) initSettings();
