import type { ViewAnswer } from '../api';

/** The table of a view that answers a question. */
export function Answer({ a }: { a: ViewAnswer }) {
  return (
    <div className="answer">
      {a.sections.map((s) => (
        <section key={s.label}>
          <h4>{s.label}</h4>
          <table>
            <thead><tr><th>Nome</th><th>Tipo</th><th>Status</th><th>Tecnologia</th></tr></thead>
            <tbody>
              {s.rows.map((r, i) => (
                <tr key={i}>
                  <td>{r.name}</td>
                  <td>{r.kind && r.kind !== r.type ? `${r.type} (${r.kind})` : r.type}</td>
                  <td>{r.status ?? ''}</td>
                  <td>{r.technology ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      {a.edges.length > 0 && (
        <section>
          <h4>Relações</h4>
          <ul>{a.edges.map((e, i) => <li key={i}>{e.sentence}</li>)}</ul>
        </section>
      )}
      {a.matrix && a.matrix.length > 0 && (
        <section>
          <h4>Matriz de dependência</h4>
          <table>
            <thead><tr><th>Elemento</th><th>Tipo</th><th>Camada</th><th>Relação</th><th>Dist.</th><th>Caminho</th></tr></thead>
            <tbody>
              {a.matrix.map((r, i) => (
                <tr key={i}>
                  <td>{r.name}{r.shown === false ? ' (oculto na visão)' : ''}</td>
                  <td>{r.typeLabel ?? ''}</td>
                  <td>{r.layerLabel ?? ''}</td>
                  <td>{r.role ?? ''}</td>
                  <td>{r.distance ?? ''}</td>
                  <td>{r.path.map((p) => `${p.via} → ${p.name}`).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {a.notes.map((n, i) => <p key={i} className="note">{n}</p>)}
    </div>
  );
}
