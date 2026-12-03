import {buildFoodPath, prepareUpload} from './gitee.js';

export const FOOD_EVENTS = 'timemore_dot_food_events_v1';
const rows = () => JSON.parse(localStorage.getItem(FOOD_EVENTS) || '[]');
let running;

// onProgress receives the current event id, then null when idle. Failures reject;
// the failed event stays pending so a retry uploads exactly the same record.
export async function syncFoodPending(config, onProgress = () => {}) {
  if (running) return running;
  if (!config?.owner || !config.repo || !config.token || !rows().some(x => x.status !== 'synced')) return;
  running = (async () => {
    const upload = await prepareUpload({...config, allowPublicRepo:false}, fetch, buildFoodPath);
    for (;;) {
      const next = rows().find(x => x.status !== 'synced');
      if (!next) break;
      onProgress(next.record.id);
      await upload(next.record);
      const latest = rows();
      const item = latest.find(x => x.record.id === next.record.id);
      if (!item) continue;
      item.status = 'synced';
      localStorage.setItem(FOOD_EVENTS, JSON.stringify(latest));
    }
  })();
  try { await running; }
  finally { running = null; onProgress(null); }
}
