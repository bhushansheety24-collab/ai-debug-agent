import { parseStackTrace } from './stack-trace.js';

const parse = (error: string) =>
  parseStackTrace(error).map(
    (f) =>
      `${f.filePath}:${f.lineNumber} ${f.functionName}${f.isThirdParty ? ' (third party)' : ''}`,
  );

describe('parseStackTrace', () => {
  it('reads JavaScript', () => {
    expect(
      parse(`TypeError: Cannot read properties of undefined (reading 'name')
    at UserService.show [as handler] (/app/src/user.ts:3:18)
    at async file:///app/src/server.js:7:19
    at new Database (C:\\app\\db.js:9:1)
    at Layer.handle (/app/node_modules/express/lib/layer.js:95:5)
    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)
    at Array.map (<anonymous>)`),
    ).toEqual([
      '/app/src/user.ts:3 UserService.show',
      '/app/src/server.js:7 null',
      'C:/app/db.js:9 Database',
      '/app/node_modules/express/lib/layer.js:95 Layer.handle (third party)',
      'node:internal/process/task_queues:95 process.processTicksAndRejections (third party)',
    ]);
  });

  it('reads Python', () => {
    expect(
      parse(`Traceback (most recent call last):
  File "/usr/lib/python3.12/runpy.py", line 88, in _run_code
    exec(code, run_globals)
  File "/srv/billing/invoice.py", line 6, in total
    average = subtotal / len(items)
ZeroDivisionError: division by zero`),
    ).toEqual([
      '/usr/lib/python3.12/runpy.py:88 _run_code (third party)',
      '/srv/billing/invoice.py:6 total',
    ]);
  });

  it('reads Java and C#', () => {
    expect(
      parse(`java.lang.NullPointerException
	at com.example.Main.run(Main.java:31)
	at org.springframework.web.Dispatcher.run(Dispatcher.java:7)
	at java.base/java.lang.Thread.run(Thread.java:840)
	at com.example.Native.call(Native Method)
   at Shop.Users.Find(Int32 id) in C:\\src\\Users.cs:line 9`),
    ).toEqual([
      'Main.java:31 com.example.Main.run',
      'Dispatcher.java:7 org.springframework.web.Dispatcher.run (third party)',
      'Thread.java:840 java.base/java.lang.Thread.run (third party)',
      'C:/src/Users.cs:9 Shop.Users.Find',
    ]);
  });

  it('reads Go and Rust, whose functions are on the line above', () => {
    expect(
      parse(`panic: runtime error: index out of range
goroutine 1 [running]:
main.(*Server).Start(0x1)
	/app/main.go:12 +0x1d
   4: shop::cart::total
             at ./src/cart.rs:40:9`),
    ).toEqual([
      '/app/main.go:12 main.(*Server).Start',
      './src/cart.rs:40 shop::cart::total',
    ]);
  });

  it('reads Ruby, PHP and compiler messages', () => {
    expect(
      parse(`app/user.rb:12:in 'User#show': undefined method
#0 /www/user.php(12): show()
PHP Fatal error: boom in /www/index.php on line 8
src/a.ts(7,3): error TS2322: nope
./cmd/main.go:5:2: undefined: foo`),
    ).toEqual([
      'app/user.rb:12 User#show',
      '/www/user.php:12 show',
      '/www/index.php:8 null',
      'src/a.ts:7 null',
      './cmd/main.go:5 null',
    ]);
  });

  it('finds no frames in plain text', () => {
    expect(
      parse('It broke at 12:30:15\nsee https://example.com:8080/a\nError: no'),
    ).toEqual([]);
  });

  it('limits the number of frames, and handles hostile text quickly', () => {
    expect(parse('at a (/b.js:1:1)\n'.repeat(500))).toHaveLength(50);
    const startedAt = Date.now();
    for (const text of ['at ', 'at a(', 'a:1', '(', '#0 a(', 'in a ', '\n ']) {
      parseStackTrace(text.repeat(20_000 / text.length));
      parseStackTrace(`${text.repeat(900 / text.length)}\n`.repeat(22));
    }
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });
});
