const { requireAuth } = require('./_auth');
const { readMetadata } = require('./_metadata');
const { appendRowToExcel } = require('./_graph');

// Endpoint temporaneo — rimanda su Excel i check-in indicati (già "inserito"),
// con la stessa mappatura di api/stato.js. Usato una volta per recuperare i
// push falliti durante il blocco di OneDrive. Da rimuovere dopo l'uso.

module.exports = async (req, res) => {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  let body = '';
  for await (const chunk of req) body += chunk;

  let ids;
  try { ({ ids } = JSON.parse(body)); } catch {
    return res.status(400).json({ error: 'Richiesta non valida' });
  }
  if (!Array.isArray(ids) || !ids.length) {
    return res.status(400).json({ error: 'ids mancanti' });
  }

  const docs = await readMetadata();
  const results = [];

  // Sequenziale: ogni appendRowToExcel ruota il refresh token.
  for (const id of ids) {
    const doc = docs.find(d => d.id === id);
    if (!doc) { results.push({ id, ok: false, errore: 'non trovato' }); continue; }
    if (doc.stato !== 'inserito') { results.push({ id, ok: false, errore: 'non è inserito' }); continue; }

    const ospiti = doc.ospiti || [];
    for (let i = 0; i < ospiti.length; i++) {
      const o = ospiti[i];
      const ospite = `${o.cognome} ${o.nome}`;
      try {
        await appendRowToExcel({
          checkIn: doc.checkIn,
          checkOut: doc.checkOut,
          sesso: o.sesso,
          cognome: o.cognome,
          nome: o.nome,
          dataNascita: o.dataNascita,
          cittadinanza: o.cittadinanza,
          luogoNascita: o.luogoNascita,
          luogoResidenza: o.luogoResidenza,
          tipoDocumento: o.tipoDocumento,
          numeroDocumento: o.numeroDocumento,
          luogoRilascio: o.luogoRilascio,
          indirizzoResidenza: o.indirizzoResidenza,
          codiceFiscale: o.codiceFiscale,
          etichettaOspite: `Ospite ${i + 1}`
        });
        results.push({ checkIn: doc.checkIn, ospite, ok: true });
      } catch (e) {
        results.push({ checkIn: doc.checkIn, ospite, ok: false, errore: e.message });
      }
    }
  }

  res.setHeader('Content-Type', 'application/json');
  res.status(200).json({ results });
};
