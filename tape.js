import {navyBodyFat, estimateBodyComposition} from './bodycomp.js';
import {formatChinaParts, prepareUpload, buildTapePath, sanitizeErrorMessage} from './gitee.js';

const COPY = {
  food:'食物', scale:'体重', tape:'软尺', settings:'设置', method:'美国海军围度法', title:'软尺 · 凛',
  waist:'腰围', neck:'脖子围', hip:'臀围', cm:'cm', how:'怎么量才准', instructions:'看说明 ›',
  examples:{waist:'示例 80.0', neck:'示例 36.0', hip:'示例 95.0'},
  tips:['早上空腹、上完厕所后量，每次同一时间。','腰围：男性量肚脐那一圈；女性量腰最细处。正常呼气后量，别吸肚子。',
    '脖子：喉结正下方，软尺略向前下斜。','女性还要量臀围：臀部最宽处。','软尺贴皮肤、不勒肉，量两次取平均。'],
  history:'记录', save:'计算并保存', needProfile:'请先填写身高和性别。', goSettings:'去设置',
  noRows:'暂无记录', first:'量一次就能和体脂秤对照', last:(m,d) => `上次 · ${m}月${d}日`,
  scaleValue:bf => `秤 ${bf}%`,
  comparison:(days, bf, diff) => {
    const when = days === 0 ? '同一天' : ` ${Math.abs(days)} 天${days < 0 ? '前' : '后'}`;
    const advice = diff <= 2 ? '两个数挺接近' : '差得有点多，下次同一天早上空腹各测一次再比';
    return `体脂秤${when} ${bf}%，差 ${diff} 个点，${advice}`;
  },
  measurements:r => `腰 ${r.waist_cm} · 颈 ${r.neck_cm}`+(r.hip_cm ? ` · 臀 ${r.hip_cm}` : '')+' cm',
  invalid:'数值不合理，请检查围度', saved:'已保存软尺记录', pending:'待上传 · ', retry:'点此重试',
  noConfig:'未配置 Gitee，记录先存在本机', uploading:'上传中…', synced:'已同步到 Gitee',
  failed:'同步失败，下次打开会再试：', localFailure:'保存失败，请检查本机浏览器存储',
};
const $ = id => document.getElementById(id);
const TAPE = 'afu_tape_records_v1', CONFIG = 'afu_scale_config_v1', SCALE = 'afu_scale_records_v1';
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const tapes = () => read(TAPE, []);
const config = () => read(CONFIG, {});
function node(tag, className, ...children) {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...children);
  return el;
}
document.title = COPY.title;
for (const el of document.querySelectorAll('[data-copy]')) el.textContent = COPY[el.dataset.copy];
$('tips').replaceChildren(...COPY.tips.map(tip => node('li','',tip)));

const day = at => formatChinaParts(at).iso.slice(0,10);
function scaleReadings(profile) {
  return read(SCALE, []).flatMap(({record:r}) => {
    if (r.simulated || !r.raw?.has_impedance) return [];
    const at = Date.parse(r.measured_at);
    if (!Number.isFinite(at)) return [];
    const value = estimateBodyComposition({weightKg:r.raw.weight_kg, heightCm:Number(profile.height),
      age:Number(profile.age), sex:profile.sex, impedances:r.raw.impedances, calibrationOffset:Number(profile.offset || 0)});
    return value?.has_impedance ? [{at, day:day(at), bf:value.body_fat_percent}] : [];
  });
}
function matchScale(r, scales) {
  const at = Date.parse(r.measured_at), date = day(at);
  let best = null;
  for (const scale of scales) {
    const distance = Math.abs(scale.at-at), same = date === scale.day;
    if (distance > 3*86400000) continue;
    if (!best || (same && !best.same) || (same === best.same && distance < best.distance))
      best = {...scale, distance, same};
  }
  return best;
}

