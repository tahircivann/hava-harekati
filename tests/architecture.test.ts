import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const importsIn = (directory: string): { file: string; from: string }[] =>
  readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) =>
      [...readFileSync(join(directory, file), 'utf8').matchAll(/from '([^']+)'/g)].map((match) => ({
        file: join(directory, file),
        from: match[1]!,
      })),
    );

describe('dependency rule', () => {
  it('keeps the domain free of libraries and outer layers', () => {
    const violations = importsIn('src/domain').filter(
      ({ from }) => !from.startsWith('.') || /(application|infrastructure|presentation)\//.test(from),
    );
    expect(violations).toEqual([]);
  });

  it('keeps the application layer free of libraries, adapters and UI', () => {
    const violations = importsIn('src/application').filter(
      ({ from }) => !from.startsWith('.') || /(infrastructure|presentation)\//.test(from),
    );
    expect(violations).toEqual([]);
  });

  it('keeps the presentation layer free of adapters', () => {
    const violations = importsIn('src/presentation').filter(({ from }) => from.includes('infrastructure/'));
    expect(violations).toEqual([]);
  });
});
