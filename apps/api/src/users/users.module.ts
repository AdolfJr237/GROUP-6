import { Module } from '@nestjs/common';
import { UserAccessController } from './user-access.controller.js';
import { UserAccessService } from './user-access.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  controllers: [UsersController, UserAccessController],
  providers: [UsersService, UserAccessService],
})
export class UsersModule {}
