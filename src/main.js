import './style.css';

/**
 * Controle de Guias / Remessas
 * - Importa GUIAS (detalhado) e SADT (status)
 * - Cruza por Nº Guia
 * - Mostra TODOS os registros do SADT, mesmo sem remessa
 * - Recalcula total/pago/falta
 * - LocalStorage + JSON import/export
 */

const STORAGE_KEY = 'guias_modal_state_v7';

const els = {
  btnOpenGuias: document.getElementById('btnOpenGuias'),
  btnOpenSadt: document.getElementById('btnOpenSadt'),
  btnCloseModal: document.getElementById('btnCloseModal'),
  btnImport: document.getElementById('btnImport'),
  btnClearPaste: document.getElementById('btnClearPaste'),
  btnExport: document.getElementById('btnExport'),
  fileImport: document.getElementById('fileImport'),
  btnClear: document.getElementById('btnClear'),

  modal: document.getElementById('modal'),
  modalTitle: document.getElementById('modalTitle'),
  modalHint: document.getElementById('modalHint'),
  modalDiag: document.getElementById('modalDiag'),
  pasteArea: document.getElementById('pasteArea'),

  toast: document.getElementById('toast'),
  kpiTotal: document.getElementById('kpiTotal'),
  kpiPago: document.getElementById('kpiPago'),
  kpiFalta: document.getElementById('kpiFalta'),
  statusCounts: document.getElementById('statusCounts'),
  situacaoCounts: document.getElementById('situacaoCounts'),

  search: document.getElementById('search'),
  countGuias: document.getElementById('countGuias'),
  countSadt: document.getElementById('countSadt'),

  tblRemessasBody: document.querySelector('#tblRemessas tbody'),
  tblGuiasBody: document.querySelector('#tblGuias tbody'),
  tblSadtBody: document.querySelector('#tblSadt tbody'),
};

const state = {
  mode: 'guias', // 'guias' | 'sadt'
  guias: [], // {guia, remessa, nome, exame, valor, fonte, situacao, status}
  sadt: [],  // {guia, nome, situacao, status, remessa, lote}
};

// ---------- Utils

function showToast(msg) {
  els.toast.textContent = msg || '';
}

