import { Module } from '@nestjs/common';
import { GitHubModule } from '../github/github.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ReviewsModule } from '../reviews/reviews.module.js';
import { PullRequestsController } from './pull-requests.controller.js';
import { PullRequestsService } from './pull-requests.service.js';

/** Only for the API process: a person asks for each pull request. */
@Module({
  imports: [PrismaModule, GitHubModule, ReviewsModule],
  controllers: [PullRequestsController],
  providers: [PullRequestsService],
})
export class PullRequestsModule {}
