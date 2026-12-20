const { requireAuth } = require('./_auth');
const { readMetadata, writeMetadata } = require('./_metadata');

// Endpoint temporaneo — segna come già inviato su Excel un check-in le cui
// righe sono nel file ma risultano fallite (errore sul formato data del
// 20/12/2026). Non scrive nulla su Excel. Da rimuovere dopo l'uso.

module.exports = async (req, res) => {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  let body = '';
  for await (const chunk of req) body += chunk;
  let id;
  try { ({ id } = JSON.parse(body)); } catch {
    return res.status(400).json({ error: 'Richiesta non valida' });
  }

  const docs = await readMetadata();
  const doc = docs.find(d => d.id === id);
  if (!doc) return res.status(404).json({ error: 'Documento non trovato' });
  if (doc.stato !== 'inserito') return res.status(409).json({ error: 'Non inserito' });

  doc.excel = {
    ok: true,
    inviati: (doc.ospiti || []).map((_, i) => i),
    errore: null,
    at: new Date().toISOString(),
    nota: 'righe verificate a mano nel file'
  };
  await writeMetadata(docs);

  res.setHeader('Content-Type', 'application/json');
  res.status(200).json({ ok: true, excel: doc.excel });
};
