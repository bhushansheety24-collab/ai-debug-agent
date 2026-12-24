#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/346ab38e9060fa7f87c2780ec8530d3abd05e3f00b123752dd921fec22575c8c/contract';
import endContract from '../../snapshots/346ab38e9060fa7f87c2780ec8530d3abd05e3f00b123752dd921fec22575c8c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b608997649dcf64f2f53cad7d2d98dd6b6bb45d4c3c43730d9b59eb1c15e2693/contract';
import startContract from '../../snapshots/b608997649dcf64f2f53cad7d2d98dd6b6bb45d4c3c43730d9b59eb1c15e2693/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('testRun', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('testRunError', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('testRunStatus', 'text', {
          notNull: true,
          default: lit('NOT_STARTED'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'debug_jobs',
        constraint: 'debug_jobs_testRunStatus_check_9aff1faa',
        expression: sql`"testRunStatus" IN ('NOT_STARTED', 'QUEUED', 'IN_PROGRESS', 'COMPLETED', 'FAILED')`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
