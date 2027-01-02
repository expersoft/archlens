import { describe, expect, it } from 'vitest';
import { clock, lostApply, lostText, lostWrite } from './lost';

const at = (day: number) => { const d = new Date(); d.setDate(d.getDate() + day); d.setHours(14, 32, 5); return d; };
const two = (n: number) => String(n).padStart(2, '0');

describe('a hora da queda', () => {
  it('só a hora, se foi hoje; com o dia, se não', () => {
    expect(clock(at(0).toISOString())).toBe('14:32');
    const d = at(-1);
    expect(clock(d.toISOString())).toBe(`${two(d.getDate())}/${two(d.getMonth() + 1)} 14:32`);
  });
  it('os textos', () => {
    const since = at(0).toISOString();
    expect(lostText(since, false)).toBe('Sem contato com a base desde 14:32. Você vê a última leitura; aplicar volta quando o contato voltar.');
    expect(lostText(since, true)).toBe('Sem contato com a base desde 14:32. Você vê a última leitura; aplicar volta quando o contato voltar. Seu rascunho está guardado.');
    expect(lostText(since, true, false)).toBe('Sem contato com a base desde 14:32. O que está na tela é de antes disso; o resto volta quando o contato voltar. Seu rascunho está guardado.');
    expect(lostWrite(since, true)).toBe('Sem contato com a base desde 14:32; nada foi gravado. Seu rascunho está guardado.');
    expect(lostApply(since)).toBe('Sem contato com a base desde 14:32; aplicar volta quando o contato voltar');
  });
});
