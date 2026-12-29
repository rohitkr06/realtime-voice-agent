import { EncryptedKey } from '../../persistence/mongo/schemas/user.schema';

export const USER_REPOSITORY = 'USER_REPOSITORY';

export interface UserRecord {
  userId: string;
  email: string;
  passwordHash: string;
  providerKeys: Record<string, EncryptedKey>;
  /** Stamped into every JWT as `tv`; bumping it revokes all issued tokens. */
  tokenVersion: number;
  createdAt: number;
  updatedAt: number;
}

export interface UserRepository {
  create(email: string, passwordHash: string): Promise<UserRecord>;
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(userId: string): Promise<UserRecord | null>;
  updateProviderKeys(
    userId: string,
    providerKeys: Record<string, EncryptedKey>,
  ): Promise<UserRecord | null>;
  /** Increments tokenVersion; returns the new value, or null for no such user. */
  bumpTokenVersion(userId: string): Promise<number | null>;
  /**
   * Sets the password and increments tokenVersion, only if it still equals
   * `tokenVersion`. Returns the new version, or null if it had moved on.
   */
  resetPassword(
    userId: string,
    tokenVersion: number,
    passwordHash: string,
  ): Promise<number | null>;
}
