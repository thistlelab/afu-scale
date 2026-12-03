export function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(text), parts = [];
  for (let i=0; i<bytes.length; i+=8192) parts.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
  return btoa(parts.join(''));
}
export function base64ToUtf8(b64) {
  return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(b64.replace(/\s/g,'')), c=>c.charCodeAt(0)));
}
export function formatChinaParts(epochMs) {
  const stamp = new Date(epochMs+8*3600000).toISOString();
  const [YYYY,MM,DD,HH,mm,ss] = stamp.slice(0,19).split(/[-T:]/);
  return {YYYY,MM,DD,HH,mm,ss,iso:stamp.replace('Z','+08:00')};
}
export function buildRecordPath(record) {
  const {YYYY,MM,DD,HH,mm,ss} = formatChinaParts(Date.parse(record.measured_at));
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(record.record_id)) throw Error('记录 ID 无效');
  return `records/${YYYY}-${MM}/afu-scale-${YYYY}${MM}${DD}-${HH}${mm}${ss}-${record.record_id.slice(0,8)}.json`;
}
export function buildTapePath(record) {
  return buildRecordPath(record).replace(/^records\//,'tape/').replace('/afu-scale-','/afu-tape-');
}
export function buildFoodPath(record) {
  const {YYYY,MM,DD,HH,mm,ss} = formatChinaParts(Date.parse(record.measured_at));
  if (!/^afu-food-\d{8}-\d{6}-[A-Za-z0-9_-]{1,8}$/.test(record.id) ||
      !record.id.startsWith(`afu-food-${YYYY}${MM}${DD}-${HH}${mm}${ss}-`)) throw Error('食物记录 ID 无效');
  return `food/${YYYY}-${MM}/${record.id}.json`;
}
export function sanitizeErrorMessage(msg, token) {
  let text = String(msg);
  if (token) for (const s of [encodeURIComponent(token),token]) text = text.split(s).join('***');
  return text.replace(/https?:\/\/[^\s?#]+\?[^\s]*/gi,'[请求地址]');
}
const enc = encodeURIComponent;
function endpoint({owner,repo,token}) {
  if (![owner,repo,token].every(v=>typeof v === 'string' && v.trim()) || [owner,repo].some(v=>/^\.{1,2}$/.test(v))) throw Error('请填写 Gitee 用户、仓库和令牌');
  return `https://gitee.com/api/v5/repos/${enc(owner)}/${enc(repo)}`;
}
const options = {cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'};
export async function testGiteeConnection(config, fetchImpl=fetch) {
  let status = 0;
  const empty = {isPrivate:null,defaultBranch:'',fullName:''};
  try {
    const res = await fetchImpl(endpoint(config)+'?access_token='+enc(config.token), options);
    status = res.status;
    if (!res.ok) throw Error('仓库验证失败 HTTP '+status);
    const data = await res.json();
    if (typeof data.private !== 'boolean') throw Error('无法确认仓库可见性');
    return {ok:true,isPrivate:data.private,defaultBranch:sanitizeErrorMessage(data.default_branch || '',config.token),
      fullName:sanitizeErrorMessage(data.full_name || '',config.token),status,error:null,
      ...(!data.private && {warning:'警告：当前仓库是公开仓库，请改为私有仓库后再上传健康数据！'})};
  } catch(e) { return {ok:false,...empty,status,error:sanitizeErrorMessage(e.message,config.token)}; }
}
// One metadata read per batch. The returned closure is bound to that exact verified destination.
export async function prepareUpload(config, fetchImpl=fetch, pathFor=buildRecordPath) {
  const dest = {...config};
  const check = await testGiteeConnection(dest,fetchImpl);
  if (!check.ok || (!check.isPrivate && dest.allowPublicRepo !== true)) throw Error(check.error || check.warning);
  return async record => {
    try {
      const path = pathFor(record), url = endpoint(dest)+'/contents/'+path;
      const branch = dest.branch || 'master', token = dest.token;
      const res = await fetchImpl(url, {...options,method:'POST',headers:{'Content-Type':'application/json; charset=UTF-8'},
        body:JSON.stringify({access_token:token,content:utf8ToBase64(JSON.stringify(record,null,2)),
          message:(record.kind === 'food' ? 'food: ' : record.kind === 'tape' ? 'tape: ' : 'scale: ')+record.measured_at,branch})});
      if (res.ok) return {ok:true,path,alreadyExisted:false};
      if ([400,422].includes(res.status)) {
        const existing = await fetchImpl(url+'?access_token='+enc(token)+'&ref='+enc(branch),options);
        if (existing.ok) {
          const prior = JSON.parse(base64ToUtf8((await existing.json()).content));
          const same = record.kind === 'food'
            ? Object.keys(record).every(k => prior[k] === record[k]) && Object.keys(prior).length === Object.keys(record).length
            : prior.record_id === record.record_id;
          if (same) return {ok:true,path,alreadyExisted:true};
        }
        throw Error('同名记录冲突，请核对仓库记录');
      }
      throw Error('上传失败 HTTP '+res.status);
    } catch(e) { throw Error(sanitizeErrorMessage(e.message,dest.token)); }
  };
}
export async function uploadRecordToGitee(config, record, fetchImpl=fetch) {
  return (await prepareUpload(config,fetchImpl))(record);
}
