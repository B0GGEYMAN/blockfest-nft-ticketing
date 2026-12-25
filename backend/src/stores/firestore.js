import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

/**
 * Firestore store; see memory.js for the interface. `createOnce` and `take` are transactions, so they
 * hold across several server instances. Add a TTL policy on `expireAt` for the `shortLived`
 * collection group to have Firestore clean up leftovers.
 */
export function createFirestoreStore({ now }) {
  initializeApp({ credential: applicationDefault() });
  const db = getFirestore();
  const entryRef = (kind, key) => db.collection('shortLived').doc(`${kind}:${key}`);
  const isLive = (snapshot) => snapshot.exists && snapshot.get('expireAt').toMillis() > now() * 1000;
  const read = async (ref) => (await ref.get()).data() ?? null;

  return {
    createOnce(kind, key, value, expiresAt) {
      const ref = entryRef(kind, key);
      return db.runTransaction(async (tx) => {
        if (isLive(await tx.get(ref))) return false;
        tx.set(ref, { value, expireAt: Timestamp.fromMillis(expiresAt * 1000) });
        return true;
      });
    },
    take(kind, key) {
      const ref = entryRef(kind, key);
      return db.runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        if (!snapshot.exists) return null;
        tx.delete(ref);
        return isLive(snapshot) ? snapshot.get('value') : null;
      });
    },
    getEvent: (id) => read(db.collection('events').doc(id)),
    /** The 500 latest events, in order of start time. */
    async listEvents() {
      const snapshot = await db.collection('events').orderBy('startTime').limitToLast(500).get();
      return snapshot.docs.map((doc) => doc.data());
    },
    async putEvent(event) {
      await db.collection('events').doc(event.id).set(event);
    },
    getVipList: (eventId) => read(db.collection('vipLists').doc(eventId)),
    async putVipList(eventId, list) {
      await db.collection('vipLists').doc(eventId).set(list);
    },
  };
}
