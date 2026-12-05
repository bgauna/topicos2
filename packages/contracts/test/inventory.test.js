import { describe, expect, it } from 'vitest';
import {
  decimalPrice,
  inventoryInput,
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
