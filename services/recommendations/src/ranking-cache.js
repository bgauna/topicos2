import { randomUUID } from 'node:crypto';
import { setInterval, clearInterval } from 'node:timers';
import { createClient } from '@redis/client';

const spaceKey = 'rc:space';
const key = (space, kind) => `rc:${space}:${kind}`;
const boundary = `
local function older(a,b)
  return b and (#a<#b or (#a==#b and a<b))
end
if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2]=='advance' then
  local old=redis.call('GET',KEYS[2])
  if not old or older(old,ARGV[3]) then
    redis.call('SET',KEYS[2],ARGV[3],'PX',600000)
  end
  return 1
end
if older(ARGV[3],redis.call('GET',KEYS[2])) or
   older(ARGV[4],redis.call('GET',KEYS[3])) then return -1 end
if ARGV[2]=='read' then
  return redis.call('GET',KEYS[4])
end
redis.call('SET',KEYS[4],ARGV[5],'PX',ARGV[6])
return 1`;

export function rankingCache(client, connection, observe = () => {}) {
  let space = null;
  let rotate = true;
  let current;
  const call = () =>
    client.withCommandOptions({
      abortSignal: globalThis.AbortSignal.timeout(40),
      rejectInFlight: true,
    });
  const evaluate = (keys, args) =>
    call().eval(boundary, { keys, arguments: args });
  async function cleanupQuery(sql, bind) {
    const started = globalThis.performance.now();
    let resultado = 'success';
    try {
      return await connection.query(sql, { bind });
    } catch (error) {
      resultado = 'error';
      throw error;
    } finally {
      observe(
        'projection_sql_statements_total',
        { clase: 'cleanup', resultado },
        globalThis.performance.now() - started,
      );
    }
  }
  async function drain() {
    if (!client.isOpen) await client.connect();
    if (!client.isReady) return;
    if (rotate) {
      space = null;
      await call().set(spaceKey, randomUUID());
      rotate = false;
    }
    const selected = await call().get(spaceKey);
    if (!selected) {
      rotate = true;
      return;
    }
    if (selected !== space) space = null;
    const [pending] = await cleanupQuery(
      `
      SELECT scope,revision::text FROM app.cache_invalidation
      WHERE applied_space IS DISTINCT FROM $space ORDER BY changed_at LIMIT 100`,
      { space: selected },
    );
    for (const { scope, revision } of pending) {
      const advanced = await evaluate(
        [spaceKey, key(selected, 'revision:' + scope)],
        [selected, 'advance', revision],
      );
      if (advanced !== 1) {
        space = null;
        return;
      }
      await cleanupQuery(
        'UPDATE app.cache_invalidation SET applied_space=$space WHERE scope=$scope AND revision=$revision',
        { space: selected, scope, revision },
      );
    }
    if (pending.length < 100) space = selected;
  }
  const tick = () => {
    current ??= drain()
      .catch(() => {
        space = null;
        if (client.isOpen) client.destroy();
      })
      .finally(() => {
        current = undefined;
      });
    return current;
  };
  client.on('ready', () => {
    rotate = true;
    space = null;
    tick();
  });
  client.on('reconnecting', () => {
    space = null;
  });
  client.on('error', () => {
    space = null;
  });
  const timer = setInterval(tick, 250).unref();
  function keys(scope, entry) {
    return [
      spaceKey,
      key(space, 'revision:global'),
      key(space, 'revision:' + scope.subject),
      key(space, entry),
    ];
  }
  return {
    tick,
    async read(scope, type, entry, upperClock) {
      let resultado = 'bypass';
      const start = globalThis.performance.now();
      try {
        if (!space || !client.isReady) return null;
        const raw = await evaluate(keys(scope, entry), [
          space,
          'read',
          scope.epoch,
          scope.revision,
        ]);
        if (!raw) {
          resultado = 'miss';
          return null;
        }
        if (raw === -1) {
          resultado = 'invalid';
          return null;
        }
        const value = JSON.parse(raw);
        resultado = value.expiresAt > upperClock() ? 'hit' : 'expired';
        return resultado === 'hit' ? value : null;
      } catch {
        resultado = 'error';
        return null;
      } finally {
        observe(
          'redis_lookups_total',
          { tipo: type, resultado },
          globalThis.performance.now() - start,
        );
      }
    },
    async fill(scope, entry, value, upperClock) {
      if (!space || !client.isReady) return false;
      const remaining = Math.floor(value.expiresAt - upperClock());
      if (remaining < 1) return false;
      try {
        return (
          (await evaluate(keys(scope, entry), [
            space,
            'write',
            scope.epoch,
            scope.revision,
            JSON.stringify(value),
            String(remaining),
          ])) === 1
        );
      } catch {
        return false;
      }
    },
    async stop() {
      clearInterval(timer);
      if (client.isOpen) client.destroy();
      await current;
    },
  };
}

export function connectRankingCache(settings, connection, observe) {
  const client = createClient({
    url: settings.url,
    username: 'recommendations',
    password: settings.password,
    disableOfflineQueue: true,
    socket: { connectTimeout: 150, reconnectStrategy: false },
  });
  const cache = rankingCache(client, connection, observe);
  cache.tick();
  return cache;
}
