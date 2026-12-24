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
import { ListDebugJobsDto } from './dto/list-debug-jobs.dto.js';
import { UpdateDebugJobStatusDto } from './dto/update-debug-job-status.dto.js';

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
  findAll(@Query() query: ListDebugJobsDto): Promise<DebugJob[]> {
    return this.debugJobs.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<DebugJob> {
    return this.debugJobs.findOne(id);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDebugJobStatusDto,
  ): Promise<DebugJob> {
    return this.debugJobs.updateStatus(id, dto.status);
  }
}
