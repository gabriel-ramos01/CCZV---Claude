const DB_CONFIG = {
  get url() {
    return (typeof window !== 'undefined' && window.__SUPABASE_URL__) || '';
  },
  get anonKey() {
    return (typeof window !== 'undefined' && window.__SUPABASE_ANON_KEY__) || '';
  }
};

function isCloudDbConfigured() {
  const u = String(DB_CONFIG.url || '').trim();
  const k = String(DB_CONFIG.anonKey || '').trim();
  return Boolean(u && k && !k.endsWith('...'));
}

function getHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json',
    apikey: DB_CONFIG.anonKey,
    Authorization: `Bearer ${DB_CONFIG.anonKey}`,
    ...extra
  };
}

async function saveBoletaToDatabase(boletaEntry) {
  if (!isCloudDbConfigured()) return { ok: false, reason: 'not_configured' };
  try {
    const h = boletaEntry.header || {};
    const im = boletaEntry.imovel || {};
    const ret = boletaEntry.retorno || {};
    const recs = Array.isArray(boletaEntry.recipientes) ? boletaEntry.recipientes : [];

    const resBoleta = await fetch(`${DB_CONFIG.url}/rest/v1/boletas?on_conflict=codigo_externo`, {
      method: 'POST',
      headers: getHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
      body: JSON.stringify({
        codigo_externo: boletaEntry.savedId || `boleta_${Date.now()}`,
        equipe_nome: h.equipe || '',
        agente_nome: h.agente || '',
        tipo_atividade: h.tipo || '',
        data_atividade: h.data || new Date().toISOString().slice(0, 10),
        area: h.area || '',
        municipio: h.municipio || 'Santos',
        setor_censitario: h.setorCensitario || '',
        quart: h.quart || '',
        tipo_trabalho: h.tipoTrabalho || 'Rotina',
        prog_retorno: ret.progRetorno || '',
        email_calendario: ret.emailCalendario || '',
        criado_por: boletaEntry.createdBy || 'operador-web'
      })
    });
    if (!resBoleta.ok) throw new Error(`HTTP ${resBoleta.status}`);
    const [savedBoleta] = await resBoleta.json();
    const boletaId = savedBoleta.id;

    const apagados = await Promise.all([
      fetch(`${DB_CONFIG.url}/rest/v1/imoveis?boleta_id=eq.${boletaId}`, { method: 'DELETE', headers: getHeaders() }),
      fetch(`${DB_CONFIG.url}/rest/v1/recipientes?boleta_id=eq.${boletaId}`, { method: 'DELETE', headers: getHeaders() }),
      fetch(`${DB_CONFIG.url}/rest/v1/amostras_larvas?boleta_id=eq.${boletaId}`, { method: 'DELETE', headers: getHeaders() })
    ]);

    if (apagados.some((r) => !r.ok)) throw new Error('Falha ao atualizar a boleta');

    const resImovel = await fetch(`${DB_CONFIG.url}/rest/v1/imoveis`, {
      method: 'POST',
      headers: getHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify({
        boleta_id: boletaId,
        cad_ou_os: im.cadOuOs || '',
        endereco: im.endereco || '',
        numero: im.numero || '',
        compl: im.compl || '',
        trab: Boolean(im.trab),
        pend: im.pend || ''
      })
    });
    if (!resImovel.ok) throw new Error(`HTTP ${resImovel.status}`);
    const savedImovelRows = await resImovel.json();
    const imovelId = savedImovelRows[0]?.id || null;

    const recPayloads = recs.map((r, idx) => {
      const med = r.medidas || {};
      return {
        boleta_id: boletaId,
        imovel_id: imovelId,
        ordem_entrada: idx + 1,
        salvo_confirmado: Boolean(r.savedConfirmado),
        tipo_recipiente: r.tipo || '',
        exist: parseInt(String(r.exist || '0').replace(/[^\d]/g, ''), 10) || 0,
        com_agua: parseInt(String(r.comAgua || '0').replace(/[^\d]/g, ''), 10) || 0,
        com_larva: r.comLarva || '',
        med_mecanico: Boolean(med.mecanico),
        med_prod_alter: Boolean(med.prodAlter),
        med_focal: Boolean(med.focal),
        med_perifocal: Boolean(med.perifocal),
        med_nebulizacao: Boolean(med.nebulizacao)
      };
    });

    let savedRecs = [];
    if (recPayloads.length > 0) {
      const resRecs = await fetch(`${DB_CONFIG.url}/rest/v1/recipientes`, {
        method: 'POST',
        headers: getHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify(recPayloads)
      });
      if (!resRecs.ok) throw new Error(`HTTP ${resRecs.status}`);
      savedRecs = await resRecs.json();
    }

    const samplePayloads = [];
    recs.forEach((r, idx) => {
      const am = r.amostra || {};
      if ((am.codigo || '').trim() || (am.exam || '').trim() || (am.aeAeg || '').trim() || (am.aeAab || '').trim()) {
        samplePayloads.push({
          boleta_id: boletaId,
          recipiente_id: savedRecs[idx]?.id || null,
          origem: `Recipiente #${idx + 1}`,
          codigo_amostra: am.codigo || '',
          exam: am.exam || '',
          ae_aeg: am.aeAeg || '',
          ae_aab: am.aeAab || ''
        });
      }
    });

    const av = boletaEntry.amostraAvulsa || {};
    if ((av.codigo || '').trim() || (av.exam || '').trim() || (av.aeAeg || '').trim() || (av.aeAab || '').trim()) {
      samplePayloads.push({
        boleta_id: boletaId,
        recipiente_id: null,
        origem: 'Amostra Geral',
        codigo_amostra: av.codigo || '',
        exam: av.exam || '',
        ae_aeg: av.aeAeg || '',
        ae_aab: av.aeAab || ''
      });
    }

    if (samplePayloads.length > 0) {
      const resAm = await fetch(`${DB_CONFIG.url}/rest/v1/amostras_larvas`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(samplePayloads)
      });
      if (!resAm.ok) throw new Error(`HTTP ${resAm.status}`);
    }
    return { ok: true, id: boletaId };
  } catch (err) {
    return { ok: false, reason: 'error', error: err };
  }
}

