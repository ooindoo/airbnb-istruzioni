const { get, put } = require('@vercel/blob');

const CLIENT_ID = 'c9bf478b-fb16-4fa4-9132-b00044a38284';
const SCOPE = 'Files.ReadWrite offline_access';
const TOKEN_PATH = 'gestione/graph-token.json';
const FILE_NAME = 'Fatturazione Ospiti_Giuseppe Toniolo.xlsx';
const TABLE_NAME = 'CheckIn';

async function readGraphToken() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  const result = await get(TOKEN_PATH, { access: 'private', token, useCache: false });
  if (!result) throw new Error('graph-token.json non trovato su Blob');

  const chunks = [];
  for await (const c of result.stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return JSON.parse(Buffer.concat(chunks).toString('utf-8'));
}

async function writeGraphToken(refreshToken) {
  await put(TOKEN_PATH, JSON.stringify({
    refreshToken,
    updatedAt: new Date().toISOString()
  }), {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    token: process.env.BLOB_READ_WRITE_TOKEN
  });
}

async function getAccessToken() {
  const { refreshToken } = await readGraphToken();

  const res = await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      scope: SCOPE
    })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Graph token refresh fallito: ${data.error} — ${data.error_description || ''}`);
  }

  // Microsoft ruota il refresh token ad ogni uso — va salvato subito,
  // prima di restituire l'access_token, altrimenti il prossimo refresh fallirebbe.
  await writeGraphToken(data.refresh_token);

  return data.access_token;
}

async function findFileId(accessToken) {
  const path = encodeURIComponent(FILE_NAME);
  const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/root:/${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`File Excel non trovato: ${data.error?.message || res.status}`);
  }
  return data.id;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchRowRange(accessToken, fileId, tableRowIndex, attempt = 1) {
  const MAX_ATTEMPTS = 4;

  const rangeRes = await fetch(
    `https://graph.microsoft.com/v1.0/me/drive/items/${fileId}/workbook/tables/${TABLE_NAME}/rows/itemAt(index=${tableRowIndex})/range`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const rangeData = await rangeRes.json();

  if (!rangeRes.ok) {
    // La riga appena aggiunta con rows/add può non essere immediatamente
    // leggibile da una richiesta successiva (consistenza eventuale lato
    // Excel Online) — ritento con backoff prima di arrendermi.
    if (attempt < MAX_ATTEMPTS) {
      await sleep(300 * attempt);
      return fetchRowRange(accessToken, fileId, tableRowIndex, attempt + 1);
    }
    throw new Error(`Lettura range riga fallita dopo ${attempt} tentativi: ${rangeData.error?.message || rangeRes.status}`);
  }

  return rangeData;
}

async function setDateColumnsFormat(accessToken, fileId, tableRowIndex) {
  // La riga aggiunta con rows/add è indirizzabile per index all'interno
  // della tabella — recupero il suo range per risalire al numero di riga
  // effettivo nel foglio.
  const rangeData = await fetchRowRange(accessToken, fileId, tableRowIndex);

  // address es. "CheckIn!A5:N5" -> foglio + numero di riga
  const [sheetName, cellRange] = rangeData.address.split('!');
  const rowMatch = cellRange?.match(/(\d+)/);
  if (!sheetName || !rowMatch) {
    throw new Error(`Formato indirizzo range inatteso: ${rangeData.address}`);
  }
  const dateRangeAddress = `A${rowMatch[1]}:B${rowMatch[1]}`;

  const formatRes = await fetch(
    `https://graph.microsoft.com/v1.0/me/drive/items/${fileId}/workbook/worksheets/${encodeURIComponent(sheetName)}/range(address='${dateRangeAddress}')`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ numberFormat: [['dd/mm/yyyy', 'dd/mm/yyyy']] })
    }
  );
  if (!formatRes.ok) {
    const data = await formatRes.json().catch(() => ({}));
    throw new Error(`Impostazione formato data fallita: ${data.error?.message || formatRes.status}`);
  }
}

async function appendRowToExcel(rowData) {
  const accessToken = await getAccessToken();
  const fileId = await findFileId(accessToken);

  const values = [[
    rowData.checkIn,
    rowData.checkOut,
    rowData.sesso,
    rowData.cognome,
    rowData.nome,
    rowData.dataNascita,
    rowData.cittadinanza,
    rowData.luogoNascita,
    rowData.luogoResidenza,
    rowData.tipoDocumento,
    rowData.numeroDocumento,
    rowData.luogoRilascio,
    rowData.indirizzoResidenza,
    rowData.codiceFiscale,
    rowData.etichettaOspite
  ]];

  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/drive/items/${fileId}/workbook/tables/${TABLE_NAME}/rows/add`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ values })
    }
  );

  const added = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Aggiunta riga Excel fallita: ${added.error?.message || res.status}`);
  }

  // Forza il formato italiano sulle colonne data, indipendentemente
  // dalle impostazioni regionali di default del file. Piccola attesa
  // preventiva: la riga appena creata non è sempre immediatamente
  // leggibile da una richiesta successiva (consistenza eventuale lato
  // Excel Online) — fetchRowRange() ritenta comunque in caso di errore.
  //
  // La riga a questo punto è già nel file: un errore qui NON deve far
  // considerare fallito l'invio, altrimenti "Rimanda su Excel" la
  // duplicherebbe. Le colonne data della tabella hanno comunque già il
  // formato giusto, quindi è solo un tentativo in più.
  await sleep(300);
  try {
    await setDateColumnsFormat(accessToken, fileId, added.index);
  } catch (e) {
    console.warn(`Riga Excel aggiunta, formato data non impostato: ${e.message}`);
  }
}

module.exports = { getAccessToken, appendRowToExcel };
