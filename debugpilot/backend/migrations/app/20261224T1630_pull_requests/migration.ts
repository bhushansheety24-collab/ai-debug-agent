#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1b7b14d49cc16c02ce8b62ec5e4e7dceacfe3cd60a2bdff94d5140818438a12d/contract';
import endContract from '../../snapshots/1b7b14d49cc16c02ce8b62ec5e4e7dceacfe3cd60a2bdff94d5140818438a12d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/4fd942c4bd8383a7761bf97017695f12fed8a9cd528810e2d4f5472017b098f1/contract';
import startContract from '../../snapshots/4fd942c4bd8383a7761bf97017695f12fed8a9cd528810e2d4f5472017b098f1/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'pull_requests',
        columns: [
          col('branch', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('debugJobId', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('fixId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('number', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('url', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'pull_requests',
        constraint: 'pull_requests_debugJobId_fixId_key',
        columns: ['debugJobId', 'fixId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'pull_requests',
        index: 'pull_requests_debugJobId_idx_9c9fb1f1',
        columns: ['debugJobId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'pull_requests',
        foreignKey: {
          name: 'pull_requests_debugJobId_fkey',
          columns: ['debugJobId'],
          references: { schema: 'public', table: 'debug_jobs', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