async function fetchAll(path) {
  const rows = [];
  for (let offset = 0; ; ) {
    const res = await fetch(`${DB_CONFIG.url}/rest/v1/${path}&limit=1000&offset=${offset}`, { headers: getHeaders() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page = await res.json();
    if (!page.length) return rows;
    rows.push(...page);
    offset += page.length;
  }
}

async function fetchBoletasFromDatabase() {
  if (!isCloudDbConfigured()) return [];
    const [boletas, imoveis, recipientes, amostras] = await Promise.all([
      fetchAll('boletas?order=criado_em.desc,id'),
      fetchAll('imoveis?order=id'),
      fetchAll('recipientes?order=ordem_entrada.asc,id'),
      fetchAll('amostras_larvas?order=id')
    ]);
    return boletas.map((b) => {
      const im = imoveis.find((x) => x.boleta_id === b.id) || {};
      const bRecs = recipientes.filter((x) => x.boleta_id === b.id);
      const bSamples = amostras.filter((x) => x.boleta_id === b.id);
      const generalSample = bSamples.find((s) => !s.recipiente_id) || {};
      return {
        savedId: b.codigo_externo || b.id,
        savedAt: b.criado_em,
        createdBy: b.criado_por || 'banco-sql',
        header: {
          equipe: b.equipe_nome || '',
          agente: b.agente_nome || '',
          tipo: b.tipo_atividade || '',
          data: b.data_atividade || '',
          area: b.area || '',
          municipio: b.municipio || 'Santos',
          setorCensitario: b.setor_censitario || '',
          quart: b.quart || '',
          tipoTrabalho: b.tipo_trabalho || 'Rotina'
        },
        imovel: {
          cadOuOs: im.cad_ou_os || '',
          endereco: im.endereco || '',
          numero: im.numero || '',
          compl: im.compl || '',
          trab: Boolean(im.trab),
          pend: im.pend || ''
        },
        recipientes: bRecs.map((r) => {
          const linkedSample = bSamples.find((s) => s.recipiente_id === r.id) || {};
          return {
            id: r.id,
            savedConfirmado: Boolean(r.salvo_confirmado),
            tipo: r.tipo_recipiente || '',
            exist: String(r.exist ?? ''),
            comAgua: String(r.com_agua ?? ''),
            comLarva: r.com_larva || '',
            medidas: {
              mecanico: Boolean(r.med_mecanico),
              prodAlter: Boolean(r.med_prod_alter),
              focal: Boolean(r.med_focal),
              perifocal: Boolean(r.med_perifocal),
              nebulizacao: Boolean(r.med_nebulizacao)
            },
            amostraDetectada: Boolean(linkedSample.codigo_amostra || linkedSample.exam || linkedSample.ae_aeg || linkedSample.ae_aab),
            amostra: {
              codigo: linkedSample.codigo_amostra || '',
              exam: linkedSample.exam || '',
              aeAeg: linkedSample.ae_aeg || '',
              aeAab: linkedSample.ae_aab || ''
            }
          };
        }),
        amostraAvulsa: {
          codigo: generalSample.codigo_amostra || '',
          exam: generalSample.exam || '',
          aeAeg: generalSample.ae_aeg || '',
          aeAab: generalSample.ae_aab || ''
        },
        retorno: {
          progRetorno: b.prog_retorno || '',
          emailCalendario: b.email_calendario || ''
        }
      };
    });
}

async function saveEquipeToDatabase(equipe) {
  if (!isCloudDbConfigured()) return { ok: false, reason: 'not_configured' };
  try {
    const res = await fetch(`${DB_CONFIG.url}/rest/v1/equipes?on_conflict=codigo_externo`, {
      method: 'POST',
      headers: getHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
      body: JSON.stringify({
        codigo_externo: equipe.id || `eq_${Date.now()}`,
        nome_equipe: equipe.nome || '',
        area_atuacao: equipe.area || '',
        supervisor: equipe.supervisor || '',
        agentes: equipe.agentes || '',
        ativa: equipe.ativa !== false
      })
    });
    return { ok: res.ok };
  } catch (err) {
    return { ok: false, error: err };
  }
}

async function fetchEquipesFromDatabase() {
  if (!isCloudDbConfigured()) return [];
  try {
    const res = await fetch(`${DB_CONFIG.url}/rest/v1/equipes?order=criado_em.desc`, { headers: getHeaders() });
    if (!res.ok) return [];
    const rows = await res.json();
    return rows.map((r) => ({
      id: r.codigo_externo || r.id,
      nome: r.nome_equipe || '',
      area: r.area_atuacao || '',
      supervisor: r.supervisor || '',
      agentes: r.agentes || '',
      ativa: r.ativa !== false,
      criadoEm: r.criado_em
    }));
  } catch (err) {
    return [];
  }
}

async function deleteFromDatabase(tabela, codigo) {
  if (!isCloudDbConfigured()) return { ok: false, reason: 'not_configured' };
  try {
    const res = await fetch(`${DB_CONFIG.url}/rest/v1/${tabela}?codigo_externo=eq.${encodeURIComponent(codigo)}`, {
      method: 'DELETE',
      headers: getHeaders()
    });
    return { ok: res.ok };
  } catch (err) {
    return { ok: false, error: err };
  }
}

// ---------- Fila de envio: guarda no aparelho e envia quando houver internet ----------
const FILA_KEY = 'fila_sync_santos_v1';

function lerFila() {
  try { return JSON.parse(localStorage.getItem(FILA_KEY) || '[]'); } catch (e) { return []; }
}
function gravarFila(f) {
  localStorage.setItem(FILA_KEY, JSON.stringify(f));
  window.dispatchEvent(new Event('fila-sync'));
}

// tipo: 'boleta' | 'boleta_del' | 'equipe' | 'equipe_del'
function enfileirar(tipo, id, dados) {
  const chave = `${tipo.replace('_del', '')}:${id}`;
  const fila = lerFila().filter((o) => o.chave !== chave);
  fila.push({ chave, tipo, id, dados: dados || null, marca: `${Date.now()}_${Math.random()}` });
  gravarFila(fila);
  return sincronizar();
}

let envioAtual = null;
function sincronizar() {
  if (envioAtual) return envioAtual.then(() => sincronizar());
  if (!isCloudDbConfigured() || !navigator.onLine || !lerFila().length) return Promise.resolve();
  const tentadas = new Set();
  envioAtual = (async () => {
    let op;
    while ((op = lerFila().find((o) => !tentadas.has(o.marca)))) {
      tentadas.add(op.marca);
      const res =
        op.tipo === 'boleta' ? await saveBoletaToDatabase(op.dados)
        : op.tipo === 'equipe' ? await saveEquipeToDatabase(op.dados)
        : await deleteFromDatabase(op.tipo === 'boleta_del' ? 'boletas' : 'equipes', op.id);
      if (res.ok) gravarFila(lerFila().filter((o) => o.marca !== op.marca));
    }
  })().finally(() => { envioAtual = null; });
  return envioAtual;
}

window.BoletaDB = {
  configurado: isCloudDbConfigured,
  fila: lerFila,
  enfileirar,
  sincronizar,
  buscarBoletas: fetchBoletasFromDatabase,
  buscarEquipes: fetchEquipesFromDatabase
};
window.addEventListener('online', () => sincronizar());
setInterval(() => sincronizar(), 60000);
sincronizar();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