function stripDiacritics(str) {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function norm(str) {
  return stripDiacritics(String(str || '')).toLowerCase().trim();
}

function fmtBRL(v) {
  const n = Number(v || 0);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function parseBRL(s) {
  const m = String(s || '').match(/R\$\s*([\d\.]+,\d{2})/i);
  const raw = m ? m[1] : null;
  if (!raw) return null;
  const normalized = raw.replace(/\./g, '').replace(',', '.');
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function extractGuia(s) {
  // Nº Guia costuma ser 10 dígitos (mas aceita 8-12)
  const m = String(s || '').match(/\b\d{8,12}\b/);
  return m ? m[0] : '';
}

function extractRemessaLike(s) {
  // Remessa costuma ter 7 dígitos (ex.: 3752442). Aceita 6-8.
  const m = String(s || '').match(/\b\d{6,8}\b/);
  return m ? m[0] : '';
}

function splitSmart(line) {
  const t = String(line || '').trim();
  if (!t) return [];
  if (t.includes('\t')) {
    return t.split('\t').map(x => x.trim());
  }
  // Portal/relatório: tenta por 2+ espaços
  return t.split(/\s{2,}/g).map(x => x.trim()).filter(Boolean);
}

function isStatusFinal(s) {
  const v = norm(s);
  return v === 'pago' || v === 'em auditoria' || v === 'cancelada' || v === 'devolvida' || v === 'em análise' || v === 'em analise';
}

function emojiForStatus(status) {
  const s = norm(status);
  if (s === 'pago') return '🟢';
  if (s === 'em auditoria') return '🟡';
  // demais
  return '🔴';
}

function statusRank(status) {
  const s = norm(status);
  if (s === 'pago') return 3;
  if (s === 'em auditoria') return 2;
  if (!s) return 0;
  return 1;
}

function pickBestName(cells) {
  // pega o primeiro campo que parece nome (2+ palavras, letras, sem muitos dígitos)
  for (const c of cells) {
    const cc = String(c || '').trim();
    if (!cc) continue;
    if (/\d/.test(cc)) continue;
    if (norm(cc).includes('sadt')) continue;
    if (norm(cc).startsWith('guia ')) continue;
    if (cc.split(' ').length < 2) continue;
    if (cc.length < 10) continue;
    return cc;
  }
  return '';
}

function pickSituacao(cells) {
  const candidates = cells.filter(Boolean);
  for (let i = candidates.length - 1; i >= 0; i--) {
    const c = candidates[i];
    if (/\bGuia\b/i.test(c) || /Cancelad/i.test(c) || /Devolvid/i.test(c) || /edi\u00e7\u00e3o/i.test(c) || /cobran\u00e7a/i.test(c) || /anexada/i.test(c)) {
      return c;
    }
  }
  return '';
}

// ---------- Parsing

function parseSadtLine(line) {
  const cells = splitSmart(line);
  if (cells.length === 0) return null;

  // precisa ter pelo menos um número de guia
  const guia = extractGuia(cells[1] || cells[0] || '');
  if (!guia) return null;

  const nonEmpty = cells.filter(x => String(x).trim() !== '');
  let status = nonEmpty[nonEmpty.length - 1] || '';
  let situacao = nonEmpty[nonEmpty.length - 2] || '';

  if (!isStatusFinal(status)) {
    // se o "status" não for status final, assume que não tem status e o último é situação
    situacao = status;
    status = '';
  }

  // nome geralmente é a 4a coluna, mas pode variar
  const nome = (cells[3] && !/\d/.test(cells[3])) ? cells[3] : pickBestName(cells);

  // remessa / lote podem estar vazios - mas queremos registrar se existirem
  // remessa: tenta uma coluna que pareça (6-8 dígitos) e não seja guia
  let remessa = '';
  let lote = '';
  for (const c of cells) {
    const num = String(c || '').trim();
    if (!/^\d+$/.test(num)) continue;
    if (num === guia) continue;
    if (num.length >= 6 && num.length <= 8) {
      if (!remessa) remessa = num;
      else if (!lote && num !== remessa) lote = num;
    }
    if (num.length === 8 && !lote && num !== guia) {
      lote = num;
    }
  }

  return {
    guia,
    nome,
    situacao,
    status,
    remessa,
    lote,
  };
}

function parseGuiasLine(line) {
  const cells = splitSmart(line);
  if (cells.length === 0) return null;

  const guia = extractGuia(cells[0] || '');
  if (!guia) return null;

  // remessa costuma ser a 3ª coluna no export do portal
  let remessa = '';
  if (cells[2] && /^\d{6,8}$/.test(cells[2])) remessa = cells[2];
  if (!remessa) {
    for (const c of cells) {
      const num = String(c || '').trim();
      if (/^\d{6,8}$/.test(num) && num !== guia) {
        remessa = num;
        break;
      }
    }
  }

  // Nome costuma ser a 10ª coluna
  let nome = '';
  if (cells[9] && !/\d/.test(cells[9])) nome = cells[9];
  if (!nome) nome = pickBestName(cells);

  // Fonte (GEAP/CNEN)
  let fonte = '';
  for (const c of cells) {
    const up = String(c || '').trim().toUpperCase();
    if (up === 'GEAP' || up === 'CNEN') {
      fonte = up;
      break;
    }
  }

  // Situação: normalmente vem na 2ª coluna
  let situacao = '';
  if (cells[1] && /Guia/i.test(cells[1])) situacao = cells[1];
  if (!situacao) situacao = pickSituacao(cells);

  // Valor
  let valor = parseBRL(cells.join(' '));
  if (valor === null) valor = 0;

  // Exame/Descrição: tenta pegar um texto mais longo que não seja nome/situação
  let exame = '';
  const ignore = new Set([
    norm(nome),
    norm(situacao),
    'feminino',
    'masculino',
    'geap',
    'cnen',
  ]);
  const textCandidates = cells
    .map(c => String(c || '').trim())
    .filter(c => c && c.length >= 8 && !/^\d+[\d\/\-\.]*$/.test(c))
    .filter(c => !ignore.has(norm(c)))
    .filter(c => !/R\$\s*[\d\.]+,\d{2}/i.test(c));
  if (textCandidates.length) {
    // pega o mais longo
    exame = textCandidates.sort((a,b) => b.length - a.length)[0];
  }

  return {
    guia,
    remessa,
    nome,
    exame,
    valor,
    fonte,
    situacao,
    status: '',
  };
}

function splitRecordsIfSingleLine(text) {
  const t = String(text || '').trim();
  if (!t) return [];
  if (t.includes('\n')) return t.replace(/\r/g,'').split('\n');

  // Se veio tudo em uma linha, tenta quebrar toda vez que encontrar um "12 - SP / SADT" ou "GUIA" ou um guia de 10 dígitos seguido de TAB.
  // (mantém simples e seguro)
  const markers = [];
  const re = /(12\s*-\s*SP\s*\/\s*SADT|GUIA\s*-?|\b\d{8,12}\b)/gi;
  let m;
  while ((m = re.exec(t)) !== null) {
    markers.push(m.index);
  }
  if (markers.length <= 1) return [t];

  // corta por mudanças relevantes (evita cortar dentro de um mesmo registro tabulado)
  const parts = [];
  for (let i=0;i<markers.length;i++) {
    const start = markers[i];
    const end = markers[i+1] ?? t.length;
    const chunk = t.slice(start, end).trim();
    if (chunk) parts.push(chunk);
  }
  return parts;
}

// ---------- Import logic

function importGuias(text) {
  const lines = splitRecordsIfSingleLine(text).map(l => l.trim()).filter(Boolean);
  let parsed = [];
  for (const line of lines) {
    // ignora linhas de cabeçalho
    if (/N\u00ba\s*Guia/i.test(line) && /Operadora/i.test(line)) continue;
    // evita que SADT entre aqui
    if (/\/\s*SADT/i.test(line)) continue;
    const row = parseGuiasLine(line);
    if (row) parsed.push(row);
  }

  // Dedup por guia (mantém o último)
  const map = new Map();
  for (const r of parsed) map.set(r.guia, r);
  parsed = [...map.values()];

  state.guias = parsed;
  // Reaplica status do SADT se já houver
  applySadtToGuias();
  persist();
  render();

  return { count: parsed.length, lines: lines.length };
}

function importSadt(text) {
  const lines = splitRecordsIfSingleLine(text).map(l => l.trim()).filter(Boolean);
  const parsed = [];
  for (const line of lines) {
    if (!line) continue;
    // aceita linha do SADT mesmo sem a string SADT, desde que tenha guia e pareça tabela
    if (!/\d{8,12}/.test(line)) continue;
    const row = parseSadtLine(line);
    if (row) parsed.push(row);
  }

  state.sadt = parsed; // IMPORTANTE: mostrar TUDO que colar
  applySadtToGuias();
  persist();
  render();

  return { count: parsed.length, lines: lines.length };
}

function applySadtToGuias() {
  const map = new Map();
  for (const r of state.sadt) {
    const prev = map.get(r.guia);
    if (!prev) {
      map.set(r.guia, r);
      continue;
    }
    // escolhe por "rank" (pago > auditoria > outros) e, em empate, mantém o último colado
    if (statusRank(r.status) >= statusRank(prev.status)) {
      map.set(r.guia, r);
    }
  }

  for (const g of state.guias) {
    const s = map.get(g.guia);
    if (s) {
      g.status = s.status || g.status || '';
      // se gui as não tiver situação, usa do sadt
      if (!g.situacao && s.situacao) g.situacao = s.situacao;
    } else {
      g.status = g.status || '';
    }
  }
}

// ---------- Calculations

function calcTotals() {
  const total = state.guias.reduce((acc, g) => acc + (Number(g.valor) || 0), 0);
  const paidGuiaSet = new Set(
    state.sadt
      .filter(r => norm(r.status) === 'pago')
      .map(r => r.guia)
  );
  const pago = state.guias.reduce((acc, g) => acc + (paidGuiaSet.has(g.guia) ? (Number(g.valor) || 0) : 0), 0);
  const falta = total - pago;
  return { total, pago, falta };
}

function calcRemessas() {
  const paidGuiaSet = new Set(
    state.sadt
      .filter(r => norm(r.status) === 'pago')
      .map(r => r.guia)
  );

  const map = new Map();
  for (const g of state.guias) {
    const key = g.remessa || '(sem remessa)';
    const cur = map.get(key) || { remessa: key, total: 0, pago: 0, qtd: 0 };
    const v = Number(g.valor) || 0;
    cur.total += v;
    if (paidGuiaSet.has(g.guia)) cur.pago += v;
    cur.qtd += 1;
    map.set(key, cur);
  }

  const out = [...map.values()].map(r => ({ ...r, falta: r.total - r.pago }));
  // ordena: numérica quando possível
  out.sort((a, b) => {
    const na = Number(a.remessa);
    const nb = Number(b.remessa);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return String(a.remessa).localeCompare(String(b.remessa));
  });
  return out;
}

function countBy(list, getter) {
  const map = new Map();
  for (const item of list) {
    const k = getter(item);
    const key = String(k || '').trim() || '(vazio)';
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map.entries()].sort((a,b) => b[1] - a[1]);
}

function calcCounts() {
  // Status SADT (sempre baseado no que foi colado)
  const status = countBy(state.sadt, r => r.status || '(sem status)');

  // Situação: combina GUIAS + SADT (para aparecer mesmo quando não há remessa)
  const situacoes = [];
  for (const g of state.guias) situacoes.push(g.situacao || '(vazio)');
  for (const s of state.sadt) situacoes.push(s.situacao || '(vazio)');
  const situacao = countBy(situacoes, x => x);

  return { status, situacao };
}

// ---------- Render

function render() {
  renderKpis();
  renderCounts();
  renderRemessas();
  renderGuias();
  renderSadt();
}

function renderKpis() {
  const { total, pago, falta } = calcTotals();
  els.kpiTotal.textContent = fmtBRL(total);
  els.kpiPago.textContent = fmtBRL(pago);
  els.kpiFalta.textContent = fmtBRL(falta);
}

function renderCounts() {
  const { status, situacao } = calcCounts();

  els.statusCounts.innerHTML = '';
  for (const [k, v] of status) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = `${k}: ${v}`;
    els.statusCounts.appendChild(chip);
  }

  els.situacaoCounts.innerHTML = '';
  for (const [k, v] of situacao) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = `${k}: ${v}`;
    els.situacaoCounts.appendChild(chip);
  }
}

function renderRemessas() {
  const remessas = calcRemessas();
  els.tblRemessasBody.innerHTML = '';
  for (const r of remessas) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(r.remessa)}</td>
      <td class="num">${fmtBRL(r.total)}</td>
      <td class="num">${fmtBRL(r.pago)}</td>
      <td class="num">${fmtBRL(r.falta)}</td>
      <td class="num">${r.qtd}</td>
    `;
    els.tblRemessasBody.appendChild(tr);
  }
}

function renderGuias() {
  const q = norm(els.search.value);
  const list = state.guias.filter(g => {
    if (!q) return true;
    const blob = norm([g.guia, g.remessa, g.nome, g.exame, g.fonte, g.situacao, g.status].join(' | '));
    return blob.includes(q);
  });

  els.tblGuiasBody.innerHTML = '';
  els.countGuias.textContent = `${list.length} / ${state.guias.length}`;

  for (const g of list) {
    const statusText = g.status || '(sem status)';
    const emoji = emojiForStatus(g.status || '');

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(g.guia)}</td>
      <td>${escapeHtml(g.remessa || '')}</td>
      <td>${escapeHtml(g.nome || '')}</td>
      <td>${escapeHtml(g.exame || '')}</td>
      <td class="num">${fmtBRL(Number(g.valor) || 0)}</td>
      <td>${escapeHtml(g.fonte || '')}</td>
      <td>${escapeHtml(g.situacao || '')}</td>
      <td><span class="badge">${emoji} ${escapeHtml(statusText)}</span></td>
    `;
    els.tblGuiasBody.appendChild(tr);
  }
}

