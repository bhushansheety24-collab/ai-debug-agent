import { vi, type Mock } from 'vitest';

type FakeModel = Record<
  | 'where'
  | 'orderBy'
  | 'select'
  | 'first'
  | 'all'
  | 'create'
  | 'updateFirst'
  | 'deleteAll',
  Mock
>;

/**
 * Stand-in for a Prisma model: query-building methods chain, and each method
 * that would run SQL is a mock for the test to configure.
 */
export function fakeModel(): FakeModel {
  const model: FakeModel = {
    where: vi.fn(() => model),
    orderBy: vi.fn(() => model),
    select: vi.fn(() => model),
    first: vi.fn(),
    all: vi.fn(),
    create: vi.fn(),
    updateFirst: vi.fn(),
    deleteAll: vi.fn(),
  };
  return model;
}
