import { createServiceAuthentication } from '@ticketera/contracts/trust';
import { identitySession } from '@ticketera/contracts/identity';
import {
  adminAcl,
  adminIdentityStatus,
  adminUser,
  adminUsers,
} from '@ticketera/contracts/admin';

export const identityPermissions = [
  'identity:authorization:read',
  'identity:register',
  'identity:login',
  'identity:promote',
  identitySession.permission,
  ...[adminUsers, adminUser, adminIdentityStatus].map(
    ({ permission }) => permission,
  ),
];

export function identityAuthentication(clients) {
  return createServiceAuthentication('identity', clients, {
    ...adminAcl('identity', [adminUsers, adminUser, adminIdentityStatus]),
    [identitySession.name]: {
      receiver: 'identity',
      method: identitySession.method,
      senders: ['api-gateway'],
      permission: identitySession.permission,
    },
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
