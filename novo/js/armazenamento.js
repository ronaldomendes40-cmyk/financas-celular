// Armazenamento no IndexedDB do navegador (só guarda dados já criptografados).
const NOME = 'financas-familia-novo'; // separado do app anterior (mesmo site)
const LOJA = 'cofre';

function abrir() {
  return new Promise((ok, erro) => {
    const req = indexedDB.open(NOME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(LOJA);
    req.onsuccess = () => ok(req.result);
    req.onerror = () => erro(req.error);
  });
}

async function tx(modo, fn) {
  const db = await abrir();
  return new Promise((ok, erro) => {
    const t = db.transaction(LOJA, modo);
    const req = fn(t.objectStore(LOJA));
    t.oncomplete = () => { db.close(); ok(req && req.result); };
    t.onerror = () => { db.close(); erro(t.error); };
    t.onabort = () => { db.close(); erro(t.error || new Error('Falha ao gravar no aparelho.')); };
  });
}

export const armazenamentoIndexedDB = {
  get: (k) => tx('readonly', (s) => s.get(k)),
  set: (k, v) => tx('readwrite', (s) => s.put(v, k)),
  del: (k) => tx('readwrite', (s) => s.delete(k)),
};

/** Pede ao navegador para não apagar os dados quando faltar espaço. */
export async function pedirArmazenamentoPersistente() {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
  } catch { /* ignora */ }
  return false;
}
