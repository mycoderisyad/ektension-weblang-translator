// Recent API activity shown in the settings panel.

import { StorageUtils } from '../common/storage.js';
import { RuntimeEvents } from '../common/runtimeEvents.js';
import { broadcastRuntimeEvent } from './events.js';

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 20;
const PERSIST_DELAY_MS = 1000;

let logs = null;
let loading = null;
let persistTimer = null;

async function loadLogs() {
  if (!logs) {
    // Concurrent first calls share one read so no entry is overwritten.
    loading ||= StorageUtils.getLocal(['apiActivityLogs']).then((stored) => {
      logs ||= Array.isArray(stored.apiActivityLogs) ? stored.apiActivityLogs : [];
    });
    await loading;
  }
  const oldestAllowed = Date.now() - MAX_AGE_MS;
  logs = logs.filter((log) => Date.parse(log.timestamp) >= oldestAllowed).slice(0, MAX_ENTRIES);
  return logs;
}

function schedulePersist() {
  // Batches arrive several per second during page translation; one write per
  // second is enough.
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    StorageUtils.setLocal({ apiActivityLogs: logs || [] });
  }, PERSIST_DELAY_MS);
}

export async function addApiLog(entry) {
  await loadLogs();
  logs.unshift({ timestamp: new Date().toISOString(), ...entry });
  logs = logs.slice(0, MAX_ENTRIES);
  schedulePersist();
  broadcastRuntimeEvent(RuntimeEvents.API_LOG_UPDATED, { currentApi: logs[0]?.provider || 'None' });
}

export async function getApiLogSummary() {
  const current = await loadLogs();
  return {
    logs: current.slice(0, 10),
    currentApi: current[0]?.provider || 'None',
    details: current[0]
      ? `${current[0].type} (${current[0].success ? 'success' : 'failed'})`
      : 'No API request yet',
  };
}
