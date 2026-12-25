/**
 * In-memory store for development and tests: one process, nothing survives a restart.
 *
 * Both stores share this interface. Times are unix seconds.
 *   createOnce(kind, key, value, expiresAt) -> false if an unexpired entry already exists
 *   take(kind, key)   -> value or null; removes it, so only one caller ever gets it
 *   getEvent / listEvents / putEvent, getVipList / putVipList
 */
export function createMemoryStore({ now }) {
  const entries = new Map();
  const events = new Map();
  const vipLists = new Map();

  const sweep = () => {
    const time = now();
    for (const [key, entry] of entries) if (entry.expiresAt <= time) entries.delete(key);
  };

  return {
    async createOnce(kind, key, value, expiresAt) {
      sweep();
      const id = `${kind}:${key}`;
      if (entries.has(id)) return false;
      entries.set(id, { value, expiresAt });
      return true;
    },
    async take(kind, key) {
      sweep();
      const id = `${kind}:${key}`;
      const entry = entries.get(id);
      entries.delete(id);
      return entry?.value ?? null;
    },
    async getEvent(id) {
      return events.get(id) ?? null;
    },
    async listEvents() {
      return [...events.values()].sort((a, b) => a.startTime - b.startTime);
    },
    async putEvent(event) {
      events.set(event.id, structuredClone(event));
    },
    async getVipList(eventId) {
      return vipLists.get(eventId) ?? null;
    },
    async putVipList(eventId, list) {
      vipLists.set(eventId, structuredClone(list));
    },
  };
}
