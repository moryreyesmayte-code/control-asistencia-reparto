// Exportación CSV compatible con Excel en español:
//  - separador ";" (Excel en configuración regional hispana)
//  - BOM UTF-8 para que se vean bien tildes y ñ
//  - neutraliza fórmulas (=, +, -, @) para evitar "CSV injection"

function celda(valor) {
  if (valor === null || valor === undefined) return '';
  let s = String(valor);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[";\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * @param {string} nombreArchivo
 * @param {{titulo: string, valor: (fila:any)=>any}[]} columnas
 * @param {any[]} filas
 */
export function descargarCSV(nombreArchivo, columnas, filas) {
  const lineas = [columnas.map((c) => celda(c.titulo)).join(';')];
  for (const f of filas) lineas.push(columnas.map((c) => celda(c.valor(f))).join(';'));
  const blob = new Blob(['\uFEFF' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
