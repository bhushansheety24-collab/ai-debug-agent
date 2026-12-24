#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/78fb73eb373bc24465300e47a43d4422470a4f5199e684452ed50bd9fdb862e0/contract';
import startContract from '../../snapshots/78fb73eb373bc24465300e47a43d4422470a4f5199e684452ed50bd9fdb862e0/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/b608997649dcf64f2f53cad7d2d98dd6b6bb45d4c3c43730d9b59eb1c15e2693/contract';
import endContract from '../../snapshots/b608997649dcf64f2f53cad7d2d98dd6b6bb45d4c3c43730d9b59eb1c15e2693/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('fixProposal', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('fixProposalError', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'debug_jobs',
        column: col('fixProposalStatus', 'text', {
          notNull: true,
          default: lit('NOT_STARTED'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'debug_jobs',
        constraint: 'debug_jobs_fixProposalStatus_check_f146c683',
        expression: sql`"fixProposalStatus" IN ('NOT_STARTED', 'QUEUED', 'IN_PROGRESS', 'COMPLETED', 'FAILED')`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
