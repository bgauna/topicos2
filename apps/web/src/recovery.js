const prefix = 'butaca:recovery:';
const horizon = 24 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const valid = (value) => typeof value === 'string' && uuid.test(value);
const tabStorage = () => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

export function createRecovery(storage = tabStorage(), clock = Date.now) {
  const memory = new Map();
  const fresh = new Set();
  const mass = new Map();
  const key = (user, reservation) => prefix + user + ':' + reservation;
  function remove(user, reservation) {
    const id = key(user, reservation);
    memory.delete(id);
    try {
      storage?.removeItem(id);
    } catch {
      /* Almacenamiento no disponible. */
    }
  }
  function read(user, reservation) {
    const id = key(user, reservation);
    let raw = memory.get(id);
    if (!raw) {
      try {
        raw = JSON.parse(storage?.getItem(id) ?? 'null');
      } catch {
        return null;
      }
    }
    if (raw === null || raw === undefined) return null;
    if (
      raw.user !== user ||
      raw.reservation !== reservation ||
      !valid(raw.body?.attemptRef) ||
      !valid(raw.key) ||
      raw.body.contractVersion !== 1 ||
      !['APPROVAL_PATH', 'DECLINE_PATH'].includes(raw.body.simulationCase) ||
      !Number.isFinite(raw.time) ||
      raw.time > clock() ||
      clock() - raw.time >= horizon
    ) {
      remove(user, reservation);
      return null;
    }
    const { attemptRef, contractVersion, simulationCase } = raw.body;
    return {
      user,
      reservation,
      key: raw.key,
      time: raw.time,
      body: { attemptRef, contractVersion, simulationCase },
    };
  }
  function save(user, reservation, simulationCase) {
    const attempt = {
      user,
      reservation,
      key: crypto.randomUUID(),
      time: clock(),
      body: {
        attemptRef: crypto.randomUUID(),
        contractVersion: 1,
        simulationCase,
      },
    };
    const id = key(user, reservation);
    fresh.delete(id);
    memory.set(id, attempt);
    try {
      storage?.setItem(id, JSON.stringify(attempt));
    } catch {
      /* Identidad conservada en esta página. */
    }
    return attempt;
  }
  function forget(user) {
    const scope = prefix + user + ':';
    for (const id of memory.keys()) if (id.startsWith(scope)) memory.delete(id);
    for (const id of fresh) if (id.startsWith(scope)) fresh.delete(id);
    for (const id of mass.keys()) if (id.startsWith(scope)) mass.delete(id);
    try {
      for (let i = (storage?.length ?? 0) - 1; i >= 0; i--) {
        const id = storage.key(i);
        if (id?.startsWith(scope)) storage.removeItem(id);
      }
    } catch {
      /* Cierre de sesión sigue siendo local. */
    }
  }
  function list(user) {
    const keys = new Set(memory.keys());
    try {
      for (let i = 0; i < (storage?.length ?? 0); i++) keys.add(storage.key(i));
    } catch {
      /* Continúa con referencias de memoria. */
    }
    const scope = prefix + user + ':';
    return [...keys]
      .filter((id) => id?.startsWith(scope))
      .map((id) => read(user, id.slice(scope.length)))
      .filter(Boolean);
  }
  return {
    read,
    save,
    remove,
    forget,
    list,
    register: (user, reservation) => fresh.add(key(user, reservation)),
    isNew: (user, reservation) => fresh.has(key(user, reservation)),
    readMass: (user, event) => mass.get(key(user, event)),
    writeMass: (user, event, value) => mass.set(key(user, event), value),
  };
}
