import { Inject, Injectable } from '@nestjs/common';
import {
  USER_REPOSITORY,
} from '../auth/interfaces/user-repository.interface';
import type { UserRepository } from '../auth/interfaces/user-repository.interface';
import type { EncryptedKey } from '../persistence/mongo/schemas/user.schema';
import { KeyEncryptionService } from '../auth/crypto/key-encryption.service';
import { UpdateKeysDto } from './dto/account.dto';

export const PROVIDER_NAMES = [
  'openai',
  'claude',
  'elevenlabs',
  'cartesia',
  'deepgram',
  'pyai',
  'rumik',
  'openrouter',
  'groq',
  'sarvam',
] as const;

@Injectable()
export class AccountService {
  constructor(
    @Inject(USER_REPOSITORY) private readonly userRepository: UserRepository,
    private readonly keyEncryption: KeyEncryptionService,
  ) {}

  async getMaskedKeys(
    userId: string,
  ): Promise<Record<string, { configured: boolean; last4?: string }>> {
    const user = await this.userRepository.findById(userId);
    const providerKeys = user?.providerKeys ?? {};

    const result: Record<string, { configured: boolean; last4?: string }> = {};
    for (const provider of PROVIDER_NAMES) {
      const enc = providerKeys[provider];
      if (!enc) {
        result[provider] = { configured: false };
        continue;
      }
      const plaintext = this.keyEncryption.decrypt(enc);
      result[provider] = { configured: true, last4: plaintext.slice(-4) };
    }
    return result;
  }

  async updateKeys(userId: string, dto: UpdateKeysDto): Promise<void> {
    const user = await this.userRepository.findById(userId);
    const providerKeys: Record<string, EncryptedKey> = {
      ...(user?.providerKeys ?? {}),
    };

    for (const provider of PROVIDER_NAMES) {
      const value = dto[provider];
      if (value === undefined) continue;
      if (value === null) {
        delete providerKeys[provider];
        continue;
      }
      if (value.trim() === '') continue;
      providerKeys[provider] = this.keyEncryption.encrypt(value);
    }

    await this.userRepository.updateProviderKeys(userId, providerKeys);
  }

  async getDecryptedKeys(userId: string): Promise<Record<string, string>> {
    const user = await this.userRepository.findById(userId);
    const providerKeys = user?.providerKeys ?? {};

    const result: Record<string, string> = {};
    for (const [provider, enc] of Object.entries(providerKeys)) {
      result[provider] = this.keyEncryption.decrypt(enc);
    }
    return result;
  }
}
