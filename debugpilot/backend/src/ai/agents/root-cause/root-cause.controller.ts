import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  RootCauseService,
  type RootCauseResponse,
} from './root-cause.service.js';

@Controller('debug/jobs/:id/root-cause-analysis')
export class RootCauseController {
  constructor(private readonly rootCause: RootCauseService) {}

  /** Responds before the analysis starts; poll GET for the result. */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  request(@Param('id', ParseUUIDPipe) id: string): Promise<RootCauseResponse> {
    return this.rootCause.request(id);
  }

  @Get()
  find(@Param('id', ParseUUIDPipe) id: string): Promise<RootCauseResponse> {
    return this.rootCause.find(id);
  }
}
