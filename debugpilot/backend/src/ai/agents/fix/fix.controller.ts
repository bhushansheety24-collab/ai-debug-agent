import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { FixService, type FixResponse } from './fix.service.js';

@Controller('debug/jobs/:id/fix-proposal')
export class FixController {
  constructor(private readonly fixes: FixService) {}

  /** Responds before the agent starts; poll GET for the result. */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  request(@Param('id', ParseUUIDPipe) id: string): Promise<FixResponse> {
    return this.fixes.request(id);
  }

  @Get()
  find(@Param('id', ParseUUIDPipe) id: string): Promise<FixResponse> {
    return this.fixes.find(id);
  }
}
