#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/a6dd474b31cd34c55d808543eaa66315eab6b1a66e7e5af88b41d244a16e0113/contract';
import startContract from '../../snapshots/a6dd474b31cd34c55d808543eaa66315eab6b1a66e7e5af88b41d244a16e0113/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f249e240b6520a0229820736950e5f064625c0a0b0987c3e1056be23307a25f9/contract';
import endContract from '../../snapshots/f249e240b6520a0229820736950e5f064625c0a0b0987c3e1056be23307a25f9/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('errorAnalysis', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('errorAnalysisError', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('errorAnalysisStatus', 'text', {
          notNull: true,
          default: lit('NOT_STARTED'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'debug_jobs',
        constraint: 'debug_jobs_errorAnalysisStatus_check_2cd5b553',
        expression: sql`"errorAnalysisStatus" IN ('NOT_STARTED', 'QUEUED', 'IN_PROGRESS', 'COMPLETED', 'FAILED')`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
