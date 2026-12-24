import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseFilters,
} from '@nestjs/common';
import { AnalyzeErrorDto } from '../dto/analyze-error.dto.js';
import type { AiAnalysis } from '../schemas/ai-analysis.schema.js';
import { AiAnalysisService } from '../services/ai-analysis.service.js';
import { AiErrorFilter } from './ai-error.filter.js';

@Controller('ai')
@UseFilters(AiErrorFilter)
export class AiController {
  constructor(private readonly analysis: AiAnalysisService) {}

  @Post('analyze')
  @HttpCode(HttpStatus.OK)
  analyze(@Body() dto: AnalyzeErrorDto): Promise<AiAnalysis> {
    return this.analysis.analyze(dto);
  }
}
