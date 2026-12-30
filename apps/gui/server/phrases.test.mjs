import test from 'node:test';
import assert from 'node:assert/strict';
import { allChoices, phrasesFor, PHRASES_MAX } from './plan/phrases.ts';
import { checkRelationship, ELEMENT_TYPES, RELATIONSHIP_TYPES, supportDirection } from '../../../scripts/lib/registry.ts';
import { explainEdge } from '../../../scripts/lib/explain.ts';

const end = (id, type, name = id) => ({ id, name, type });
const said = (a, b) => phrasesFor(end('a', a), end('b', b)).map(c => c.phrase);
const APP = 'application-component';

test('todo par de tipos: de uma a cinco frases, todas aceitas sem ressalva; em "Mais tipos", nada recusado', () => {
  const types = Object.keys(ELEMENT_TYPES).filter(t => t !== 'grouping');
  for (const a of types) for (const b of types) {
    const from = end('a', a), to = end('b', b), of = { a, b }, pair = `${a} → ${b}`;
    const phrases = phrasesFor(from, to), more = allChoices(from, to);
    assert.ok(phrases.length >= 1 && phrases.length <= PHRASES_MAX, pair);
    for (const c of phrases) assert.equal(checkRelationship(c.type, of[c.from], of[c.to]), null, `${pair}: ${c.phrase}`);
    const keys = phrases.map(c => JSON.stringify([c.type, c.from, c.accessType]));
    assert.equal(new Set(keys).size, keys.length, pair);
    for (const c of more) assert.equal(checkRelationship(c.type, of[c.from], of[c.to])?.level ?? 'fine', c.rare ? 'warning' : 'fine', `${pair}: ${c.type}`);
    const accepted = Object.keys(RELATIONSHIP_TYPES).flatMap(t => [[a, b, 'a'], [b, a, 'b']].filter(([x, y]) => checkRelationship(t, x, y)?.level !== 'error').flatMap(([, , f]) => Array(t === 'access' ? 3 : 1).fill(`${t}/${f}`)));
    assert.deepEqual(more.map(c => `${c.type}/${c.from}`).sort(), accepted.sort(), pair);
  }
});

test('"usa" grava quem é usado servindo quem usa, com a frase e o impacto do núcleo', () => {
  const from = end('checkout', APP, 'Checkout'), to = end('pagamentos', APP, 'Pagamentos');
  const [first] = phrasesFor(from, to);
  assert.deepEqual(first, {
    phrase: 'usa', type: 'serving', from: 'pagamentos', to: 'checkout',
    sentence: explainEdge({ from: 'pagamentos', to: 'checkout', type: 'serving' }, { checkout: from, pagamentos: to }, 'archimate').sentence,
    impact: 'Se Pagamentos falhar, há impacto em Checkout.',
  });
});

test('as frases de cada par, na ordem', () => {
  assert.deepEqual(said(APP, 'data-object'), ['lê', 'grava', 'lê e grava']);
  assert.deepEqual(phrasesFor(end('a', APP), end('b', 'data-object')).map(c => c.accessType), ['read', 'write', 'readwrite']);
  assert.deepEqual(said('data-object', APP), ['é lido por', 'é gravado por']);
  assert.deepEqual(said('data-object', 'data-object'), ['realiza', 'faz parte de', 'tem relação com']);
  assert.deepEqual(said('node', APP), ['hospeda', 'é usado por']);
  assert.deepEqual(said(APP, 'node'), ['roda em', 'usa']);
  assert.deepEqual(said(APP, 'application-function'), ['executa', 'usa', 'é usado por']);
  assert.deepEqual(said('application-function', APP), ['é executado por', 'usa', 'é usado por']);
  assert.deepEqual(said(APP, 'business-process'), ['é usado por', 'realiza', 'envia dados para']);
  assert.deepEqual(said(APP, 'goal'), ['atende a', 'influencia']);
  assert.deepEqual(said('goal', APP), ['é atendido por', 'influencia']);
  assert.deepEqual(said(APP, APP), ['usa', 'é usado por', 'envia dados para', 'dispara']);
  assert.deepEqual(said('resource', 'product'), ['tem relação com']);
  assert.ok(!said('technology-service', APP).includes('hospeda'), 'um serviço não hospeda');
});

test('o sentido de cada frase: quem apoia quem', () => {
  const holds = { usa: 'b', 'roda em': 'b', 'é atendido por': 'b', 'é executado por': 'b', lê: 'b', 'é usado por': 'a', hospeda: 'a', executa: 'a', 'atende a': 'a', 'é lido por': 'a' };
  const found = new Set();
  for (const [a, b] of [[APP, APP], [APP, 'node'], ['node', APP], [APP, 'application-function'], ['application-function', APP], [APP, 'goal'], ['goal', APP], [APP, 'data-object'], ['data-object', APP]]) {
    for (const c of phrasesFor(end('a', a), end('b', b))) if (holds[c.phrase]) { assert.equal(supportDirection(c)[0], holds[c.phrase], c.phrase); found.add(c.phrase); }
  }
  assert.deepEqual([...found].sort(), Object.keys(holds).sort());
});
