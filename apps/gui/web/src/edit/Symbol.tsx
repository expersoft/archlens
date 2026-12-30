/** The symbol of a type, on the color of its layer. The drawing is a mask, so it takes the ink of the theme and never enters the page as markup. */
export function Symbol({ icon }: { icon: string }) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20">${icon}</svg>`;
  return <span className="type-symbol" aria-hidden="true"><i style={{ maskImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` }} /></span>;
}
