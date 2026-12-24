import { Module } from '@nestjs/common';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DebugJobsWorker } from './debug-jobs.worker.js';

@Module({
  imports: [PrismaModule, CheckoutModule],
  providers: [DebugJobsWorker],
})
export class WorkerModule {}
