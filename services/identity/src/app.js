import { createLivenessApp } from '@ticketera/contracts/liveness';

export function createApp(options) {
  return createLivenessApp('identity', options);
}
