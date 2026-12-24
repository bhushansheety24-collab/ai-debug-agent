import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { TestRunService, type TestRunResponse } from './test-run.service.js';

@Controller('debug/jobs/:id/test-run')
export class TestRunController {
  constructor(private readonly testRuns: TestRunService) {}

  /** Responds before the tests start; poll GET for the result. */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  request(@Param('id', ParseUUIDPipe) id: string): Promise<TestRunResponse> {
    return this.testRuns.request(id);
  }

  @Get()
  find(@Param('id', ParseUUIDPipe) id: string): Promise<TestRunResponse> {
    return this.testRuns.find(id);
  }
}
