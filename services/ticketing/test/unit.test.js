import { randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { beforeEach, expect, it, vi } from 'vitest';
import { createBudget } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import { inInventoryUnit } from '../src/unit.js';

vi.mock('node:crypto', async (importOriginal) => ({
  ...(await importOriginal()),
  randomInt: vi.fn(),
}));
vi.mock('node:timers/promises', async (importOriginal) => ({
  ...(await importOriginal()),
  setTimeout: vi.fn(),
}));
let elapsed;
beforeEach(() => {
  elapsed = 0;
  vi.mocked(randomInt).mockReset().mockReturnValueOnce(20).mockReturnValue(100);
  vi.mocked(delay)
    .mockReset()
    .mockImplementation(async (ms) => {
      elapsed += ms;
    });
});
const budget = (ms) => createBudget(() => BigInt(elapsed) * 1_000_000n, 0n, ms);
const aborted = (code) =>
  Object.assign(new Error(code), { original: { code } });
const fixture = () => ({
  query: vi.fn().mockResolvedValue([[]]),
  transaction: vi.fn(async (options, work) => {
    expect(options.isolationLevel).toBe('READ COMMITTED');
    return work({ state: 'transaction' });
  }),
});

it('repite la unidad hasta dos veces con jitter entre 20 y 100 ms', async () => {
  const connection = fixture();
  const work = vi
    .fn()
    .mockRejectedValueOnce(aborted('40P01'))
    .mockRejectedValueOnce(aborted('40001'))
    .mockResolvedValue('confirmado');
  const onCommit = vi.fn();
  expect(await inInventoryUnit(connection, budget(500), onCommit, work)).toBe(
    'confirmado',
  );
  expect(connection.transaction).toHaveBeenCalledTimes(3);
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(vi.mocked(randomInt).mock.calls).toEqual([
    [20, 101],
    [20, 101],
  ]);
  expect(vi.mocked(delay).mock.calls).toEqual([[20], [100]]);
});

it.each([
  [
    'agotamiento de reintentos',
    aborted('40001'),
    500,
    3,
    'DEPENDENCY_UNAVAILABLE',
  ],
  [
    'presupuesto menor que el backoff',
    aborted('40P01'),
    15,
    1,
    'DEPENDENCY_UNAVAILABLE',
  ],
  ['timeout de SQL', aborted('57014'), 500, 1, 'DEPENDENCY_UNAVAILABLE'],
  ['rechazo de negocio', new HttpError('CONFLICT'), 500, 1, 'CONFLICT'],
])('clasifica %s', async (name, error, ms, attempts, code) => {
  const work = vi.fn().mockRejectedValue(error);
  const connection = fixture();
  await expect(
    inInventoryUnit(connection, budget(ms), undefined, work),
  ).rejects.toMatchObject({ code });
  expect(connection.transaction, name).toHaveBeenCalledTimes(attempts);
});
