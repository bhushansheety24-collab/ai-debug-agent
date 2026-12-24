import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/auth.guard.js';

export interface HealthResponse {
  status: 'ok';
  service: string;
}

@Public()
@Controller('health')
export class HealthController {
  @Get()
  getHealth(): HealthResponse {
    return { status: 'ok', service: 'DebugPilot API' };
  }
}
