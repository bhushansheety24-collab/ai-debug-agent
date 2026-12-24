#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/49a2f00321cf28e92d466ce24c99fd43cccc93169e81dad282ddde8a12606d09/contract';
import startContract from '../../snapshots/49a2f00321cf28e92d466ce24c99fd43cccc93169e81dad282ddde8a12606d09/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/7b97187706163fd2ae1e5f057c0b49fe5114e0c5606554ff41c1e3cf9fba3c29/contract';
import endContract from '../../snapshots/7b97187706163fd2ae1e5f057c0b49fe5114e0c5606554ff41c1e3cf9fba3c29/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('checkedOutSha', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('checkoutError', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('checkoutStatus', 'text', {
          notNull: true,
          default: lit('NOT_STARTED'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('repositoryScan', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('workspaceFileCount', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('workspacePath', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('workspaceSizeBytes', 'int8', { codecRef: { codecId: 'pg/int8number@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'repositories',
        column: col('defaultBranch', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'repositories',
        column: col('githubId', 'int8', { codecRef: { codecId: 'pg/int8number@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'repositories',
        column: col('owner', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'repositories',
        column: col('visibility', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.dropNotNull({ schema: 'public', table: 'repositories', column: 'userId' }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'debug_jobs',
        constraint: 'debug_jobs_checkoutStatus_check_a9377d89',
        expression: sql`"checkoutStatus" IN ('NOT_STARTED', 'IN_PROGRESS', 'CHECKED_OUT', 'FAILED')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'repositories',
        constraint: 'repositories_visibility_check_3f183dd8',
        expression: sql`"visibility" IN ('PUBLIC', 'PRIVATE', 'INTERNAL')`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'repositories',
        constraint: 'repositories_githubId_key',
        columns: ['githubId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
