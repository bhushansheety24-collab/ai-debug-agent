#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/36e448b6257b116978200b4686cf101ea2142cb2bc02216f16907d03b5a4a58a/contract';
import startContract from '../../snapshots/36e448b6257b116978200b4686cf101ea2142cb2bc02216f16907d03b5a4a58a/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/49a2f00321cf28e92d466ce24c99fd43cccc93169e81dad282ddde8a12606d09/contract';
import endContract from '../../snapshots/49a2f00321cf28e92d466ce24c99fd43cccc93169e81dad282ddde8a12606d09/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'debug_jobs',
        constraint: 'debug_jobs_status_check_e31902a8',
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('commitSha', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.replaceStoredValue({
        schema: 'public',
        table: 'debug_jobs',
        column: 'status',
        from: 'RUNNING',
        to: 'ANALYZING',
        codecRef: { codecId: 'pg/text@1' },
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'debug_jobs',
        constraint: 'debug_jobs_status_check_e662dfe9',
        expression: sql`"status" IN ('PENDING', 'QUEUED', 'ANALYZING', 'FIXING', 'TESTING', 'VERIFYING', 'AWAITING_APPROVAL', 'APPROVED', 'REJECTED', 'APPLYING', 'PR_CREATED', 'FAILED', 'CANCELLED', 'COMPLETED')`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'debug_jobs',
        index: 'debug_jobs_unfinished_key_11168ad8',
        expression: sql`"repositoryId", "commitSha", md5("errorMessage")`,
        extras: {
          where: sql`status NOT IN ('COMPLETED', 'FAILED', 'CANCELLED', 'REJECTED', 'PR_CREATED')`,
          unique: true,
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
