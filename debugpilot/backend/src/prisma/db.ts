import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './schema.d.js';
import contractJson from './schema.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);

export function createDatabaseClient(url: string) {
  return postgres({ contract, url });
}

export type DatabaseClient = ReturnType<typeof createDatabaseClient>;
