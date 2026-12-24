import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard.js';
import type { PublicUser } from '../auth/auth.service.js';
import { CreateReviewDto } from './create-review.dto.js';
import { ReviewsService, type ReviewResponse } from './reviews.service.js';

@Controller('debug/jobs/:id/review')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  /** Everything needed to decide about the current fix. */
  @Get()
  find(@Param('id', ParseUUIDPipe) id: string): Promise<ReviewResponse> {
    return this.reviews.find(id);
  }

  /** Approves or rejects the current fix. Applies nothing. */
  @Post()
  create(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateReviewDto,
    @CurrentUser() user: PublicUser,
  ): Promise<ReviewResponse> {
    return this.reviews.create(id, dto, user);
  }
}
