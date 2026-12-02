export const SERVICE_UUID = '0000ffb0-0000-1000-8000-00805f9b34fb';
export const WRITE_UUID = '0000ffb1-0000-1000-8000-00805f9b34fb';
export const NOTIFY_UUID = '0000ffb2-0000-1000-8000-00805f9b34fb';
export const DEVICE_INFO_SERVICE_UUID = '0000180a-0000-1000-8000-00805f9b34fb';
export const PACKET_WEIGHT = 213, PACKET_ADC = 214, PACKET_HISTORY = 216, PACKET_SETTING = 223;

export const bytesToHex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('').toUpperCase();
export function hexToBytes(text) {
  const clean = text.replace(/[\s:-]/g, '');
  if (!/^(?:[\da-f]{2})*$/i.test(clean)) throw Error('报文 HEX 无效');
  return Uint8Array.from(clean.match(/../g) || [], pair => parseInt(pair, 16));
}
export const _getInt = x => Math.trunc(x * 10) % 10 >= 9 ? Math.trunc(x + 1) : Math.trunc(x);
function gunit(value, division, precision) {
  const raw = _getInt(value * (division < 3 ? 1000 : 100));
  switch (division) {
    case 0: return Math.trunc((raw + 5) / 10) / 100;
    case 1: case 4: {
      const n = Math.trunc((raw + (raw % 10 === 9 ? 10 : 0)) / 10);
      return (n + n % 2) / (division === 1 ? 100 : 10);
    }
    case 2: {
      const n = Math.trunc((raw + 20) / 10);
      return (Math.trunc(n / 10) * 10 + (n % 10 >= 5 ? 5 : 0)) / 100;
    }
    case 3: return Math.trunc((raw + 5) / 10) / 10;
    default: return Number(value.toFixed(precision));
  }
}
export const g2kgGeneral = (g, d, p) => gunit(g / 1000, d, p);
export const g2lbGeneral = (g, d, p) => gunit(g * 0.0022046, d, p);
export function decodeWeightFields(n) {
  const weight_g = n & 0x3ffff, kg = (n >>> 18) & 7, lb = (n >>> 21) & 7;
  const precision_kg = kg <= 2 ? 2 : 1, precision_lb = lb <= 2 ? 2 : 1;
  const weight_lb = g2lbGeneral(weight_g, lb, precision_lb), weight_st = Math.trunc(weight_lb / 14);
  const bit = i => (n >>> i) & 1, state = bit(31);
  return {weight_g, precision_kg, precision_lb, kg_scale_division: kg, lb_scale_division: lb,
    weight_kg: g2kgGeneral(weight_g, kg, precision_kg), weight_lb, weight_st,
    weight_st_lb: Number((weight_lb - weight_st * 14).toFixed(4)), state, stable: Boolean(state),
    dianji: bit(24), supportHr: bit(25), supportPh: bit(26), supportZx: bit(27), has_temperature: bit(28)};
}
export function normalizeImpedances(adcs, kg) {
  const values = adcs.length === 5 ? [adcs[4], ...adcs.slice(0,4)] :
    adcs.map(v => v >= 1500 && kg > 0 ? ((v - 1000 - kg * 10 * 0.4) / 0.6) / 10 : Number(v));
  return values.map(v => Math.round(v * 100) / 100);
}
const u16 = (p,i) => p[i] * 256 + p[i+1];
const u32 = (p,i) => u16(p,i) * 65536 + u16(p,i+2);
const tail = p => ({alg_type: p.at(-2), unit: p.at(-1)});
function history(p) {
  if (p.length < 10) return [];
  const special = p[0] === 42, start = special ? 1 : 2;
  const e = {kind:'history', time:u32(p,start), weight:decodeWeightFields(u32(p,start+4)), adcs:[]};
  let i = start + 8, count = 0, skip = 0;
  if (special) {
    if (p.length < 16) return [];
    e.adcs.push(u16(p,9)); e.hr = p[15]; i = 16;
  } else {
    e.history_type = p[1];
    if (p[1] === 0 && p.length >= 14) {
      e.hr = p[12]; count = p[13]; i = 14;
    } else if (p[1] === 2 && p.length >= 12) {
      e.remainHistoryCount = p[10]; count = p[11]; e.hr = 0; i = 12;
    } else { count = 2; skip = 2; }
    for (let j = 0; j < count && i+2 <= p.length; j++, i+=2) e.adcs.push(u16(p,i));
    i += skip;
  }
  if (i+2 <= p.length) Object.assign(e, {alg_type:p[i], unit:p[i+1]});
  return [e];
}
function decode(frame) {
  const p = [frame[1], ...frame.slice(4)];
  switch (frame[0]) {
    case PACKET_WEIGHT: {
      const e = {kind:'weight', mode:p[5], ...decodeWeightFields(u32(p,1)), ...tail(p)};
      if (e.mode === 1 || e.mode === 2) {
        const power = p[e.mode === 1 ? 7 : 10];
        Object.assign(e,{charging:power >>> 7, battery:power & 127});
        if (e.mode === 1) Object.assign(e,{calibrationMode:p[6], over_weight:p[8]});
        else e.support_funs = Array.from({length:32}, (_,i)=>i).filter(i=>(u32(p,6) >>> i) & 1);
      }
      return [e];
    }
    case PACKET_ADC: {
      const i = 3 + 2*p[1];
      if (p[0] & 128 || i >= p.length) return [];
      const adcs = Array.from({length:p[1]}, (_,j)=>u16(p,3+2*j));
      const e = {kind:'adc', mode:p[i], adcs, ...tail(p)};
      if (e.mode === 1 && i+5 <= p.length) Object.assign(e, decodeWeightFields(u32(p,i+1)));
      e.impedances = normalizeImpedances(adcs, e.weight_kg);
      return [e];
    }
    case PACKET_HISTORY: return history(p);
    case PACKET_SETTING: {
      const e = {kind:'setting', operate_type:p[1]};
      if (p[1] === 6 && p.length >= 67) Object.assign(e,{signIndex:p[2], sign:bytesToHex(p.slice(3,67))});
      return [e];
    }
    default: return [];
  }
}
export function decodeAc29Weight(a,b,c) {
  if (a < 0x68) return null;
  return Math.round(((a-0x68)*65.536 + (b*256+c)/1000)*100)/100;
}
function ac29(p) {
  const impedance = p[2] === 2, i = impedance ? 10 : 3;
  const kg = decodeAc29Weight(p[i],p[i+1],p[i+2]);
  if (kg === null) return [];
  const events = [{kind:'weight', stable:impedance || Boolean(p[2]&128), weight_kg:kg, weight_g:Math.round(kg*1000)}];
  const adcs = [u16(p,4),u16(p,6)];
  if (impedance && adcs.some(Boolean)) events.push({kind:'adc',weight_kg:kg,adcs,impedances:normalizeImpedances(adcs,kg)});
  return events;
}
export class Scale27Protocol {
  constructor() { this._packets = []; }
  feed(input) {
    const packet = input instanceof DataView ? new Uint8Array(input.buffer,input.byteOffset,input.byteLength) : new Uint8Array(input);
    this._packets.push(Array.from(packet));
    const packets = this._packets, first = packets[0], [prefix, device] = first;
    const result = (status, frame=null, events=[], parser='scale27') => {
      if (status !== 'imperfect') this._packets = [];
      return {status, frame, events, parser};
    };
    if (first.length < 20) return result('imperfect');
    if (prefix !== 0xac || device & 128) return result('error');
    const type = first[18], group = first[19] >>> 5;
    const valid = (first.slice(2,19).reduce((a,b)=>a+b,0)&31) === (first[19]&31);
    let frame;
    if (type === PACKET_SETTING && first[2] === 6) {
      if (packets.length < 5) return result('imperfect');
      if (packets.length !== 5 || packets.some((p,i)=>p.length < 18 || (p[3]&15) !== i)) return result('error');
      frame = [type,device,0,67,6,packets[4][3] >>> 4,...packets.flatMap(p=>p.slice(4,18)).slice(0,64),group];
      return result(valid?'perfect':'verify_error',frame,valid?decode(frame):[]);
    }
    frame = [type,device,0,17,...first.slice(2,18),group];
    const events = valid ? decode(frame) : [];
    if (events.length) return result('perfect',frame,events);
    if (device === 0x29) {
      const fallback = ac29(first);
      if (fallback.length) return result('perfect',first,fallback,'fallback_ac29');
    }
    return result('verify_error',frame);
  }
}
export function encodeTimeAndUserInfo27({deviceType=0x27, protocolVer=1, age,height,sex,unit='kg',nowSec}) {
  const now = nowSec ?? Math.floor(Date.now()/1000);
  const male = ['male','m','man','男','1'].includes(String(sex).trim().toLowerCase());
  const bytes = Uint8Array.of(0xac,deviceType,now>>>24,now>>>16,now>>>8,now,
    -new Date().getTimezoneOffset()/15,({kg:0,lb:1,st:2,jin:3})[unit] ?? 0,1,height,0,0,age,male?1:2,0,0,3,0,0xd0,0);
  bytes[19] = bytes.slice(2,19).reduce((a,b)=>a+b,0);
  return bytes;
}
