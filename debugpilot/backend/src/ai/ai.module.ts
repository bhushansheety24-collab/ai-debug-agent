import { Module } from '@nestjs/common';
import { AiController } from './controllers/ai.controller.js';
import { AiAnalysisService } from './services/ai-analysis.service.js';
import { OpenRouterService } from './services/openrouter.service.js';

@Module({
  controllers: [AiController],
  providers: [AiAnalysisService, OpenRouterService],
  exports: [OpenRouterService],
})
export class AiModule {}