function renderSadt() {
  els.tblSadtBody.innerHTML = '';
  els.countSadt.textContent = `${state.sadt.length} linhas (SADT)`;

  for (const r of state.sadt) {
    const statusText = r.status || '(sem status)';
    const emoji = emojiForStatus(r.status || '');

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(r.guia)}</td>
      <td>${escapeHtml(r.nome || '')}</td>
      <td>${escapeHtml(r.situacao || '')}</td>
      <td><span class="badge">${emoji} ${escapeHtml(statusText)}</span></td>
      <td>${escapeHtml(r.remessa || '')}</td>
      <td>${escapeHtml(r.lote || '')}</td>
    `;
    els.tblSadtBody.appendChild(tr);
  }
}

function escapeHtml(s) {
  return String(s || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

// ---------- Persistence

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ guias: state.guias, sadt: state.sadt }));
  } catch {
    // ignore
  }
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.guias)) state.guias = parsed.guias;
    if (parsed && Array.isArray(parsed.sadt)) state.sadt = parsed.sadt;
    applySadtToGuias();
  } catch {
    // ignore
  }
}

// ---------- Modal

function openModal(mode) {
  state.mode = mode;
  els.modal.setAttribute('aria-hidden', 'false');
  els.modalTitle.textContent = mode === 'guias' ? 'Importar GUIAS (detalhado)' : 'Importar SADT (status)';
  els.modalHint.textContent = mode === 'guias'
    ? 'Cole linhas tabuladas (TAB/Excel) ou texto do portal contendo Nº Guia e Valor. Importa 1 ou milhares.'
    : 'Cole o relatório do SADT. IMPORTANTE: tudo que colar aparece na tabela SADT, mesmo sem remessa. Cruza por Nº Guia.';
  els.modalDiag.textContent = '';
  els.pasteArea.value = '';
  els.pasteArea.focus();
}

function closeModal() {
  els.modal.setAttribute('aria-hidden', 'true');
}

function runImport() {
  const text = els.pasteArea.value;
  const linesDetected = splitRecordsIfSingleLine(text).length;
  const diag = [];
  diag.push(`Linhas detectadas: ${linesDetected}`);

  try {
    if (state.mode === 'guias') {
      const res = importGuias(text);
      diag.push(`Importados (GUIAS): ${res.count}`);
      showToast(`GUIAS importadas: ${res.count} (linhas lidas: ${res.lines})`);
    } else {
      const res = importSadt(text);
      diag.push(`Importados (SADT): ${res.count}`);
      showToast(`SADT importado: ${res.count} (linhas lidas: ${res.lines})`);
    }
  } catch (err) {
    console.error(err);
    diag.push(`ERRO: ${String(err?.message || err)}`);
    showToast('Erro na importação. Veja o diagnóstico no modal.');
  }

  els.modalDiag.textContent = diag.join('\n');
}

// ---------- JSON export/import

function downloadJSON() {
  const payload = {
    exportedAt: new Date().toISOString(),
    guias: state.guias,
    sadt: state.sadt,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'guias-remessas.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function handleImportFile(file) {
  const text = await file.text();
  const parsed = JSON.parse(text);
  if (parsed && Array.isArray(parsed.guias)) state.guias = parsed.guias;
  if (parsed && Array.isArray(parsed.sadt)) state.sadt = parsed.sadt;
  applySadtToGuias();
  persist();
  render();
  showToast('JSON importado com sucesso.');
}

function clearAll() {
  state.guias = [];
  state.sadt = [];
  persist();
  render();
  showToast('Zerado.');
}

// ---------- Events

els.btnOpenGuias.addEventListener('click', () => openModal('guias'));
els.btnOpenSadt.addEventListener('click', () => openModal('sadt'));
els.btnCloseModal.addEventListener('click', closeModal);

els.modal.addEventListener('click', (e) => {
  if (e.target === els.modal) closeModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

els.btnClearPaste.addEventListener('click', () => {
  els.pasteArea.value = '';
  els.modalDiag.textContent = '';
  els.pasteArea.focus();
});

els.btnImport.addEventListener('click', runImport);

els.search.addEventListener('input', () => renderGuias());

els.btnExport.addEventListener('click', downloadJSON);

els.fileImport.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    await handleImportFile(file);
  } catch (err) {
    console.error(err);
    showToast('Falha ao importar JSON.');
  } finally {
    e.target.value = '';
  }
});

els.btnClear.addEventListener('click', clearAll);

// ---------- Init

load();
render();
showToast('Pronto. Importar GUIAS e/ou SADT para cruzar status.');
