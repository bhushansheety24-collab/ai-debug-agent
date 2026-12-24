#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/346ab38e9060fa7f87c2780ec8530d3abd05e3f00b123752dd921fec22575c8c/contract';
import startContract from '../../snapshots/346ab38e9060fa7f87c2780ec8530d3abd05e3f00b123752dd921fec22575c8c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/4fd942c4bd8383a7761bf97017695f12fed8a9cd528810e2d4f5472017b098f1/contract';
import endContract from '../../snapshots/4fd942c4bd8383a7761bf97017695f12fed8a9cd528810e2d4f5472017b098f1/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'fix_reviews',
        columns: [
          col('comment', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('debugJobId', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('decision', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('fixId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('testVerdict', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'fix_reviews_decision_check_4de9524a',
            sql`"decision" IN ('APPROVED', 'REJECTED')`,
          ),
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'fix_reviews',
        index: 'fix_reviews_debugJobId_idx_9c9fb1f1',
        columns: ['debugJobId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'fix_reviews',
        foreignKey: {
          name: 'fix_reviews_debugJobId_fkey',
          columns: ['debugJobId'],
          references: { schema: 'public', table: 'debug_jobs', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
