// Tiny, text-layer-only PDF fixture. All content is ASCII so string offsets are byte offsets.
function pagesPdf(lines) {
  const children = lines.map((_, i) => 4 + 2 * i + ' 0 R');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + children.join(' ') + '] /Count ' + lines.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const line of lines) {
    const content = 'BT /F1 12 Tf 30 250 Td (' + line + ') Tj ET';
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (objects.length + 2) +
        ' 0 R >>',
      '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
    );
  }
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((obj, i) => {
    const start = pdf.length;
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
    return String(start).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = pdf.length;
  pdf +=
    'xref\n0 ' +
    (objects.length + 1) +
    '\n0000000000 65535 f \n' +
    offsets.join('') +
    'trailer\n<< /Size ' +
    (objects.length + 1) +
    ' /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n';
  return Buffer.from(pdf);
}
module.exports = pagesPdf;
