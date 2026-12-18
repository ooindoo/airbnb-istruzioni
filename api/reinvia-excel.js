const { requireAuth } = require('./_auth');
const { readMetadata } = require('./_metadata');
const { pushDocToExcel, saveExcelResult } = require('./_excelSync');

// Rimanda su Excel gli ospiti di un check-in "inserito" il cui invio era
// fallito. Invia solo quelli non ancora nel file (doc.excel.inviati).

module.exports = async (req, res) => {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  let body = '';
  for await (const chunk of req) body += chunk;

  let id;
  try { ({ id } = JSON.parse(body)); } catch {
    return res.status(400).json({ error: 'Richiesta non valida' });
  }
  if (!id) return res.status(400).json({ error: 'id mancante' });

  const docs = await readMetadata();
  const doc = docs.find(d => d.id === id);
  if (!doc) return res.status(404).json({ error: 'Documento non trovato' });
  if (doc.stato !== 'inserito') {
    return res.status(409).json({ error: 'Il check-in non è segnato come inserito' });
  }
  // Senza doc.excel è un check-in precedente a questo meccanismo: non si sa
  // cosa sia già nel file, quindi non si rimanda nulla per evitare doppioni.
  if (!doc.excel) return res.status(409).json({ error: 'Esito Excel sconosciuto' });
  if (doc.excel.ok) return res.status(200).json({ ok: true, excel: doc.excel });

  const excel = await pushDocToExcel(doc);
  await saveExcelResult(id, excel);

  res.setHeader('Content-Type', 'application/json');
  res.status(200).json({ ok: true, excel });
};