function render() {
  const profile = config(), female = profile.sex === 'female';
  const valid = Number(profile.height) > 0 && (female || profile.sex === 'male');
  $('profile').hidden = valid;
  $('save').disabled = !valid;
  $('hipRow').hidden = !female;
  $('hip').required = female;

  const rows = tapes().slice(0,30), scales = rows.length ? scaleReadings(profile) : [];
  const entries = rows.map(({record:r,status}) => ({r,status,match:matchScale(r,scales)}));
  const latest = entries[0];
  for (const [id, example] of Object.entries(COPY.examples)) {
    const value = latest?.r[id+'_cm'];
    $(id).placeholder = Number.isFinite(value) ? value.toFixed(1) : example;
  }
  $('resultDate').hidden = $('result').hidden = !latest;
  if (latest) {
    const {r,match} = latest, date = day(Date.parse(r.measured_at));
    $('resultDate').textContent = COPY.last(+date.slice(5,7), +date.slice(8));
    $('result').textContent = r.body_fat_percent+'%';
    if (match) {
      const days = (Date.parse(match.day) - Date.parse(date)) / 86400000;
      const diff = Math.round(Math.abs(r.body_fat_percent - match.bf)*10)/10;
      $('compare').textContent = COPY.comparison(days,match.bf,diff);
    } else $('compare').textContent = COPY.first;
  } else $('compare').textContent = COPY.first;
  $('history').replaceChildren(...(entries.length ? entries.map(({r,match,status}) => {
    const info = node('div','',node('b','',r.body_fat_percent+'%'),node('small','',COPY.measurements(r)));
    const right = node('div','',node('small','',match ? COPY.scaleValue(match.bf) : '—'));
    if (status !== 'synced') {
      const retry = node('button','sync wait',COPY.pending+COPY.retry);
      retry.onclick = () => syncPending(true);
      right.append(node('div','',retry));
    }
    return node('div','item',node('span','time',day(Date.parse(r.measured_at)).slice(5).replace('-','/')),info,right);
  }) : [node('p','empty',COPY.noRows)]));
}

let timer, syncing = false;
function note(message, {warn = false, sub = '', retry = false} = {}) {
  clearTimeout(timer);
  $('notice').textContent = message;
  $('toast').className = warn ? 'toast warn' : 'toast';
  $('toastIcon').textContent = warn ? '!' : '✓';
  $('syncState').textContent = sub;
  if (retry) {
    const btn = node('button','sync wait',COPY.retry);
    btn.onclick = () => syncPending(true);
    $('syncState').append(btn);
  }
  $('toast').hidden = false;
  timer = setTimeout(() => { $('toast').hidden = true; },3500);
}

async function syncPending(notify = false) {
  if (syncing || !tapes().some(x => x.status !== 'synced')) return;
  const cfg = config();
  if (!(cfg.owner && cfg.repo && cfg.token)) {
    if (notify) note(COPY.noConfig, {sub:COPY.pending,retry:true});
    return;
  }
  syncing = true;
  try {
    if (notify) note(COPY.saved, {sub:COPY.uploading});
    const upload = await prepareUpload(cfg, fetch, buildTapePath);
    for (;;) {
      const item = tapes().find(x => x.status !== 'synced');
      if (!item) break;
      await upload(item.record);
      localStorage.setItem(TAPE, JSON.stringify(tapes().map(x => x.record.record_id === item.record.record_id ? {...x,status:'synced'} : x)));
    }
    note(COPY.synced);
  } catch (e) { note(COPY.failed+sanitizeErrorMessage(e.message,cfg.token), {warn:true,sub:COPY.pending,retry:true}); }
  finally { syncing = false; render(); }
}

$('form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const profile = config(), sex = profile.sex, height = Number(profile.height);
  const num = id => $(id).value === '' ? null : Number($(id).value);
  const m = {waistCm:num('waist'), neckCm:num('neck'), hipCm:sex === 'female' ? num('hip') : null};
  const bf = navyBodyFat({sex, heightCm:height, ...m});
  if (bf === null) { note(COPY.invalid,{warn:true}); return; }
  const record = {schema_version:1, kind:'tape', method:'us_navy_hodgdon_beckett', record_id:crypto.randomUUID(),
    measured_at:formatChinaParts(Date.now()).iso, sex, height_cm:height, waist_cm:m.waistCm, neck_cm:m.neckCm,
    ...(m.hipCm ? {hip_cm:m.hipCm} : {}), body_fat_percent:bf};
  try { localStorage.setItem(TAPE, JSON.stringify([{record,status:'pending'}, ...tapes()])); }
  catch { note(COPY.localFailure,{warn:true}); return; }
  render();
  note(COPY.saved);
  await syncPending(true);
});
window.addEventListener('pageshow',render);
window.addEventListener('storage', e => { if ([CONFIG,SCALE,TAPE].includes(e.key)) render(); });
render();
void syncPending();
