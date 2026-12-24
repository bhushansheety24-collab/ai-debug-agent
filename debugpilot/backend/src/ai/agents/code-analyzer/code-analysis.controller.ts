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
  CodeAnalysisService,
  type CodeAnalysisResponse,
} from './code-analysis.service.js';

@Controller('debug/jobs/:id/code-analysis')
export class CodeAnalysisController {
  constructor(private readonly codeAnalysis: CodeAnalysisService) {}

  /** Responds before the analysis starts; poll GET for the result. */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  request(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CodeAnalysisResponse> {
    return this.codeAnalysis.request(id);
  }

  @Get()
  find(@Param('id', ParseUUIDPipe) id: string): Promise<CodeAnalysisResponse> {
    return this.codeAnalysis.find(id);
  }
}
