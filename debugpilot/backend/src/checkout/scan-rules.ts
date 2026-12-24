export const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
]);

/** Files that may hold secrets. They are never opened, nor listed. */
const SENSITIVE_FILES = [
  /^\.env(\..+)?$/i,
  /\.env$/i,
  /\.(pem|key|p12|pfx|jks|keystore|kdbx|tfvars|tfstate)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,
  /^\.(npmrc|pypirc|netrc|pgpass|htpasswd|git-credentials|yarnrc\.yml)$/i,
  /^(credentials|secrets?)(\.(json|ya?ml|toml|ini|txt))?$/i,
  /^service[-_]?account.*\.json$/i,
];
const ENV_TEMPLATE = /^\.env\.(example|sample|template|dist)$/i;

export function isSensitiveFile(name: string): boolean {
  return (
    !ENV_TEMPLATE.test(name) &&
    SENSITIVE_FILES.some((pattern) => pattern.test(name))
  );
}

export const LANGUAGES: Record<string, string> = {
  '.c': 'C',
  '.h': 'C',
  '.cc': 'C++',
  '.cpp': 'C++',
  '.hpp': 'C++',
  '.cs': 'C#',
  '.dart': 'Dart',
  '.ex': 'Elixir',
  '.exs': 'Elixir',
  '.go': 'Go',
  '.java': 'Java',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.kt': 'Kotlin',
  '.kts': 'Kotlin',
  '.php': 'PHP',
  '.py': 'Python',
  '.rb': 'Ruby',
  '.rs': 'Rust',
  '.scala': 'Scala',
  '.sh': 'Shell',
  '.sql': 'SQL',
  '.svelte': 'Svelte',
  '.swift': 'Swift',
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.vue': 'Vue',
};

export const SOURCE_DIRECTORIES = new Set(['src', 'lib', 'app', 'source']);
export const TEST_DIRECTORIES = new Set([
  'test',
  'tests',
  '__tests__',
  'spec',
  'specs',
  'e2e',
]);

type Ecosystem =
  | 'dart'
  | 'elixir'
  | 'go'
  | 'java'
  | 'dotnet'
  | 'javascript'
  | 'php'
  | 'python'
  | 'ruby'
  | 'rust';

/** Files that declare dependencies. These are the only files that are read. */
export const MANIFESTS: { pattern: RegExp; ecosystem: Ecosystem }[] = [
  { pattern: /^package\.json$/, ecosystem: 'javascript' },
  { pattern: /^requirements[\w.-]*\.txt$/, ecosystem: 'python' },
  {
    pattern: /^(pyproject\.toml|setup\.(py|cfg)|Pipfile)$/,
    ecosystem: 'python',
  },
  { pattern: /^(Gemfile|.+\.gemspec)$/, ecosystem: 'ruby' },
  { pattern: /^composer\.json$/, ecosystem: 'php' },
  { pattern: /^go\.mod$/, ecosystem: 'go' },
  { pattern: /^Cargo\.toml$/, ecosystem: 'rust' },
  { pattern: /^(pom\.xml|build\.gradle(\.kts)?)$/, ecosystem: 'java' },
  { pattern: /^.+\.csproj$/, ecosystem: 'dotnet' },
  { pattern: /^mix\.exs$/, ecosystem: 'elixir' },
  { pattern: /^pubspec\.yaml$/, ecosystem: 'dart' },
];

/** Dependency name to framework name, per ecosystem. */
export const FRAMEWORKS: Partial<Record<Ecosystem, Record<string, string>>> = {
  javascript: {
    '@angular/core': 'Angular',
    '@nestjs/core': 'NestJS',
    '@remix-run/react': 'Remix',
    '@sveltejs/kit': 'SvelteKit',
    astro: 'Astro',
    electron: 'Electron',
    express: 'Express',
    fastify: 'Fastify',
    jest: 'Jest',
    koa: 'Koa',
    next: 'Next.js',
    nuxt: 'Nuxt',
    '@playwright/test': 'Playwright',
    react: 'React',
    'react-native': 'React Native',
    svelte: 'Svelte',
    tailwindcss: 'Tailwind CSS',
    vite: 'Vite',
    vitest: 'Vitest',
    vue: 'Vue',
  },
  python: {
    django: 'Django',
    fastapi: 'FastAPI',
    flask: 'Flask',
    pytest: 'pytest',
    streamlit: 'Streamlit',
  },
  ruby: { rails: 'Ruby on Rails', rspec: 'RSpec', sinatra: 'Sinatra' },
  php: {
    'laravel/framework': 'Laravel',
    'symfony/framework-bundle': 'Symfony',
  },
  go: {
    'github.com/gin-gonic/gin': 'Gin',
    'github.com/labstack/echo': 'Echo',
    'github.com/gofiber/fiber': 'Fiber',
  },
  rust: { 'actix-web': 'Actix Web', axum: 'Axum', rocket: 'Rocket' },
  java: { 'org.springframework.boot': 'Spring Boot', 'io.quarkus': 'Quarkus' },
  dotnet: { 'Microsoft.NET.Sdk.Web': 'ASP.NET Core' },
  elixir: { ':phoenix': 'Phoenix' },
  dart: { flutter: 'Flutter' },
};

export const PACKAGE_MANAGERS: [RegExp, string][] = [
  [/^(package-lock\.json|npm-shrinkwrap\.json)$/, 'npm'],
  [/^yarn\.lock$/, 'Yarn'],
  [/^pnpm-lock\.yaml$/, 'pnpm'],
  [/^bun\.lockb?$/, 'Bun'],
  [/^requirements[\w.-]*\.txt$/, 'pip'],
  [/^poetry\.lock$/, 'Poetry'],
  [/^uv\.lock$/, 'uv'],
  [/^Pipfile(\.lock)?$/, 'Pipenv'],
  [/^Gemfile(\.lock)?$/, 'Bundler'],
  [/^composer\.(json|lock)$/, 'Composer'],
  [/^go\.mod$/, 'Go modules'],
  [/^Cargo\.(toml|lock)$/, 'Cargo'],
  [/^pom\.xml$/, 'Maven'],
  [/^build\.gradle(\.kts)?$/, 'Gradle'],
  [/^.+\.csproj$/, 'NuGet'],
  [/^mix\.exs$/, 'Mix'],
  [/^pubspec\.yaml$/, 'pub'],
];

export const CONFIG_FILES = [
  /^[jt]sconfig[\w.-]*\.json$/,
  /^[\w-]+\.config(\.[\w-]+)*\.([cm]?[jt]s|json)$/,
  /^\.(eslintrc|prettierrc|babelrc|oxlintrc|stylelintrc)(\.\w+)?$/,
  /^\.(editorconfig|nvmrc|node-version|python-version|ruby-version|tool-versions)$/,
  ENV_TEMPLATE,
  /^(Dockerfile(\..+)?|(docker-)?compose[\w.-]*\.ya?ml)$/,
  /^(Makefile|CMakeLists\.txt|Procfile|tox\.ini|pytest\.ini|phpunit\.xml(\.dist)?)$/,
  /^(nest-cli|angular|turbo|nx|lerna|vercel)\.json$/,
  /^(pnpm-workspace|\.gitlab-ci|netlify)\.(ya?ml|toml)$/,
  /^schema\.prisma$/,
];
