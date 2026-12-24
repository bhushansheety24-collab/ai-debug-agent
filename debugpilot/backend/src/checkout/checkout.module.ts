import { Module } from '@nestjs/common';
import { GitHubModule } from '../github/github.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { GitService } from './git.service.js';
import { RepositoryCheckoutService } from './repository-checkout.service.js';
import { RepositoryScanner } from './repository-scanner.js';
import { WorkspaceManager } from './workspace.manager.js';

/** Used only by the worker process, never by HTTP request handlers. */
@Module({
  imports: [PrismaModule, GitHubModule],
  providers: [
    RepositoryCheckoutService,
    GitService,
    WorkspaceManager,
    RepositoryScanner,
  ],
  exports: [RepositoryCheckoutService, WorkspaceManager],
})
export class CheckoutModule {}
