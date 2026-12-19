export function download(name: string, text: string) {
  const types: Record<string, string> = {
    svg: 'image/svg+xml',
    md: 'text/markdown',
    csv: 'text/csv',
    tsv: 'text/tab-separated-values',
  };
  const url = URL.createObjectURL(
    new Blob([text], { type: types[name.split('.').pop()!] + ';charset=utf-8' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function table(rows: string[][], sep: ',' | '\t') {
  return rows
    .map((r) =>
      r
        .map((cell) => {
          const text = cell.replace(/[\u0000-\u001F]+/g, ' ');
          const safe = /^\s*[=+\-@]/.test(text) ? "'" + text : text;
          return sep === ',' ? '"' + safe.replaceAll('"', '""') + '"' : safe;
        })
        .join(sep),
    )
    .join('\r\n');
}
export function svgFile(name: string, svg: SVGSVGElement | null) {
  if (!svg) return;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.querySelectorAll('[tabindex]').forEach((el) => el.removeAttribute('tabindex'));
  download(name + '.svg', new XMLSerializer().serializeToString(copy));
}
