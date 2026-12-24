import { Module } from '@nestjs/common';
import { DockerSandboxFactory } from './docker-sandbox.js';

/** Used only by the worker process, never by HTTP request handlers. */
@Module({
  providers: [DockerSandboxFactory],
  exports: [DockerSandboxFactory],
})
export class SandboxModule {}
