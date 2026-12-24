import { redactSecrets } from './redact-secrets.js';

describe('redactSecrets', () => {
  // Assembled here so that secret scanners do not mistake them for real ones.
  const secret = ['hunter2', 'hunter2', 'hunter2'].join('');
  it.each([
    `const password = "${secret}";`,
    `apiKey: '${secret}',`,
    `{"client_secret": "${secret}"}`,
    `private readonly token: string = \`${secret}\`;`,
    `config["db_password"] = "${secret}"`,
    `'secret' => '${secret}',`,
    `export DB_PASSWORD=${secret}`,
    `connect("postgres://admin:${secret}@db/app")`,
    `Authorization: Bearer ${secret}`,
    `x = "${'sk-or-v1-'}${secret}"`,
    `x = "${'ghp_'}${secret}"`,
    `-----BEGIN RSA PRIVATE KEY-----\n${secret}\n-----END RSA PRIVATE KEY-----`,
  ])('masks %s', (text) => {
    const redacted = redactSecrets(text);
    expect(redacted).not.toContain('hunter2');
    expect(redacted).toContain('[REDACTED]');
    expect(redacted.split('\n')).toHaveLength(text.split('\n').length);
  });

  it.each([
    'const token = getToken(user);',
    'const password = process.env.DB_PASSWORD;',
    'API_KEY=process.env.API_KEY',
    'export TOKEN=$OTHER',
    'if (!password) throw new Error("Password is missing");',
    'fetch("https://example.com:8080/a@b")',
    'const task = "sk-ip";',
  ])('leaves %s alone', (text) => {
    expect(redactSecrets(text)).toBe(text);
  });
});
