import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { UserEntity, UserSchema } from '../persistence/mongo/schemas/user.schema';
import { USER_REPOSITORY } from './interfaces/user-repository.interface';
import { MongoUserRepository } from '../persistence/mongo/mongo-user.repository';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { KeyEncryptionService } from './crypto/key-encryption.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: UserEntity.name, schema: UserSchema }]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>('auth.jwtSecret');
        if (!secret) {
          throw new Error('JWT_SECRET must be set when PERSISTENCE_PROVIDER=mongodb');
        }
        return { secret, signOptions: { expiresIn: '30d' } };
      },
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    KeyEncryptionService,
    { provide: USER_REPOSITORY, useClass: MongoUserRepository },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
  exports: [JwtModule, KeyEncryptionService, USER_REPOSITORY],
})
export class AuthModule {}
