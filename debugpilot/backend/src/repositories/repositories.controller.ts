import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { PaginationDto } from '../common/pagination.dto.js';
import { CreateRepositoryDto } from './dto/create-repository.dto.js';
import {
  RepositoriesService,
  type Repository,
} from './repositories.service.js';

@Controller('repositories')
export class RepositoriesController {
  constructor(private readonly repositories: RepositoriesService) {}

  /** Responds 201 when newly registered, or 200 when it already was. */
  @Post()
  async create(
    @Body() dto: CreateRepositoryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Repository> {
    const { repository, created } = await this.repositories.create(
      dto.repositoryUrl,
    );
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return repository;
  }

  @Get()
  findAll(@Query() query: PaginationDto): Promise<Repository[]> {
    return this.repositories.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<Repository> {
    return this.repositories.findOne(id);
  }

  @Get(':id/latest-commit')
  latestCommit(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ branch: string; sha: string }> {
    return this.repositories.latestCommit(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.repositories.remove(id);
  }
}
