import {navyBodyFat, estimateBodyComposition} from './bodycomp.js';
import {formatChinaParts, prepareUpload, buildTapePath, sanitizeErrorMessage} from './gitee.js';

const $ = id => document.getElementById(id);
const TAPE = 'afu_tape_records_v1', CONFIG = 'afu_scale_config_v1', SCALE = 'afu_scale_records_v1';
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const config = read(CONFIG, {});
const tapes = () => read(TAPE, []);
const height = Number(config.height), sex = config.sex;
const note = msg => { $('notice').textContent = msg; };

// Latest real scale reading with impedance, recomputed from raw data so older records use today's formula.
function latestScale() {
  const hit = read(SCALE, []).map(x => x.record).find(r => !r.simulated && r.raw?.has_impedance);
  if (!hit) return null;
  const c = estimateBodyComposition({weightKg:hit.raw.weight_kg, heightCm:height, age:Number(config.age), sex,
    impedances:hit.raw.impedances, calibrationOffset:Number(config.offset || 0)});
  return c?.has_impedance ? {at:hit.measured_at, bf:c.body_fat_percent} : null;
}

function render() {
  const rows = tapes();
  $('history').replaceChildren(...(rows.length ? rows.slice(0,30).map(({record:r,status}) => {
    const row = document.createElement('div'), sub = document.createElement('small');
    row.className = 'history-row';
    row.textContent = r.measured_at.slice(0,16).replace('T',' ')+' · 体脂 '+r.body_fat_percent+' %';
    sub.textContent = '腰 '+r.waist_cm+' · 颈 '+r.neck_cm+(r.hip_cm ? ' · 臀 '+r.hip_cm : '')+' cm · '+
      (status === 'synced' ? '已同步' : '待同步');
    row.append(document.createElement('br'), sub);
    return row;
  }) : ['暂无记录']));
}

async function syncPending() {
  if (!(config.owner && config.repo && config.token)) { note('未配置 Gitee，记录先存在本机'); return; }
  const pending = tapes().filter(x => x.status !== 'synced');
  if (!pending.length) return;
  try {
    const upload = await prepareUpload(config, fetch, buildTapePath);
    for (const item of pending) {
      await upload(item.record);
      localStorage.setItem(TAPE, JSON.stringify(tapes().map(x => x.record.record_id === item.record.record_id ? {...x, status:'synced'} : x)));
    }
    note('已同步到 Gitee');
  } catch (e) { note('同步失败，下次打开会再试：'+sanitizeErrorMessage(e.message, config.token)); }
  render();
}

if (!(height > 0) || !['male','female'].includes(sex)) {
  $('profile').textContent = '请先在体重秤页面的「个人资料」里填好身高和性别。';
  $('save').disabled = true;
} else {
  $('profile').textContent = '身高 '+height+' cm · '+(sex === 'male' ? '男' : '女')+'（来自体重秤页面的个人资料）';
  $('hipRow').hidden = sex !== 'female';
  $('hip').required = sex === 'female';
}

$('form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const num = id => $(id).value === '' ? null : Number($(id).value);
  const m = {waistCm:num('waist'), neckCm:num('neck'), hipCm:sex === 'female' ? num('hip') : null};
  const bf = navyBodyFat({sex, heightCm:height, ...m});
  if (bf === null) { note('数值不合理，请检查（腰围要大于脖子围）'); return; }
  const record = {schema_version:1, kind:'tape', method:'us_navy_hodgdon_beckett', record_id:crypto.randomUUID(),
    measured_at:formatChinaParts(Date.now()).iso, sex, height_cm:height, waist_cm:m.waistCm, neck_cm:m.neckCm,
    ...(m.hipCm ? {hip_cm:m.hipCm} : {}), body_fat_percent:bf};
  localStorage.setItem(TAPE, JSON.stringify([{record, status:'pending'}, ...tapes()]));
  $('result').textContent = '体脂约 '+bf+' %';
  const s = latestScale();
  $('compare').textContent = s ? '最近一次体脂秤（'+s.at.slice(5,16).replace('T',' ')+'）：'+s.bf+' %，相差 '+
    (Math.round((bf-s.bf)*10)/10)+' 个百分点' : '本机还没有带阻抗的体脂秤记录可对比';
  render();
  await syncPending();
});

render();
syncPending();
