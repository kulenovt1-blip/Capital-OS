/**
 * Политика безопасности страницы (находка 6 аудита 11).
 * Главное, что проверяется: единственный встроенный скрипт разрешён по хешу, и хеш совпадает с его текстом.
 * Иначе тема перестанет применяться до отрисовки (D76) молча — браузер просто не выполнит скрипт.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';

describe('CSP', () => {
  it('политика на странице есть и запрещает всё, что не разрешено явно', () => {
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("connect-src 'self'");
  });
  it("скрипты — только свои: без 'unsafe-inline' и без внешних адресов", () => {
    const scriptSrc = csp.split(';').map((x) => x.trim()).find((x) => x.startsWith('script-src'))!;
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toMatch(/https?:/);
  });
  it('хеш встроенного скрипта совпадает с его текстом', () => {
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(inline.length, 'встроенных скриптов должно быть не больше одного').toBeLessThanOrEqual(1);
    for (const code of inline) {
      const hash = `sha256-${createHash('sha256').update(code, 'utf8').digest('base64')}`;
      expect(csp, 'хеш встроенного скрипта не в CSP — браузер его не выполнит').toContain(hash);
    }
  });
  it('внешних адресов в политике нет: приложение ничего никуда не отправляет', () => {
    expect(csp).not.toMatch(/https?:\/\//);
  });
});
