#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/7b97187706163fd2ae1e5f057c0b49fe5114e0c5606554ff41c1e3cf9fba3c29/contract';
import startContract from '../../snapshots/7b97187706163fd2ae1e5f057c0b49fe5114e0c5606554ff41c1e3cf9fba3c29/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a6dd474b31cd34c55d808543eaa66315eab6b1a66e7e5af88b41d244a16e0113/contract';
import endContract from '../../snapshots/a6dd474b31cd34c55d808543eaa66315eab6b1a66e7e5af88b41d244a16e0113/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('codeAnalysis', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('codeAnalysisError', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('codeAnalysisStatus', 'text', {
          notNull: true,
          default: lit('NOT_STARTED'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'debug_jobs',
        constraint: 'debug_jobs_codeAnalysisStatus_check_d9ccc486',
        expression: sql`"codeAnalysisStatus" IN ('NOT_STARTED', 'QUEUED', 'IN_PROGRESS', 'COMPLETED', 'FAILED')`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
