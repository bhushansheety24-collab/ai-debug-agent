import { findDefinitions, findImports, resolveImport } from './source-code.js';

it('finds functions, methods and types in several languages', () => {
  const code = [
    'export default async function load(id) {',
    'export const save = async (user) => {',
    'export class UserService extends Base {',
    '  private async findOne(id: string): Promise<User> {',
    '    if (id) {',
    '    return call(id);',
    'def parse_row(row):',
    'func (s *Server) Start(port int) error {',
    '    public static String join(List<String> parts) {',
    'pub fn run() {',
    'const count = 3;',
  ];
  expect(findDefinitions(code).map((d) => `${d.name}:${d.line}`)).toEqual([
    'load:1',
    'save:2',
    'UserService:3',
    'findOne:4',
    'parse_row:7',
    'Start:8',
    'join:9',
    'run:10',
  ]);
});

it('finds imports in several languages', () => {
  const code = `
import { a } from './a.js';
import './side-effect';
const b = require("../b");
from .models import User
import app.services.mail
import com.example.Order;
use App\\Models\\Post;
#include "util/list.h"
require_relative 'helper'`;
  expect(findImports(code).sort()).toEqual(
    [
      './a.js',
      './side-effect',
      '../b',
      '.models',
      'app.services.mail',
      'com.example.Order',
      'App\\Models\\Post',
      'util/list.h',
      'helper',
    ].sort(),
  );
});

it.each([
  ['src/app.ts', './user.js', 'src/user.ts'],
  ['src/app.ts', './routes', 'src/routes/index.ts'],
  ['src/a/b.ts', '../user', 'src/user.ts'],
  ['src/app.ts', '@/routes', 'src/routes/index.ts'],
  ['src/app.ts', '@/lib/db', 'src/lib/db.ts'],
  ['pkg/views.py', '.models', 'pkg/models.py'],
  ['pkg/sub/views.py', '..models', 'pkg/models.py'],
  ['main.py', 'pkg.models', 'pkg/models.py'],
  ['x/Main.java', 'com.example.Order', 'x/com/example/Order.java'],
  ['src/app.ts', '../../../etc/passwd', null],
  ['src/app.ts', 'react', null],
] as const)(
  'resolves an import in %s of %s',
  (importer, specifier, expected) => {
    const paths = new Set([
      'src/user.ts',
      'src/routes/index.ts',
      'src/lib/db.ts',
      'pkg/models.py',
      'x/com/example/Order.java',
    ]);
    expect(resolveImport(importer, specifier, paths)).toEqual(
      expected ? [expected] : [],
    );
  },
);
