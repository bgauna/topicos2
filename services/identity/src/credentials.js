import bcrypt from 'bcrypt';
import { passwordSchema } from '@ticketera/contracts/identity';

export function hashPassword(password) {
  return bcrypt.hash(passwordSchema.parse(password), 12);
}

export function comparePassword(password, hash) {
  return bcrypt.compare(passwordSchema.parse(password), hash);
}
