const { requireAuth } = require('./_auth');
const { readMetadata, writeMetadata } = require('./_metadata');
const { pushDocToExcel, saveExcelResult } = require('./_excelSync');

module.exports = async (req, res) => {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'PATCH') return res.status(405).end();

  let body = '';
  for await (const chunk of req) body += chunk;

  let parsed;
  try { parsed = JSON.parse(body); } catch {
    return res.status(400).json({ error: 'Richiesta non valida' });
  }

  const { id, stato } = parsed;
  if (!id || !['pending', 'inserito'].includes(stato)) {
    return res.status(400).json({ error: 'Parametri non validi' });
  }

  const docs = await readMetadata();
  const doc = docs.find(d => d.id === id);
  if (!doc) return res.status(404).json({ error: 'Documento non trovato' });

  doc.stato = stato;
  if (stato === 'inserito') doc.inseritoAt = new Date().toISOString();

  await writeMetadata(docs);

  let excel = null;
  if (stato === 'inserito') {
    excel = await pushDocToExcel(doc);
    try {
      await saveExcelResult(id, excel);
    } catch (e) {
      console.error('Salvataggio esito Excel fallito:', e.message);
    }
  }

  res.setHeader('Content-Type', 'application/json');
  res.status(200).json({ ok: true, excel });
};
