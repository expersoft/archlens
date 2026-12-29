// Whether the planning agent, which also answers questions, may take the place of the query agent: the rule of the
// single-screen spec, over the rows of the same questions asked to both.

const DROP = 1.5;
const by = rows => {
  const out = new Map();
  for (const r of rows) out.set(r.id, [...(out.get(r.id) ?? []), r.ok]);
  return out;
};
const right = rows => rows.filter(r => r.ok).length;
const median = values => {
  const v = values.filter(x => x > 0).sort((a, b) => a - b);
  return v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2 : null;
};
const times = n => n.toFixed(2).replace('.', ',');

/**
 * @param {object[]} askRows rows of the query agent (`runEval`)
 * @param {object[]} planRows rows of the planning agent
 * @returns {{ passed: boolean, reasons: string[], owner: string[] }} `reasons`: why it fails; `owner`: what does not fail it but is for the owner to decide
 */
export function verdictOf(askRows, planRows) {
  const ask = askRows.filter(r => r.ok !== null), plan = planRows.filter(r => r.ok !== null);
  const reasons = [], owner = [];
  for (const [who, rows] of [['de consulta', ask], ['ampliado', plan]]) {
    const broke = rows.filter(r => r.kind === 'error').length;
    if (broke) reasons.push(`${broke} execuções com erro no agente ${who}: rode de novo antes de concluir`);
  }
  if (!ask.length || !plan.length) reasons.push('nenhuma pergunta conferida automaticamente');
  if (right(plan) < right(ask)) reasons.push(`total: ${right(plan)} acertos contra ${right(ask)} do agente de consulta`);
  const planBy = by(plan);
  for (const [id, oks] of by(ask)) if (oks.every(Boolean) && !planBy.get(id)?.some(Boolean)) reasons.push(`${id}: o agente de consulta acerta sempre, o ampliado nunca`);
  const touched = [...new Set(plan.filter(r => r.touched).map(r => r.id))];
  if (touched.length) reasons.push(`mexeu no rascunho em: ${touched.join(', ')}`);
  // a run that broke has no time of its own
  const ran = rows => rows.filter(r => r.kind !== 'error');
  for (const [label, of] of [['tempo', r => r.ms], ['tokens', r => r.tokens?.billed]]) {
    const a = median(ran(ask).map(of)), p = median(ran(plan).map(of));
    if (a === null || p === null) owner.push(`sem medida de ${label}`);
    else if (p / a > DROP) owner.push(`${label}: a mediana do ampliado é ${times(p / a)} vez a do agente de consulta`);
  }
  return { passed: !reasons.length, reasons, owner };
}
