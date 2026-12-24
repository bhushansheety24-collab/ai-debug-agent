import { Module } from '@nestjs/common';
import { GitHubModule } from '../github/github.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RepositoriesController } from './repositories.controller.js';
import { RepositoriesService } from './repositories.service.js';

@Module({
  imports: [PrismaModule, GitHubModule],
  controllers: [RepositoriesController],
  providers: [RepositoriesService],
})
export class RepositoriesModule {}
