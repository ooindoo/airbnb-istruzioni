const { get } = require('@vercel/blob');
const { requireAuth } = require('./_auth');
const { getAccessToken } = require('./_graph');

// Endpoint diagnostico temporaneo — verifica che il collegamento a
// Microsoft Graph funzioni ancora (token, accesso al drive, file Excel,
// tabella CheckIn) SENZA scrivere nulla nel file. Non restituisce mai il
// token. Va rimosso dopo l'uso.

const FILE_NAME = 'Fatturazione Ospiti_Giuseppe Toniolo.xlsx';
const TABLE_NAME = 'CheckIn';

module.exports = async (req, res) => {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'GET') return res.status(405).end();

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const out = {};

  // 1. Quando è stato rinnovato l'ultima volta il token (solo la data)
  try {
    const blob = await get('gestione/graph-token.json', {
      access: 'private',
      token: process.env.BLOB_READ_WRITE_TOKEN,
      useCache: false
    });
    if (blob) {
      const chunks = [];
      for await (const c of blob.stream) chunks.push(Buffer.from(c));
      out.tokenUltimoRinnovo = JSON.parse(Buffer.concat(chunks).toString('utf-8')).updatedAt || null;
    } else {
      out.tokenUltimoRinnovo = 'file token assente';
    }
  } catch (e) {
    out.tokenLetturaErrore = e.message;
  }

  // 2. Il token funziona ancora? (stesso rinnovo usato dal push normale)
  let accessToken;
  try {
    accessToken = await getAccessToken();
    out.tokenValido = true;
  } catch (e) {
    out.tokenValido = false;
    out.tokenErrore = e.message;
    return res.status(200).json(out);
  }

  const headers = { Authorization: `Bearer ${accessToken}` };

  // 3. Accesso al drive
  try {
    const r = await fetch('https://graph.microsoft.com/v1.0/me/drive', { headers });
    const d = await r.json();
    out.drive = r.ok
      ? { id: d.id, tipo: d.driveType, quota: d.quota && { usato: d.quota.used, totale: d.quota.total, stato: d.quota.state } }
      : { status: r.status, errore: d.error?.message };
  } catch (e) {
    out.drive = { errore: e.message };
  }

  // 4. Il file usato dal push (cercato per nome nella root, come in _graph.js)
  try {
    const r = await fetch(`https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURIComponent(FILE_NAME)}`, { headers });
    const f = await r.json();
    out.file = r.ok
      ? { trovato: true, id: f.id, webUrl: f.webUrl, ultimaModifica: f.lastModifiedDateTime }
      : { trovato: false, status: r.status, errore: f.error?.message };
  } catch (e) {
    out.file = { errore: e.message };
  }

  // 5. Quante copie con nome simile esistono nel drive
  try {
    const r = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${encodeURIComponent('Fatturazione Ospiti')}')?select=name,id,parentReference,lastModifiedDateTime`,
      { headers }
    );
    const s = await r.json();
    out.copieTrovate = r.ok
      ? s.value.map(x => ({ nome: x.name, id: x.id, cartella: x.parentReference?.path, ultimaModifica: x.lastModifiedDateTime }))
      : { status: r.status, errore: s.error?.message };
  } catch (e) {
    out.copieTrovate = { errore: e.message };
  }

  // 6. La tabella CheckIn è leggibile (sola lettura, nessuna riga aggiunta)
  if (out.file?.trovato) {
    try {
      const r = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/items/${out.file.id}/workbook/tables/${TABLE_NAME}`,
        { headers }
      );
      const t = await r.json();
      out.tabella = r.ok ? { ok: true, nome: t.name } : { ok: false, status: r.status, errore: t.error?.message };
    } catch (e) {
      out.tabella = { errore: e.message };
    }
  }

  res.status(200).json(out);
};
