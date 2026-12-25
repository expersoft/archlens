import { describe, expect, it } from 'vitest';
// @ts-expect-error o pacote não traz @types/node
import { readFileSync } from 'node:fs';
import { ARCHIMATE_PT, C4_PT, typeLine } from './labels';

const dir = (import.meta as unknown as { dirname: string }).dirname;
const registry = readFileSync(`${dir}/../../../../scripts/lib/registry.mjs`, 'utf8') as string;

describe('typeLine', () => {
  it('ArchiMate e C4 numa linha em pt-BR', () => {
    expect(typeLine({ typeLabel: 'Application Component', c4Label: 'Software System' })).toBe('Componente de aplicação, sistema de software no C4');
    expect(typeLine({ typeLabel: 'Business Process' })).toBe('Processo de negócio');
    expect(typeLine({ c4Label: 'Container' })).toBe('Contêiner no C4');
    expect(typeLine({})).toBe('');
  });

  it('rótulo sem tradução aparece como veio', () => {
    expect(typeLine({ typeLabel: 'Coisa Nova', c4Label: 'Outro' })).toBe('Coisa Nova, Outro no C4');
  });

  it('todo tipo ArchiMate e todo tipo C4 do registry têm rótulo em pt-BR', () => {
    const types = [...registry.matchAll(/el\('[a-z]+', '[a-z]+', '([^']+)'/g)].map((m) => m[1] as string);
    const c4Block = registry.slice(registry.indexOf('export const C4_LABELS'), registry.indexOf('};', registry.indexOf('export const C4_LABELS')));
    const c4 = [...c4Block.matchAll(/: '([^']+)'/g)].map((m) => m[1] as string);
    expect(types.length).toBeGreaterThan(50);
    expect(c4.length).toBe(6);
    expect(types.filter((t) => !ARCHIMATE_PT[t])).toEqual([]);
    expect(c4.filter((k) => !C4_PT[k])).toEqual([]);
  });
});
