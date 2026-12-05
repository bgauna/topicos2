import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { gatewaySettings } from '../src/config.js';
import { createApp } from '../src/app.js';

const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const token = randomBytes(32).toString('base64url');
const variables = {
  GATEWAY_IDENTITY_ORIGIN: 'http://127.0.0.1:3001',
  GATEWAY_IDENTITY_SERVICE_TOKEN: token,
  GATEWAY_JWT_ISSUER: 'issuer',
  GATEWAY_JWT_AUDIENCE: 'audience',
  GATEWAY_JWT_PUBLIC_KEYS: JSON.stringify({
    main: key.publicKey.export({ type: 'spki', format: 'pem' }),
  }),
};

describe('Configuración del Gateway', () => {
  it('inicia con claves públicas y solo el origen de Identity configurado', () => {
    const config = gatewaySettings(variables);
    expect(config.port).toBe(3000);
    expect(config.jwt).not.toHaveProperty('privateKey');
    expect(config).not.toHaveProperty('database');
    expect(() => createApp({ config })).not.toThrow();
  });

  it.each([
    { PORT: '70000' },
    { GATEWAY_IDENTITY_ORIGIN: 'http://identity.example.invalid' },
    { GATEWAY_IDENTITY_ORIGIN: 'https://identity.example.invalid/internal' },
    { GATEWAY_IDENTITY_SERVICE_TOKEN: 'invalido' },
    { GATEWAY_JWT_PUBLIC_KEYS: '' },
  ])('rechaza configuración inválida con un mensaje fijo', (override) => {
    expect(() => gatewaySettings({ ...variables, ...override })).toThrow(
      'Configuración de Gateway inválida.',
    );
  });
});
