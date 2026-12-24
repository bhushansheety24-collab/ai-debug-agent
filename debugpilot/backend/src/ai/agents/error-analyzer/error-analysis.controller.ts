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
  ErrorAnalysisService,
  type ErrorAnalysisResponse,
} from './error-analysis.service.js';

@Controller('debug/jobs/:id/error-analysis')
export class ErrorAnalysisController {
  constructor(private readonly errorAnalysis: ErrorAnalysisService) {}

  /** Responds before the analysis starts; poll GET for the result. */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  request(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ErrorAnalysisResponse> {
    return this.errorAnalysis.request(id);
  }

  @Get()
  find(@Param('id', ParseUUIDPipe) id: string): Promise<ErrorAnalysisResponse> {
    return this.errorAnalysis.find(id);
  }
}
