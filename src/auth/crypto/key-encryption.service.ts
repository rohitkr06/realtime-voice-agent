import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { EncryptedKey } from '../../persistence/mongo/schemas/user.schema';

const ALGORITHM = 'aes-256-gcm';

@Injectable()
export class KeyEncryptionService implements OnModuleInit {
  private key!: Buffer;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit(): void {
    const raw = this.configService.get<string>('encryption.key') ?? '';
    const key = Buffer.from(raw, raw.length === 64 ? 'hex' : 'base64');
    if (key.length !== 32) {
      throw new Error(
        'ENCRYPTION_KEY must decode to exactly 32 bytes (64 hex chars or a base64-encoded 32-byte value)',
      );
    }
    this.key = key;
  }

  encrypt(plaintext: string): EncryptedKey {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    return {
      iv: iv.toString('base64'),
      authTag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
  }

  decrypt(enc: EncryptedKey): string {
    const decipher = createDecipheriv(
      ALGORITHM,
      this.key,
      Buffer.from(enc.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(enc.authTag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(enc.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return plaintext.toString('utf8');
  }
}
