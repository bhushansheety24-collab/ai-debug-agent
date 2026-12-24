import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import type { AnalysisKind } from '../ai/agents/shared/analysis-store.js';
import { PipelineService } from './pipeline.service.js';

@Controller('debug/jobs/:id/run')
export class PipelineController {
  constructor(private readonly pipeline: PipelineService) {}

  /** Responds before the steps run. The job shows the status of each. */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  run(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ started: AnalysisKind[] }> {
    return this.pipeline.run(id);
  }
}
