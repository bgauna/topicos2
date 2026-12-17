import { expect, it } from 'vitest';
import { rankCandidates, minuteMs } from '../src/ranking.js';
import { stillCurrent, countCurrentPopularity } from '../src/ranking-store.js';

const day = 1440 * minuteMs;
const evaluatedAt = '2026-12-15T12:00:00.000Z';
const instant = Date.parse(evaluatedAt);
const id = (value) =>
  '00000000-0000-4000-8000-' + String(value).padStart(12, '0');
const event = (value, category, future, popularity, state = 'PUBLISHED') => ({
  id: id(value),
  category,
  starts_at: new Date(instant + future).toISOString(),
  popularity,
  state,
  title: 'Evento ' + value,
});
const concert = event(1, 'música', 6 * day, 6);
const theater = event(2, 'teatro', 3 * day, 27);
const history = [
  { category: 'música', purchases: '6' },
  { category: 'teatro', purchases: '4' },
];
const rank = (categories, history, candidates, at = evaluatedAt) =>
  rankCandidates({ evaluatedAt: at, categories, history, candidates });

it('3.1 reproduce los cinco ejemplos de D-II-01 con redondeo exacto', () => {
  const music = rank(['música'], history, [theater, concert]);
  expect(music.mode).toBe('PERSONALIZED');
  expect(music.items.map(({ score }) => score)).toEqual([7900, 3100]);
  expect(music.items[0]).toMatchObject({
    factors: {
      preference: 10_000,
      history: 6000,
      popularity: 3000,
      proximity: 8000,
    },
    contributions: {
      preference: 5000,
      history: 1800,
      popularity: 300,
      proximity: 800,
    },
  });
  expect(rank(['música'], [], [concert]).items[0].score).toBe(8714);
  expect(
    rank([], [], [concert, theater]).items.map(({ score }) => score),
  ).toEqual([9500, 5500]);
});

it('3.1 distingue historial solo, señales ausentes y factores disponibles en cero', () => {
  const historical = rank([], history, [concert]);
  expect(historical.items[0]).toMatchObject({
    score: 5800,
    factors: { history: 6000, popularity: 3000, proximity: 8000 },
  });
  expect(historical.items[0].factors).not.toHaveProperty('preference');
  const noMatch = event(3, 'deportes', 31 * day, 0);
  expect(rank(['música'], history, [noMatch]).items[0]).toMatchObject({
    score: 0,
    factors: { preference: 0, history: 0, popularity: 0, proximity: 0 },
  });
  expect(rank([], [], [noMatch]).mode).toBe('COLD_START');
});

it('3.1 filtra estados e inicios exactos, limita a 20 y desempata por fecha e UUID', () => {
  const equal = Array.from(Array(21).keys(), (index) =>
    event(index + 1, 'música', 32 * day, 0),
  );
  const candidates = [
    ...equal,
    event(25, 'música', 31 * day, 0),
    event(26, 'música', 0, 20),
    event(27, 'música', -1, 20),
    event(28, 'música', day, 20, 'DRAFT'),
    event(29, 'música', day, 20, 'CANCELLED'),
    event(30, 'música', day, 20, 'FINISHED'),
  ];
  const result = rank([], [], candidates);
  expect(result.items.map(({ id }) => id)).toEqual([
    id(25),
    ...equal.slice(0, 19).map(({ id }) => id),
  ]);
  expect(rank([], [], candidates.toReversed())).toEqual(result);
  const near = event(1, 'teatro', minuteMs, 1);
  expect(rank([], [], [near]).items).toHaveLength(1);
  expect(
    rank([], [], [near], new Date(instant + minuteMs).toISOString()).items,
  ).toEqual([]);
});

it('3.1 descarta un origen que cambió, un salto de reloj y el vencimiento exacto', () => {
  const row = {
    ready: true,
    active: id(1),
    epoch: '4',
    preference_revision: '2',
    sampled_at: new Date(instant + 1000),
    evaluated_at: new Date(instant),
    checked_at: new Date(instant),
    primary_started_at: new Date(instant - day),
  };
  const snapshot = { row, sent: 0, received: 5 };
  const guard = {
    row: { ...row, sampled_at: new Date(instant + 1010) },
    sent: 10,
    received: 15,
  };
  const result = {
    items: [{ starts_at: new Date(instant + 1075).toISOString() }],
  };
  expect(stillCurrent(snapshot, guard, result, 24)).toBe(true);
  expect(stillCurrent(snapshot, guard, result, 25)).toBe(false);
  expect(
    stillCurrent(
      snapshot,
      { ...guard, row: { ...guard.row, epoch: '5' } },
      result,
      24,
    ),
  ).toBe(false);
  expect(
    stillCurrent(
      snapshot,
      {
        ...guard,
        row: { ...guard.row, sampled_at: new Date(instant + 10000) },
      },
      result,
      24,
    ),
  ).toBe(false);
  expect(
    stillCurrent(
      snapshot,
      {
        ...guard,
        row: { ...guard.row, primary_started_at: new Date(instant) },
      },
      result,
      24,
    ),
  ).toBe(false);
});

it('3.1 redondea una mitad exacta hacia arriba y limita el contrato de transporte', () => {
  const near = event(9, 'música', 30 * day - 129_859_200, 1);
  expect(rank([], [], [near]).items[0].score).toBe(501);
  const extensive = Array.from(Array(20).keys(), (index) => ({
    ...event(index + 1, '猫'.repeat(80), day, 20),
    title: '界'.repeat(120),
  }));
  const many = rank(
    ['猫'.repeat(80)],
    [{ category: '猫'.repeat(80), purchases: '1' }],
    extensive,
  );
  expect(many.items).toHaveLength(20);
  expect(
    new globalThis.TextEncoder().encode(JSON.stringify(many)).byteLength,
  ).toBeLessThan(32 * 1024);
});

it('4.1 recompone ventanas de popularidad desde tramos con minuto de cierre', () => {
  const date = (difference) => new Date(instant + difference).toISOString();
  const event_id = id(1);
  const rows = [
    { event_id, minute: date(-30 * day), purchases: 100 },
    { event_id, minute: date(-30 * day + minuteMs), purchases: 4 },
    { event_id, minute: date(0), purchases: 2 },
    { event_id, minute: date(minuteMs), purchases: 8 },
  ];
  expect(countCurrentPopularity(rows, instant).get(event_id)).toBe(6);
  expect(countCurrentPopularity(rows, instant + minuteMs).get(event_id)).toBe(
    10,
  );
});
