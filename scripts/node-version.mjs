// Which Node runs the core: it is TypeScript run directly (types removed by Node itself), which Node does by default since
// 22.18 (23.6 in line 23). No import here, and syntax Node 18 reads: this runs on the very Node it refuses.
// The launchers in bin/ carry the same rule and the same text.

/** @param {string} version `process.versions.node` */
export function supported(version) {
  const [major, minor] = String(version).split('.').map(Number);
  if (major === 22) return minor >= 18;
  if (major === 23) return minor >= 6;
  return major >= 24;
}

/** @param {string} version @param {string} path the executable */
export const unsupportedMessage = (version, path) =>
  `archlens: o archlens precisa do Node 22.18 ou mais novo (na linha 23, 23.6) (encontrado: ${version}, em ${path}).`;
