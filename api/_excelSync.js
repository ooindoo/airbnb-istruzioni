const { readMetadata, writeMetadata } = require('./_metadata');
const { appendRowToExcel } = require('./_graph');

// Invia su Excel gli ospiti di un check-in non ancora inviati e restituisce
// l'esito da salvare in doc.excel:
//   { ok, inviati: [indici ospiti già nel file], errore, at }
// Check-in senza doc.excel (precedenti a questo meccanismo) non passano di qui.
async function pushDocToExcel(doc) {
  const ospiti = doc.ospiti || [];
  const inviati = new Set(doc.excel?.inviati || []);
  let errore = null;

  // Sequenziale: ogni appendRowToExcel ruota il refresh token Graph su Blob,
  // due chiamate concorrenti userebbero lo stesso token già consumato.
  for (let i = 0; i < ospiti.length; i++) {
    if (inviati.has(i)) continue;
    const o = ospiti[i];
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
      inviati.add(i);
    } catch (e) {
      console.error(`Push Excel fallito per Ospite ${i + 1}:`, e.message);
      errore = e.message;
    }
  }

  return {
    ok: inviati.size >= ospiti.length,
    inviati: [...inviati].sort((a, b) => a - b),
    errore: inviati.size >= ospiti.length ? null : errore,
    at: new Date().toISOString()
  };
}

// Rilegge metadata.json (il push dura qualche secondo, nel frattempo
// potrebbe essere cambiato) e salva l'esito solo sul check-in indicato.
async function saveExcelResult(id, excel) {
  const docs = await readMetadata();
  const doc = docs.find(d => d.id === id);
  if (!doc) return;
  doc.excel = excel;
  await writeMetadata(docs);
}

module.exports = { pushDocToExcel, saveExcelResult };
