import { inflateSync } from 'node:zlib';

// Chromium on macOS can map a unified Chinese glyph to its Kangxi code
// point when subsetting fonts (e.g. U+4E8C becomes U+2F06 on copy).
// Only change the *destination* of mappings, never glyph IDs or page content.
function normalizedCode(n:number) {
  const value = n >= 0x2f00 && n <= 0x2fd5
    ? String.fromCharCode(n).normalize('NFKC').charCodeAt(0) : n;
  return '<'+value.toString(16).toUpperCase().padStart(4,'0')+'>';
}
export function repairCMap(map:string) {
  return map.replace(/beginbf(char|range)\b[\s\S]*?endbf\1/g,(block:string,kind:string)=>{
    if (kind==='char') return block.replace(/^(<[\da-f]+>\s+)<(2f[\da-f]{2})>/gim,
      (_all,prefix:string,code:string)=>prefix+normalizedCode(parseInt(code,16)));
    return block.replace(/^(<([\da-f]+)>[ \t]+<([\da-f]+)>[ \t]+)<([\da-f]{4})>/gim,
      (line:string,prefix:string,from:string,to:string,target:string)=>{
        const count = parseInt(to,16)-parseInt(from,16)+1, start=parseInt(target,16);
        if (count<=0 || count>65536 || start>0x2fd5 || start+count<=0x2f00 || start+count>65536) return line;
        return prefix+'['+Array.from({length:count},(_,i)=>normalizedCode(start+i)).join(' ')+']';
      });
  });
}

/**
 * Append a standards-based incremental update to our own Chromium PDF only.
 * Leave newer/unrecognized encodings untouched. Existing streams, xref offsets
 * and the full original document remain byte-for-byte intact.
 */
export function paperUnicode(pdf:Buffer):Buffer {
  const end=/startxref\s+(\d+)\s+%%EOF\s*$/.exec(pdf.subarray(-128).toString('latin1'));
  if (!end) return pdf;
  const prev=Number(end[1]);
  const index=pdf.subarray(prev).toString('latin1');
  const table=/^xref\s+0 (\d+)\s*\n([\d nf\r\n]+)trailer\s*<<(\/Size \d+\s+\/Root \d+ 0 R(?:\s+\/Info \d+ 0 R)?)>>/.exec(index);
  if (!table) return pdf;
  const entries = table[2].trim().split(/\r?\n/);
  if (entries.length!==Number(table[1])) return pdf;
  const offsets = entries.map(row=>Number(row.slice(0,10)));
  const targets = new Set<number>();
  for (const offset of offsets) {
    const dict = pdf.subarray(offset,offset+2048).toString('latin1').split(/\b(?:stream|endobj)\b/,1)[0];
    const match = /\/ToUnicode\s+(\d+) 0 R/.exec(dict);
    if (match) targets.add(Number(match[1]));
  }
  let offset=pdf.length;
  const chunks:Buffer[]=[pdf];
  const append=(part:string)=>{const bytes=Buffer.from(part,'latin1');chunks.push(bytes);offset+=bytes.length;};
  const xref:string[]=[];
  for (const id of [...targets].sort((a,b)=>a-b)) {
    const start=offsets[id];
    if (!start || start>=prev) continue;
    const header=/^(\d+) 0 obj\s*<<\/Filter \/FlateDecode\s+\/Length (\d+)>>\s*stream\r?\n/.exec(pdf.subarray(start,start+200).toString('latin1'));
    if (!header || Number(header[1])!==id) continue;
    const body=start+header[0].length;
    let map:string;
    try { map=inflateSync(pdf.subarray(body,body+Number(header[2])),{maxOutputLength:4*1024*1024}).toString('latin1'); }
    catch { continue; }
    if (!map.includes('begincmap')) continue;
    const fixed=repairCMap(map);
    if (fixed===map) continue;
    append('\n');
    xref.push(id+' 1\n'+String(offset).padStart(10,'0')+' 00000 n \n');
    append(id+' 0 obj\n<</Length '+fixed.length+'>>\nstream\n'+fixed+'\nendstream\nendobj\n');
  }
  if (!xref.length) return pdf;
  const position=offset;
  append('xref\n'+xref.join('')+'trailer\n<<'+table[3]+'\n/Prev '+prev+'>>\nstartxref\n'+position+'\n%%EOF\n');
  return Buffer.concat(chunks);
}
