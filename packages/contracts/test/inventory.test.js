import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import {
  decimalPrice,
  inventoryInput,
  inventoryOutput,
  inventoryPrice,
  minorUnits,
} from '@ticketera/contracts/inventory';

describe('Precio e inventario exactos', () => {
  it.each([
    ['0.01', 1n],
    ['1.00', 100n],
    ['10000.00', 1000000n],
    ['90071992547409.93', 9007199254740993n],
    ['92233720368547758.07', 9223372036854775807n],
  ])('conserva %s en ida y vuelta', (price, minor) => {
    expect(inventoryPrice.parse(price)).toBe(price);
    expect(minorUnits(price)).toBe(minor);
    expect(decimalPrice(minor)).toBe(price);
  });
  it.each([
    '0.00',
    '-1.00',
    '+1.00',
    '1.001',
    '1.0',
    '01.00',
    '1e3',
    '1,00',
    '1.00\n',
    ' 1.00',
    '92233720368547758.08',
    '9'.repeat(10000),
    1.5,
  ])('rechaza precio fuera de contrato %#', (value) => {
    expect(inventoryPrice.safeParse(value).success).toBe(false);
  });
  it('rechaza revisiones fuera de BIGINT, campos protegidos y duplicados', () => {
    const zone = {
      zone_code: 'A',
      mode: 'NUMBERED',
      price: '1.00',
      seats: [{ seat_code: '1', enabled: true }],
    };
    for (const body of [
      { expected_revision: 'x', zones: [zone] },
      { expected_revision: '9223372036854775808', zones: [zone] },
      { expected_revision: '0', zones: [zone], gate: 'OPEN' },
      { expected_revision: '0', zones: [zone, zone] },
      { expected_revision: '0', zones: [{ ...zone, reserved_count: 2 }] },
      {
        expected_revision: '0',
        zones: [{ ...zone, seats: [...zone.seats, ...zone.seats] }],
      },
      { expected_revision: '0', zones: [{ ...zone, capacity: 0 }] },
    ])
      expect(inventoryInput.safeParse(body).success).toBe(false);
  });
});

describe('Modalidad de salida en Zod y OpenAPI', () => {
  const schemas = [
    inventoryOutput,
    ...['gateway', 'ticketing'].map((name) => {
      const api = JSON.parse(
        readFileSync(
          new URL('../openapi/' + name + '.json', import.meta.url),
          'utf8',
        ),
      );
      return z.fromJSONSchema(api.components.schemas.InventoryOutput);
    }),
  ];
  const id = '8bb76421-7b6e-4d0f-9411-5ea00cc631a1';
  const numbered = {
    id,
    zone_code: 'A',
    mode: 'NUMBERED',
    capacity: null,
    price: '0.01',
    price_revision: '9007199254740993',
    currency: 'ARS',
    scale: 2,
    seats: [{ id, seat_code: '01', enabled: false }],
  };
  const general = { ...numbered, mode: 'GENERAL', capacity: 0, seats: [] };
  const accepts = (zone) =>
    schemas.map(
      (schema) =>
        schema.safeParse({ event_id: id, revision: '1', zones: [zone] })
          .success,
    );

  it.each([
    ['NUMBERED con capacidad no nula', { ...numbered, capacity: 1 }],
    ['GENERAL con capacidad nula', { ...general, capacity: null }],
    ['GENERAL con asiento', { ...general, seats: numbered.seats }],
    ['GENERAL con capacidad negativa', { ...general, capacity: -1 }],
    ['GENERAL por encima del dominio', { ...general, capacity: 2147483648 }],
    [
      'NUMBERED con asiento inválido',
      { ...numbered, seats: [{ seat_code: '01' }] },
    ],
  ])('rechaza %s en los tres contratos de salida', (label, zone) => {
    expect(accepts(zone), label).toEqual([false, false, false]);
  });

  it('acepta ambas modalidades, incluida NUMBERED vacía y GENERAL de capacidad cero', () => {
    for (const zone of [
      numbered,
      { ...numbered, seats: [] },
      general,
      { ...general, capacity: 2147483647 },
    ])
      expect(accepts(zone)).toEqual([true, true, true]);
  });
});
