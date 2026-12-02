export const entryPrefix = "industrylab.ep.v1.";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function readEntries(data = []) {
  if (!Array.isArray(data)) throw new Error("Das EP-Punktebuch ist ungültig.");
  return data.map(row => {
    if (!row || !uuid.test(row.id) || !Number.isSafeInteger(row.updated) || row.updated < 1 || row.updated >= Number.MAX_SAFE_INTEGER - 1) {
      throw new Error("Ein EP-Eintrag enthält ungültige Buchungsdaten.");
    }
    const identity = { id: row.id, updated: row.updated };
    if (row.deleted === true) return { ...identity, deleted: true };
    const date = new Date(row.when + ":00Z");
    if (typeof row.when !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(row.when) ||
        !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 16) !== row.when ||
        typeof row.purpose !== "string" || !row.purpose.trim() || row.purpose.length > 160 ||
        !Number.isInteger(row.points) || row.points === 0 || row.points < -10 || row.points > 5) {
      throw new Error("Prüfe Datum, Anlass und EP (−10 bis +5, ohne 0).");
    }
    return { ...identity, when: row.when, purpose: row.purpose.trim(), points: row.points };
  });
}

export function localMinute(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

// Separate keys keep independent bookings from different tabs intact.
export function pointsBook(getStorage) {
  const entries = new Map();
  const pending = new Set();
  function newer(a, b) {
    return !b || a.updated > b.updated || (a.updated === b.updated && JSON.stringify(a) > JSON.stringify(b));
  }
  function sync() {
    const storage = getStorage();
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(entryPrefix)) continue;
      const [row] = readEntries([JSON.parse(storage.getItem(key))]);
      if (entryPrefix + row.id === key && newer(row, entries.get(row.id))) {
        entries.set(row.id, row);
        pending.delete(row.id);
      }
    }
  }
  function save(rows) {
    for (const row of readEntries(rows)) {
      if (!newer(row, entries.get(row.id))) continue;
      entries.set(row.id, row);
      pending.add(row.id);
    }
    try {
      sync();
      for (const id of pending) {
        getStorage().setItem(entryPrefix + id, JSON.stringify(entries.get(id)));
        pending.delete(id);
      }
    } catch { /* Pending changes remain available to the backup export. */ }
    return pending.size === 0;
  }
  return { entries, pending, save, sync };
}
