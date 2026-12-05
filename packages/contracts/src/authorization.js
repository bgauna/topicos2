import { HttpError } from './http-adapter.js';
import { authorizationSchema, identityPaths } from './identity-contract.js';

export function validatePrivileges(claims, user) {
  if (!user?.enabled) throw new HttpError('UNAUTHENTICATED');
  if (user.id !== claims.sub) throw new HttpError('DEPENDENCY_UNAVAILABLE');
  if (user.auth_version !== claims.auth_version)
    throw new HttpError('AUTH_VERSION_STALE');
  return user;
}

const privilegesOperation = {
  method: 'GET',
  status: 200,
  output: authorizationSchema,
  retry: 'read',
  errors: [
    'NOT_FOUND',
    'DEPENDENCY_UNAVAILABLE',
    'UNAUTHENTICATED',
    'FORBIDDEN',
  ],
};

export function createFreshAuthorization(call) {
  return async (claims, { trace, budget }) => {
    let user;
    try {
      user = await call(privilegesOperation, {
        path: identityPaths.authorization.replace(':id', claims.sub),
        correlationId: trace.correlationId,
        budget,
        retry: false,
      });
    } catch (error) {
      if (error instanceof HttpError && error.code === 'NOT_FOUND')
        throw new HttpError('UNAUTHENTICATED');
      throw new HttpError('DEPENDENCY_UNAVAILABLE');
    }
    return validatePrivileges(claims, user);
  };
}

export function requireResourceAccess(user, roles, ownerId = user.id) {
  if (!roles.includes(user.role)) throw new HttpError('FORBIDDEN');
  if (ownerId !== user.id) throw new HttpError('NOT_FOUND');
}
