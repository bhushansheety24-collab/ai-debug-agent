#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/78fb73eb373bc24465300e47a43d4422470a4f5199e684452ed50bd9fdb862e0/contract';
import endContract from '../../snapshots/78fb73eb373bc24465300e47a43d4422470a4f5199e684452ed50bd9fdb862e0/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f249e240b6520a0229820736950e5f064625c0a0b0987c3e1056be23307a25f9/contract';
import startContract from '../../snapshots/f249e240b6520a0229820736950e5f064625c0a0b0987c3e1056be23307a25f9/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('rootCauseAnalysis', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('rootCauseAnalysisError', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('rootCauseAnalysisStatus', 'text', {
          notNull: true,
          default: lit('NOT_STARTED'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'debug_jobs',
        constraint: 'debug_jobs_rootCauseAnalysisStatus_check_0ec0b54b',
        expression: sql`"rootCauseAnalysisStatus" IN ('NOT_STARTED', 'QUEUED', 'IN_PROGRESS', 'COMPLETED', 'FAILED')`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
