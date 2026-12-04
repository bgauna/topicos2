import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ConfigurationError,
  parseConfig,
  parseNodeConfig,
} from '@ticketera/contracts';

const validNodeConfig = {
  nodeVersion: '24.22.3',
  manifestVersion: '24.22.3',
  runtimeVersion: '24.22.3',
};

describe('parseNodeConfig', () => {
  it('acepta la misma versión exacta en los tres orígenes', () => {
    expect(parseNodeConfig(validNodeConfig)).toEqual(validNodeConfig);
  });

  it.each([
    { manifestVersion: '^24.22.3' },
    { runtimeVersion: '24.22.2' },
    { nodeVersion: 'lts/*' },
  ])('rechaza una versión incompatible (%j)', (override) => {
    expect(() => parseNodeConfig({ ...validNodeConfig, ...override })).toThrow(
      ConfigurationError,
    );
  });
});

describe('parseConfig', () => {
  it('devuelve los datos interpretados por el esquema', () => {
    expect(parseConfig(z.string().trim(), '  ejemplo  ')).toBe('ejemplo');
  });

  it('expone un error identificable sin incluir valores ni mensajes del esquema', () => {
    const secret = 'valor-sensible-de-prueba';
    const schema = z.object({
      sample: z.literal('permitido', { error: () => secret }),
    });

    expect.assertions(4);
    try {
      parseConfig(schema, { sample: secret });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        code: 'INVALID_CONFIGURATION',
        message: 'La configuración no cumple el esquema.',
      });
      expect(error).not.toHaveProperty('cause');
      expect(
        JSON.stringify(error, Object.getOwnPropertyNames(error)),
      ).not.toContain(secret);
    }
  });
});
