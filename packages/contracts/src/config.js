import { z } from 'zod';

export class ConfigurationError extends Error {
  constructor() {
    super('La configuración no cumple el esquema.');
    this.name = 'ConfigurationError';
    this.code = 'INVALID_CONFIGURATION';
  }
}

export function parseConfig(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ConfigurationError();
  }

  return result.data;
}

const nodeConfigSchema = z
  .object({
    nodeVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
    manifestVersion: z.string(),
    runtimeVersion: z.string(),
  })
  .refine(({ nodeVersion, manifestVersion, runtimeVersion }) => {
    return manifestVersion === nodeVersion && runtimeVersion === nodeVersion;
  });

export function parseNodeConfig(input) {
  return parseConfig(nodeConfigSchema, input);
}
