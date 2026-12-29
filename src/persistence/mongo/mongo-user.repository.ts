import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  UserRecord,
  UserRepository,
} from '../../auth/interfaces/user-repository.interface';
import { EncryptedKey, UserDocument, UserEntity } from './schemas/user.schema';

@Injectable()
export class MongoUserRepository implements UserRepository {
  constructor(
    @InjectModel(UserEntity.name)
    private readonly userModel: Model<UserDocument>,
  ) {}

  async create(email: string, passwordHash: string): Promise<UserRecord> {
    const now = Date.now();
    const doc = await this.userModel.create({
      email: email.toLowerCase(),
      passwordHash,
      providerKeys: {},
      createdAt: now,
      updatedAt: now,
    });
    return this.toUser(doc.toObject());
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const doc = await this.userModel
      .findOne({ email: email.toLowerCase() })
      .lean()
      .exec();
    return doc ? this.toUser(doc) : null;
  }

  async findById(userId: string): Promise<UserRecord | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    const doc = await this.userModel.findById(userId).lean().exec();
    return doc ? this.toUser(doc) : null;
  }

  async updateProviderKeys(
    userId: string,
    providerKeys: Record<string, EncryptedKey>,
  ): Promise<UserRecord | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    const doc = await this.userModel
      .findByIdAndUpdate(
        userId,
        { providerKeys, updatedAt: Date.now() },
        { new: true },
      )
      .lean()
      .exec();
    return doc ? this.toUser(doc) : null;
  }

  async bumpTokenVersion(userId: string): Promise<number | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    const doc = await this.userModel
      .findByIdAndUpdate(
        userId,
        { $inc: { tokenVersion: 1 }, $set: { updatedAt: Date.now() } },
        { new: true },
      )
      .lean()
      .exec();
    return doc ? (doc.tokenVersion ?? 0) : null;
  }

  async resetPassword(
    userId: string,
    tokenVersion: number,
    passwordHash: string,
  ): Promise<number | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    const doc = await this.userModel
      .findOneAndUpdate(
        {
          _id: userId,
          // Users created before revocation existed have no tokenVersion: 0.
          tokenVersion: tokenVersion === 0 ? { $in: [0, null] } : tokenVersion,
        },
        {
          $inc: { tokenVersion: 1 },
          $set: { passwordHash, updatedAt: Date.now() },
        },
        { new: true },
      )
      .lean()
      .exec();
    return doc ? (doc.tokenVersion ?? 0) : null;
  }

  private toUser(doc: {
    _id: Types.ObjectId;
    email: string;
    passwordHash: string;
    providerKeys: Record<string, EncryptedKey>;
    tokenVersion?: number;
    createdAt: number;
    updatedAt: number;
  }): UserRecord {
    return {
      userId: doc._id.toString(),
      email: doc.email,
      passwordHash: doc.passwordHash,
      providerKeys: doc.providerKeys ?? {},
      tokenVersion: doc.tokenVersion ?? 0,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }
}
