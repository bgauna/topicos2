import { createServiceAuthentication } from '@ticketera/contracts/trust';

export const identityPermissions = [
  'identity:authorization:read',
  'identity:register',
  'identity:login',
  'identity:promote',
];

export function identityAuthentication(clients) {
  return createServiceAuthentication('identity', clients, {
    'identity.register': {
      receiver: 'identity',
      method: 'POST',
      senders: ['api-gateway'],
      permission: 'identity:register',
    },
    'identity.login': {
      receiver: 'identity',
      method: 'POST',
      senders: ['api-gateway'],
      permission: 'identity:login',
    },
    'identity.promote': {
      receiver: 'identity',
      method: 'PATCH',
      senders: ['api-gateway'],
      permission: 'identity:promote',
    },
    'identity.authorization': {
      receiver: 'identity',
      method: 'GET',
      senders: clients
        .filter(({ id }) => id !== 'api-gateway')
        .map(({ id }) => id),
      permission: 'identity:authorization:read',
    },
  });
}
