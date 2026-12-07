import { emptyQuerySchema } from '@ticketera/contracts/http-contract';
import {
  authorizationSchema,
  credentialsSchema,
  identityPaths,
  identitySession,
  loginSchema,
  promotionInputSchema,
  registrationSchema,
  userParamsSchema,
} from '@ticketera/contracts/identity';

const boundaryErrors = [
  'INVALID_INPUT',
  'MALFORMED_JSON',
  'BODY_TOO_LARGE',
  'UNSUPPORTED_BODY',
  'DEPENDENCY_UNAVAILABLE',
  'RESULT_UNKNOWN',
];

export const gatewayRoutes = [
  identitySession,
  {
    name: 'identity.register',
    method: 'POST',
    path: identityPaths.register,
    status: 201,
    input: { query: emptyQuerySchema, body: credentialsSchema },
    output: registrationSchema,
    errors: [...boundaryErrors, 'CONFLICT'],
    retry: 'never',
  },
  {
    name: 'identity.login',
    method: 'POST',
    path: identityPaths.login,
    status: 200,
    input: { query: emptyQuerySchema, body: credentialsSchema },
    output: loginSchema,
    errors: [...boundaryErrors, 'UNAUTHENTICATED'],
    retry: 'never',
  },
  {
    name: 'identity.promote',
    method: 'PATCH',
    path: identityPaths.promote,
    status: 200,
    input: {
      params: userParamsSchema,
      query: emptyQuerySchema,
      body: promotionInputSchema,
    },
    output: authorizationSchema,
    protected: true,
    retry: 'never',
    errors: [
      ...boundaryErrors,
      'UNAUTHENTICATED',
      'AUTH_VERSION_STALE',
      'FORBIDDEN',
      'NOT_FOUND',
      'CONFLICT',
    ],
  },
];
