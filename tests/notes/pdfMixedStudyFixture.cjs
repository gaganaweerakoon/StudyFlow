const {Buffer}=require('node:buffer');

// Tiny generated PDF with an explicit ToUnicode map. Uses Sinhala letters
// that the pinned extractor can retain; joiners are tested separately before
// PDF extraction, because a PDF that loses one must still be withheld.
function mixedStudyPdf() {
  const lines=[
    'තාපය THEORY_KEEP',
    'q = mcT FORMULA_KEEP',
    '1. What is the heat capacity EXERCISE_OMIT?',
    'Worked answer: q = 160 J ANSWER_KEEP',
    'Unclear printed fragment UNCLEAR_OMIT',
  ];
  const nonAscii=[...new Set(Array.from(lines.join('')).filter(c=>c.codePointAt(0)>127))];
  // Use known StandardEncoding glyph widths, not unencoded high bytes.
  const substitutions=[0x5b,0x5c,0x5d,0x5e];
  if(nonAscii.length!==substitutions.length || lines.some(line=>substitutions.some(n=>line.includes(String.fromCharCode(n)))))
    throw Error('Synthetic font map must remain collision-free');
  const glyphs=new Map(nonAscii.map((ch,i)=>[ch,substitutions[i]]));
  const hex=(n,len=2)=>n.toString(16).toUpperCase().padStart(len,'0');
  const glyphLine=line=>Array.from(line,char=>hex(glyphs.get(char)??char.codePointAt(0))).join('');
  const stream=body=>'<< /Length '+Buffer.byteLength(body)+' >>\nstream\n'+body+'\nendstream';
  const cmap=[
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /StudyFlowMixedPage def /CMapType 2 def',
    '1 begincodespacerange <00> <FF> endcodespacerange',
    '2 beginbfrange <20> <5A> <0020> <5F> <7E> <005F> endbfrange',
    glyphs.size+' beginbfchar',
    ...Array.from(glyphs,([ch,id])=>'<'+hex(id)+'> <'+hex(ch.codePointAt(0),4)+'>'),
    'endbfchar endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n');
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    stream('BT /F1 12 Tf 40 700 Td '+lines.map(line=>'<'+glyphLine(line)+'> Tj').join(' 0 -36 Td ')+' ET'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>',
    stream(cmap),
  ];
  const offsets=[];
  let body='%PDF-1.4\n';
  for (const [i,object] of objects.entries()) {
    offsets.push(Buffer.byteLength(body));
    body+=(i+1)+' 0 obj\n'+object+'\nendobj\n';
  }
  return Buffer.from(body+'xref\n0 7\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n'+Buffer.byteLength(body)+'\n%%EOF\n');
}
module.exports={mixedStudyPdf};
