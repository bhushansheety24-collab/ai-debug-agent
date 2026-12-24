import { IsIn } from 'class-validator';
import {
  DEBUG_JOB_STATUSES,
  type DebugJobStatus,
} from '../debug-job-status.js';

export class UpdateDebugJobStatusDto {
  @IsIn(DEBUG_JOB_STATUSES)
  status: DebugJobStatus;
}
