import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { AuthenticationRefreshTokenReusedEvent } from '@nestjs/authentication';

export const REFRESH_TOKEN_REUSED_CHANNEL = 'nestjs:authentication:refresh-token-reused';

function isReuse(message: unknown): message is AuthenticationRefreshTokenReusedEvent {
  return (
    typeof message === 'object' &&
    message !== null &&
    'userId' in message &&
    typeof message.userId === 'string' &&
    'tokenFamilyId' in message &&
    typeof message.tokenFamilyId === 'string'
  );
}

@Injectable()
export class RefreshTokenReuseLogger implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('RefreshTokenReuse');

  private readonly onReuse = (message: unknown): void => {
    if (!isReuse(message)) return;
    this.logger.warn(
      `Refresh token reused, family revoked: userId=${message.userId} tokenFamilyId=${message.tokenFamilyId}`,
    );
  };

  onModuleInit(): void {
    subscribe(REFRESH_TOKEN_REUSED_CHANNEL, this.onReuse);
  }

  onModuleDestroy(): void {
    unsubscribe(REFRESH_TOKEN_REUSED_CHANNEL, this.onReuse);
  }
}
