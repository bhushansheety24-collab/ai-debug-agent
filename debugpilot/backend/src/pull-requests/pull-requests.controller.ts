import {
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  PullRequestsService,
  type PullRequest,
} from './pull-requests.service.js';

@Controller('debug/jobs/:id/pull-requests')
export class PullRequestsController {
  constructor(private readonly pullRequests: PullRequestsService) {}

  @Get()
  findAll(@Param('id', ParseUUIDPipe) id: string): Promise<PullRequest[]> {
    return this.pullRequests.findAll(id);
  }

  /** Responds 201 for a new pull request, or 200 with the existing one. */
  @Post()
  async create(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PullRequest> {
    const { pullRequest, created } = await this.pullRequests.create(id);
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return pullRequest;
  }
}
