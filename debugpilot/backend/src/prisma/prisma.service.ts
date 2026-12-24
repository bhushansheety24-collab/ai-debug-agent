import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { createDatabaseClient, type DatabaseClient } from './db.js';

@Injectable()
export class PrismaService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(PrismaService.name);
  readonly db: DatabaseClient;

  constructor() {
    const url = process.env['DATABASE_URL'];
    if (!url) {
      throw new Error(
        'DATABASE_URL is not set. Copy .env.example to .env and configure it.',
      );
    }
    this.db = createDatabaseClient(url);
  }

  // The client connects lazily, so query once to fail at startup rather than
  // on the first request when the database is unreachable or not migrated.
  async onModuleInit(): Promise<void> {
    await this.db.orm.public.User.first();
    this.logger.log('Connected to PostgreSQL');
  }

  async onApplicationShutdown(): Promise<void> {
    await this.db.close();
  }
}
