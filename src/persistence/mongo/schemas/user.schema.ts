import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type UserDocument = HydratedDocument<UserEntity>;

export interface EncryptedKey {
  iv: string;
  authTag: string;
  ciphertext: string;
}

@Schema({
  collection: 'users',
  timestamps: false,
})
export class UserEntity {
  @Prop({ required: true, unique: true, index: true, lowercase: true })
  email!: string;

  @Prop({ required: true })
  passwordHash!: string;

  /** Keyed by provider name — see PROVIDER_NAMES in account.service.ts. */
  @Prop({ type: Object, default: {} })
  providerKeys!: Record<string, EncryptedKey>;

  /** Missing on users created before revocation existed; read as 0. */
  @Prop({ default: 0 })
  tokenVersion!: number;

  @Prop({ required: true })
  createdAt!: number;

  @Prop({ required: true })
  updatedAt!: number;
}

export const UserSchema = SchemaFactory.createForClass(UserEntity);
