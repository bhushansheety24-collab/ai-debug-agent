import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { DebugJob, DebugJobStatus } from './debug-job-status.js';
import { DebugJobsService } from './debug-jobs.service.js';
import { CreateDebugJobDto } from './dto/create-debug-job.dto.js';
import { PaginationDto } from '../common/pagination.dto.js';
import { UpdateDebugJobStatusDto } from './dto/update-debug-job-status.dto.js';

/**
 * Leaves out the server's directory layout, and the results of the agents,
 * which have their own endpoints.
 */
function toResponse(
  job: DebugJob,
): Omit<
  DebugJob,
  | 'workspacePath'
  | 'codeAnalysis'
  | 'errorAnalysis'
  | 'rootCauseAnalysis'
  | 'fixProposal'
  | 'testRun'
> {
  const {
    workspacePath: _,
    codeAnalysis: __,
    errorAnalysis: ___,
    rootCauseAnalysis: ____,
    fixProposal: _____,
    testRun: ______,
    ...response
  } = job;
  return response;
}

@Controller('debug/jobs')
export class DebugJobsController {
  constructor(private readonly debugJobs: DebugJobsService) {}

  /** Responds 201 for a new job, or 200 with the existing unfinished one. */
  @Post()
  async create(
    @Body() dto: CreateDebugJobDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ id: string; status: DebugJobStatus }> {
    const { job, created } = await this.debugJobs.create(dto);
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return { id: job.id, status: job.status };
  }

  @Get()
  async findAll(@Query() query: PaginationDto) {
    return (await this.debugJobs.findAll(query)).map(toResponse);
  }

  @Get(':id')
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return toResponse(await this.debugJobs.findOne(id));
  }

  @Patch(':id/status')
  async updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDebugJobStatusDto,
  ) {
    return toResponse(await this.debugJobs.updateStatus(id, dto.status));
  }
}
