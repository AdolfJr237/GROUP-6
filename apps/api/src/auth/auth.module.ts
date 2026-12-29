import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { minutes, ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth.controller.js';
import { authenticationOptions } from './auth.options.js';
import { AuthService } from './auth.service.js';
import { DrizzleRefreshTokenStore } from './drizzle-refresh-token.store.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { RefreshCookie } from './refresh-cookie.js';
import { RefreshTokenReuseLogger } from './refresh-token-reuse.logger.js';

@Module({
  imports: [
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: authenticationOptions,
    }),
    ThrottlerModule.forRoot([{ ttl: minutes(1), limit: 5 }]),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtAuth,
    DrizzleRefreshTokenStore,
    RefreshCookie,
    RefreshTokenReuseLogger,
  ],
})
export class AuthModule {}
