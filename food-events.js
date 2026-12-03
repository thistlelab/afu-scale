import {formatChinaParts} from './gitee.js';

export const OPEN_MS = 12 * 60 * 60 * 1000;
export const CONFIRM_MS = 3 * 60 * 60 * 1000;

// Events are in local append order. Expiry affects the picker only.
export function foodGroups(events, now = Date.now()) {
  const groups = new Map();
  for (const r of events) {
    if (r.event === 'before') groups.set(r.pair_id, {before:r, status:'open'});
    const group = groups.get(r.pair_id);
    if (group && r.event === 'after' && group.status !== 'void') {
      group.status = 'done';
      group.after = r;
    }
    if (group && r.event === 'void') group.status = 'void';
  }
  const active = [...groups.values()].filter(g => g.status === 'open' &&
    now - Date.parse(g.before.measured_at) <= OPEN_MS);
  const today = formatChinaParts(now).iso.slice(0,10);
  const done = [...groups.values()].filter(g => g.status === 'done' && g.after.measured_at.startsWith(today))
    .sort((a,b) => Date.parse(b.after.measured_at) - Date.parse(a.after.measured_at));
  return {groups, active, done};
}

export function recentLabels(events) {
  return [...new Set(events.slice().reverse().filter(r => r.event === 'before' || r.event === 'single')
    .map(r => r.label).filter(Boolean))].slice(0, 6);
}

export function makeFoodEvent(events, {event, grams, pairId, reweigh = false, ateAll = false, label = ''}, now = Date.now()) {
  const {groups, active, done} = foodGroups(events, now);
  let target, single;
  if (event === 'after') {
    target = (reweigh ? done : active).find(g => g.before.pair_id === pairId);
    if (!target) return {};
    if (reweigh) ateAll = target.after.ate_all;
  } else if (event === 'void') {
    target = groups.get(pairId);
    if (!target) {
      // Singles have no pair. Their void references the immutable single event ID.
      single = events.find(r => r.event === 'single' && r.id === pairId);
      if (!single || events.some(r => r.event === 'void' && r.pair_id === pairId)) return {};
    } else if (target.status === 'void') return {};
  } else if (!['before', 'single'].includes(event)) return {};

  const weight = event === 'void' ? null : Math.round(grams * 10) / 10;
  if (event !== 'void') {
    if (!Number.isFinite(grams)) return {error:'invalidWeight'};
    if (event === 'after') {
      if (weight >= target.before.grams) return {error:'heavyAfter'};
      if (weight < -5) return {error:'lowAfter'};
    } else {
      if (weight <= 0) return {error:'needFood'};
      if (weight >= 10000) return {error:'invalidWeight'};
    }
  }
  const {YYYY, MM, DD, HH, mm, ss, iso} = formatChinaParts(now);
  const key = `${YYYY}${MM}${DD}-${HH}${mm}${ss}-${crypto.randomUUID().slice(0,8)}`;
  const record = {schema_version:1, kind:'food', id:'afu-food-' + key, measured_at:iso, event,
    pair_id:event === 'before' ? 'p-' + key : target?.before.pair_id ?? single?.id ?? null,
    grams:weight, ate_all:event === 'after' && ateAll,
    label:target?.before.label ?? single?.label ?? Array.from(label.trim()).slice(0,20).join(''),
    device:'TIMEMORE_Dot', simulated:false};
  return {record, before:target?.before, single};
}
