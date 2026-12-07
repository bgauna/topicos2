import { reactive } from 'vue';

const prefix = 'butaca:operation:';
export function createOperations() {
  const drafts = reactive(new Map());
  const records = new Map();
  const scope = (owner, event) => prefix + owner + ':' + event;
  function read(owner, event) {
    const id = scope(owner, event);
    if (records.has(id)) return records.get(id);
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(id));
      if (
        saved?.owner === owner &&
        saved?.event === event &&
        typeof saved.id === 'string'
      )
        return saved;
    } catch {
      /* El seguimiento puede continuar en memoria. */
    }
    return null;
  }
  function save(owner, event, body) {
    const value = { owner, event, id: crypto.randomUUID(), body };
    const id = scope(owner, event);
    records.set(id, value);
    try {
      window.sessionStorage.setItem(id, JSON.stringify(value));
    } catch {
      /* Continúa en memoria. */
    }
    return value;
  }
  function clear(owner, event) {
    const id = scope(owner, event);
    records.delete(id);
    try {
      window.sessionStorage.removeItem(id);
    } catch {
      /* Continúa en memoria. */
    }
  }
  function forget(owner) {
    for (const id of drafts.keys()) drafts.delete(id);
    for (const [id, value] of records)
      if (value.owner === owner) records.delete(id);
    try {
      const storage = window.sessionStorage;
      for (let i = storage.length - 1; i >= 0; i--) {
        const id = storage.key(i);
        if (id?.startsWith(prefix + owner + ':')) storage.removeItem(id);
      }
    } catch {
      /* La sesión se termina aunque el almacenamiento esté deshabilitado. */
    }
  }
  return {
    read,
    save,
    clear,
    forget,
    draft: (event) => drafts.get(event),
    propose: (event, body) => drafts.set(event, body),
    drop: (event) => drafts.delete(event),
  };
}
