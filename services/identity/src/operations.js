import { randomUUID } from 'node:crypto';
import {
  ConnectionError,
  TimeoutError,
  UniqueConstraintError,
} from 'sequelize';
import { HttpError } from '@ticketera/contracts/http';
import {
  authorizationSchema,
  credentialsSchema,
  registrationSchema,
  loginSchema,
} from '@ticketera/contracts/identity';
import { comparePassword, hashPassword } from './credentials.js';

async function database(action) {
  try {
    return await action();
  } catch (error) {
    const code = error.original?.code;
    if (
      error instanceof ConnectionError ||
      error instanceof TimeoutError ||
      code?.startsWith('08') ||
      code === '57P01'
    ) {
      throw new HttpError('DEPENDENCY_UNAVAILABLE');
    }
    throw error;
  }
}

function publicPrivileges(user) {
  return authorizationSchema.parse({
    id: user.id,
    role: user.role,
    enabled: user.enabled,
    auth_version: String(user.authVersion),
  });
}

export async function createOperations(users, tokens) {
  const dummyHash = await hashPassword(randomUUID());
  return {
    async register({ email, password }) {
      const passwordHash = await hashPassword(password);
      try {
        const user = await database(() =>
          users.insert({ email, passwordHash, role: 'CLIENT' }),
        );
        return registrationSchema.parse({ id: user.id, role: user.role });
      } catch (error) {
        if (error instanceof UniqueConstraintError)
          throw new HttpError('CONFLICT');
        throw error;
      }
    },
    async login({ email, password }) {
      const user = await database(() => users.byEmail(email));
      const matches = await comparePassword(
        password,
        user?.passwordHash ?? dummyHash,
      );
      if (!user?.enabled || !matches) throw new HttpError('UNAUTHENTICATED');
      return loginSchema.parse(await tokens.issue(user));
    },
    async authenticate(token) {
      const claims = await tokens.verify(token);
      const user = await database(() => users.current(claims.sub));
      if (!user?.enabled) throw new HttpError('UNAUTHENTICATED');
      if (String(user.authVersion) !== claims.auth_version)
        throw new HttpError('AUTH_VERSION_STALE');
      return publicPrivileges(user);
    },
    async promote(id, actor, role) {
      if (id === actor.id) throw new HttpError('FORBIDDEN');
      if (role !== 'EVENT_OWNER') throw new HttpError('CONFLICT');
      const user = await database(() =>
        users.updateRole(id, (current) => {
          if (!current) throw new HttpError('NOT_FOUND');
          if (current.role === 'EVENT_OWNER') return undefined;
          if (current.role !== 'CLIENT') throw new HttpError('CONFLICT');
          return {
            role: 'EVENT_OWNER',
            authVersion: String(BigInt(current.authVersion) + 1n),
          };
        }),
      );
      return publicPrivileges(user);
    },
    async privileges(id) {
      const user = await database(() => users.current(id));
      if (!user) throw new HttpError('NOT_FOUND');
      return publicPrivileges(user);
    },
  };
}

export async function seedAdmin(users, input) {
  const { email, password } = credentialsSchema.parse(input);
  return users.seed(async (repository) => {
    const existing = await repository.byEmail(email);
    if (existing) {
      if (
        existing.role !== 'ADMIN' ||
        !existing.enabled ||
        !(await comparePassword(password, existing.passwordHash))
      ) {
        throw new Error(
          'Configuración de seed incompatible con la cuenta existente.',
        );
      }
      return { created: false };
    }
    if (await repository.initialAdmin())
      throw new Error('Ya existe una cuenta administrativa inicial.');
    await repository.insert({
      email,
      passwordHash: await hashPassword(password),
      role: 'ADMIN',
    });
    return { created: true };
  });
}
