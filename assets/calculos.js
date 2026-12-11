// Cálculos do painel de arrecadação: calendário de dias úteis, agregação das linhas dos arquivos e as tabelas de cada aba.
// Roda no navegador (worker e página) e no Node (testes). Não depende de nada além de regras.js.
(function (raiz, fabrica) {
  const noNode = typeof module === "object" && module.exports;
  const calc = fabrica(noNode ? require("./regras.js") : raiz.REGRAS);
  if (noNode) module.exports = calc;
  else raiz.CALC = calc;
})(typeof self !== "undefined" ? self : this, function (R) {
  const MAX_DIA = 23;                                   // maior nº de dias úteis num mês
  const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

  // ---------- texto, números e datas ----------
  function chave(t) {
    return String(t == null ? "" : t).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }
  function numeroBR(t) {                                // "1.398,69" → 1398.69; "-50,66" → -50.66
    if (typeof t === "number") return t;
    let s = String(t == null ? "" : t).trim().replace(/^R\$\s*/i, "").replace(/\s/g, "");
    if (!s) return NaN;
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    return Number(s);
  }
  function dataISO(t) {                                 // "02/10/2026 02:09" ou "2026-10-02" → "2026-10-02"; inválida → ""
    if (t instanceof Date) return isNaN(t) ? "" : new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    let s = String(t == null ? "" : t).trim();
    if (s.charCodeAt(0) === 34) s = s.replace(/^"|"$/g, "").trim();     // "10/10/2026" entre aspas
    let m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/.exec(s);
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(s);       // ano/mês/dia: 2026-10-02, 2026/03/01 (faturamento)
    if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2})(?!\d)/.exec(s);           // ano com 2 dígitos: 10/10/26
    return m ? `20${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
  }
  // Linha de CSV com ";" — campos entre aspas (com ";" ou aspas dobradas dentro) também
  function separaCsv(linha) {
    if (linha.indexOf('"') < 0) return linha.split(";");
    const out = [];
    let campo = "", aspas = false;
    for (let i = 0; i < linha.length; i++) {
      const ch = linha[i];
      if (aspas) {
        if (ch === '"') { if (linha[i + 1] === '"') { campo += '"'; i++; } else aspas = false; }
        else campo += ch;
      } else if (ch === '"') aspas = true;
      else if (ch === ";") { out.push(campo); campo = ""; }
      else campo += ch;
    }
    out.push(campo);
    return out;
  }
  function ligacao(t) {                                 // "0100000001" e 100000001 viram a mesma chave
    const s = String(t == null ? "" : t).trim();
    return /^\d+(\.0+)?$/.test(s) ? String(parseInt(s, 10)) : s;
  }
  // "set/26", "setembro/2026", "09/2026", "01/09/2026" ou Date → "2026-09" ("" se não reconhecer)
  function refDeTexto(v) {
    if (v instanceof Date) return dataISO(v).slice(0, 7);
    const s = String(v == null ? "" : v).trim();
    const iso = dataISO(s);
    if (iso) return iso.slice(0, 7);
    let m = /^(\d{4})-(\d{2})$/.exec(s);                    // já no formato "AAAA-MM"
    if (m && +m[2] >= 1 && +m[2] <= 12) return s;
    m = /^(\d{1,2})\/(\d{4})$/.exec(s);
    if (m && +m[1] >= 1 && +m[1] <= 12) return `${m[2]}-${m[1].padStart(2, "0")}`;
    m = /^([A-Za-zçÇ]{3})[A-Za-zçÇ]*[\/\-\s.]*(\d{2}|\d{4})$/.exec(s);
    if (m) {
      const i = MESES_CURTOS.indexOf(chave(m[1]).toLowerCase().slice(0, 3));
      if (i >= 0) return `${m[2].length === 2 ? "20" + m[2] : m[2]}-${String(i + 1).padStart(2, "0")}`;
    }
    return "";
  }
  const vencNum = (iso) => (iso ? +iso.replace(/-/g, "") : 0);   // "2026-10-10" → 20261010
  // Texto com acento quebrado (UTF-8 lido como Windows-1252, ex.: "CORREÃ‡ÃƒO") → "CORREÇÃO"
  function consertaAcento(t) {
    const s = String(t == null ? "" : t);
    if (!/[ÃÂ]/.test(s)) return s;
    try {
      const bytes = Uint8Array.from(s, (ch) => { const c = ch.charCodeAt(0); return c < 256 ? c : (CP1252_INV[c] || 63); });
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (e) { return s; }
  }
  const CP1252_INV = { 0x20ac: 0x80, 0x201a: 0x82, 0x192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x2c6: 0x88, 0x2030: 0x89,
    0x160: 0x8a, 0x2039: 0x8b, 0x152: 0x8c, 0x17d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96,
    0x2014: 0x97, 0x2dc: 0x98, 0x2122: 0x99, 0x161: 0x9a, 0x203a: 0x9b, 0x153: 0x9c, 0x17e: 0x9e, 0x178: 0x9f };
  function rotuloMes(mes) {                             // "2026-10" → "out/2026"
    if (!mes) return "(sem data)";
    return `${MESES_CURTOS[+mes.slice(5, 7) - 1]}/${mes.slice(0, 4)}`;
  }
  function mesAnterior(mes, n = 1) {                    // n negativo: meses depois
    let a = +mes.slice(0, 4), m = +mes.slice(5, 7) - n;
    while (m < 1) { m += 12; a--; }
    while (m > 12) { m -= 12; a++; }
    return `${a}-${String(m).padStart(2, "0")}`;
  }

  // Linha do orçado que é a arrecadação: "ARRECADAÇÃO CRÉDITO", "(+) Arrecadação", "05.01. Arrecadação"
  function ehLinhaArrecadacao(rubrica) {
    const k = chave(String(rubrica == null ? "" : rubrica).replace(/^\s*[\d.]+\s*/, "").replace(/^\s*\([+\-=]\)\s*/, ""));
    return k === "ARRECADACAO" || k === "ARRECADACAOCREDITO";
  }
  // Nome da planilha de orçado → ordem (RF3T25 < RF01T26 < RF02T26): ano e nº da revisão
  function ordemOrcado(nome) {
    const m = /RF\s*0*(\d+)\s*T\s*(\d{2})/i.exec(nome || "");
    return m ? (2000 + +m[2]) * 100 + +m[1] : 0;
  }

  // ---------- calendário: ordem do dia útil (0 = fim de semana ou feriado) ----------
  const cacheCal = {};
  function calendario(mes) {
    if (cacheCal[mes]) return cacheCal[mes];
    const a = +mes.slice(0, 4), m = +mes.slice(5, 7), fer = R.feriados(a);
    const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    const dias = [], ordem = {}, dataDoDia = [null];
    let n = 0;
    for (let d = 1; d <= ultimo; d++) {
      const data = `${mes}-${String(d).padStart(2, "0")}`, sem = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
      const util = sem >= 1 && sem <= 5 && !fer.has(data);
      const o = util ? ++n : 0;
      dias.push({ data, dia: d, semana: sem, ordem: o, feriado: fer.has(data) });
      ordem[data] = o;
      if (o) dataDoDia[o] = data;
    }
    return (cacheCal[mes] = { mes, dias, ordem, uteis: n, naoUteis: ultimo - n, dataDoDia });
  }
  function rotuloDia(data) {                            // "2026-10-05" → "5, seg"
    const d = new Date(data + "T12:00:00Z");
    return `${d.getUTCDate()}, ${DIAS_SEMANA[d.getUTCDay()]}`;
  }

  // ---------- classificação de zona, subcategoria ----------
  const ZONAS_POR_CHAVE = {}, SUB_POR_CHAVE = {};
  for (const [z, v] of Object.entries(R.ZONAS)) { ZONAS_POR_CHAVE[chave(z)] = v; ZONAS_POR_CHAVE[chave(v[0])] = v; }
  for (const [u, v] of Object.entries(R.SUBCATEGORIAS)) SUB_POR_CHAVE[chave(u)] = v;
  function zonaInfo(zona) {                             // → [cidade, SUP]
    const v = R.ZONAS[zona] || ZONAS_POR_CHAVE[chave(zona)] || ZONAS_POR_CHAVE[chave(String(zona).replace(/^\s*\d+\s*-\s*/, ""))];
    if (v) return v;
    const cidade = String(zona || "").replace(/^\s*\d+\s*-\s*/, "").trim() || "(sem zona)";
    return [cidade, R.SEM_SUP];
  }
  function subInfo(util) {                              // → [Subcategoria, detalhe]
    return R.SUBCATEGORIAS[util] || SUB_POR_CHAVE[chave(util)] || [R.SEM_CLASSIFICACAO, util ? String(util).trim() : R.SEM_CLASSIFICACAO];
  }

  // ---------- agregação das linhas dos arquivos ----------
  // Pensado para pastas de vários GB: nada guarda texto por linha. A ligação vira número; cada combinação
  // (zona, subcategoria, perfil) vira um índice; as chaves são números e o que um arquivo exporta são listas tipadas.
  //  - V: somas por mês × dia útil × combinação × mês de vencimento (valor, contas, linhas)
  //  - L: por mês, os dias úteis em que cada ligação pagou (máscara de bits), para contar clientes distintos
  const SEP = "\u0001";
  // COMBOS_ARQ: combinações num arquivo; DIAS_L: posições de dia útil (0..23) na chave ligação × combinação × dia
  const MAX_COMBOS = 65536, MAX_VENC = 1024, LIG_HASH = 1e10, COMBOS_ARQ = 16384, DIAS_L = 24, VALOR_COM_NOME = 200;
  function chaveLig(t) {                                 // ligação → número (as que não são números: hash, acima de 1e10)
    if (typeof t === "number" && Number.isInteger(t) && t >= 0 && t < LIG_HASH) return t;
    const s = String(t == null ? "" : t).trim();
    if (/^\d{1,11}(\.0+)?$/.test(s)) { const n = parseInt(s, 10); if (n < LIG_HASH) return n; }
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    return LIG_HASH + h;
  }
  function vencIdx(mes) {                                // "AAAA-MM" → 1..1023 (0 = sem vencimento ou fora da faixa)
    if (!mes) return 0;
    const i = (+mes.slice(0, 4) - 1990) * 12 + +mes.slice(5, 7);
    return i > 0 && i < MAX_VENC ? i : 0;
  }
  function mesDoVenc(i) {
    if (!i) return "";
    return `${1990 + Math.floor((i - 1) / 12)}-${String(((i - 1) % 12) + 1).padStart(2, "0")}`;
  }

  class LeituraArquivo {
    constructor(perfis, cadastro, perfisAtu) {
      this.perfis = perfis || null;                    // Map "ligação|contrato" → perfil (CLUSTER SALDO): o congelado (set/2026)
      this.perfisAtu = perfisAtu || null;              // o perfil atualizado (planilha com ATUALIZADO no nome), se houver
      // Map ligação → superintendência do cadastro (já no nome do painel); null = sem planilha de cadastro: SUP pela cidade
      this.cadastro = cadastro || null;
      this.idxCk = new Map();
      this.cks = [];
      this.meses = new Map();
      this.descartadas = { semCredito: 0, semValor: 0 };
      this.ultimaAtualizacao = "";
      this.nomes = new Map();                          // ligação → nome do cliente (só de quem tem pagamento ≥ R$ 200: aba Análise)
      this.supDaZona = new Map();
      // ligação → o que o cadastro dizia dela (só as consultadas, das cidades em que a SUP vem do cadastro): guardado junto no
      // cache, que continua valendo enquanto o cadastro disser o mesmo dessas ligações (mesmo trocando o arquivo de cadastro)
      this.consultas = new Map();
    }
    // r: { lig, contrato, vencimento, credito, valor, util, zona, tipo, atualizacao, cliente } — texto como vem do arquivo
    adiciona(r) {
      const credito = dataISO(r.credito);
      if (!credito) { this.descartadas.semCredito++; return; }
      const valor = numeroBR(r.valor);
      if (!isFinite(valor)) { this.descartadas.semValor++; return; }
      const mes = credito.slice(0, 7), ordem = calendario(mes).ordem[credito];
      let M = this.meses.get(mes);
      if (!M) { M = { V: new Map(), L: new Map(), N: new Map(), P: new Map(), ultimoCredito: "", linhas: 0 }; this.meses.set(mes, M); }
      M.linhas++;
      if (credito > M.ultimoCredito) M.ultimoCredito = credito;
      const kp = ligacao(r.lig) + "|" + ligacao(r.contrato);
      const perfil = this.perfis ? (this.perfis.get(kp) || R.SEM_PERFIL) : R.SEM_PERFIL;
      const perfilAtu = this.perfisAtu ? (this.perfisAtu.get(kp) || R.SEM_PERFIL) : "";   // "" = sem perfil atualizado na pasta
      // "" = pela cidade: sem cadastro, ou cidade do Interior (R.SUPS_PELA_CIDADE: o cadastro não vale), ou o cadastro diz
      // Interior numa cidade de fora; nas outras, a do cadastro, e fora dele "Sem SUP"
      const zona = String(r.zona || "").trim();
      let sup = this.supDaZona.get(zona);
      if (sup === undefined) { sup = zonaInfo(zona)[1]; this.supDaZona.set(zona, sup); }
      let supCad = "";
      if (this.cadastro && R.supPeloCadastro(sup)) {
        const l = ligacao(r.lig), s = this.cadastro.get(l);
        if (!this.consultas.has(l)) this.consultas.set(l, s || "");
        supCad = !s ? R.SEM_SUP : R.SUPS_PELA_CIDADE.includes(s) ? "" : s;
      }
      const ck = zona + SEP + String(r.util || "").trim() + SEP + perfil + SEP + supCad + SEP + perfilAtu;
      let c = this.idxCk.get(ck);
      if (c === undefined) {
        c = this.cks.length;
        if (c >= COMBOS_ARQ) throw new Error("combinações de zona × subcategoria × perfil demais num arquivo");
        this.cks.push(ck); this.idxCk.set(ck, c);
      }
      const kv = (ordem * MAX_COMBOS + c) * MAX_VENC + vencIdx(dataISO(r.vencimento).slice(0, 7));
      let a = M.V.get(kv);
      if (!a) { a = [0, 0, 0]; M.V.set(kv, a); }
      a[0] += valor;
      if (R.TIPOS_CONTA.includes(String(r.tipo || "").trim())) a[1]++;
      a[2]++;
      // valor de cada ligação × combinação × dia útil (dá os dias em que pagou e os rankings da aba Análise)
      const lig = chaveLig(r.lig), kl = (lig * COMBOS_ARQ + c) * DIAS_L + ordem;
      M.L.set(kl, (M.L.get(kl) || 0) + valor);
      if (R.TIPOS_CONTA.includes(String(r.tipo || "").trim())) M.N.set(kl, (M.N.get(kl) || 0) + 1);   // contas pagas (base por matrícula)
      if (valor >= VALOR_COM_NOME && r.cliente && !this.nomes.has(lig)) this.nomes.set(lig, String(r.cliente).trim().split("").join(""));   // split/join: cópia solta da linha
      // pagamentos do Interior (onde há faturamento) por ligação + vencimento + tipo: base do cruzamento com a fatura
      if (sup === "INTERIOR") {
        const t = String(r.tipo || "").trim(), tipo = t.startsWith("1-") ? 1 : t.startsWith("2-") ? 2 : t.startsWith("3-") ? 3 : 0;
        const kp = lig + "|" + vencNum(dataISO(r.vencimento)) + "|" + tipo;
        M.P.set(kp, (M.P.get(kp) || 0) + valor);
      }
      if (r.atualizacao) {
        const at = String(r.atualizacao).trim(), comp = dataISO(at) + at.slice(10);
        if (comp > this.ultimaAtualizacao) this.ultimaAtualizacao = comp;
      }
    }
    exporta() {
      const meses = {};
      for (const [mes, M] of this.meses) {
        const n = M.V.size, V = { k: new Float64Array(n), valor: new Float64Array(n), contas: new Uint32Array(n), linhas: new Uint32Array(n) };
        let i = 0;
        for (const [k, a] of M.V) { V.k[i] = k; V.valor[i] = a[0]; V.contas[i] = a[1]; V.linhas[i] = a[2]; i++; }
        const L = { k: new Float64Array(M.L.size), d: new Uint8Array(M.L.size), v: new Float32Array(M.L.size), n: new Uint16Array(M.L.size) };
        i = 0;
        for (const [k, v] of M.L) { const d = k % DIAS_L; L.k[i] = (k - d) / DIAS_L; L.d[i] = d; L.v[i] = v; L.n[i] = Math.min(65535, M.N.get(k) || 0); i++; }
        const P = { lig: new Float64Array(M.P.size), venc: new Int32Array(M.P.size), tipo: new Uint8Array(M.P.size), v: new Float64Array(M.P.size) };
        i = 0;
        for (const [k, v] of M.P) { const [l, vc, t] = k.split("|"); P.lig[i] = +l; P.venc[i] = +vc; P.tipo[i] = +t; P.v[i] = v; i++; }
        meses[mes] = { V, L, P, ultimoCredito: M.ultimoCredito, linhas: M.linhas };
      }
      const vals = [...new Set(this.consultas.values())];
      return { combos: this.cks.slice(), meses, descartadas: this.descartadas, ultimaAtualizacao: this.ultimaAtualizacao,
        // consultas ao cadastro (null = lido sem cadastro): ligações num texto só, e o índice do valor de cada uma
        cad: this.cadastro ? { ligs: [...this.consultas.keys()].join(SEP), i: Uint16Array.from(this.consultas.values(), (v) => vals.indexOf(v)), vals } : null,
        // nomes em forma compacta: as ligações numa lista de números e os nomes num texto só
        nomes: { lig: Float64Array.from(this.nomes.keys()), txt: [...this.nomes.values()].join(SEP) } };
    }
  }

  // Junta o que os arquivos exportaram e monta as tabelas compactas que a página usa (colunas tipadas).
  // O cache de um arquivo de arrecadação ainda vale com este cadastro? (as ligações consultadas dizem o mesmo)
  function cadastroConfere(exp, cadastro) {
    const tem = !!(cadastro && cadastro.size);
    if (!exp.cad) return !tem;
    if (!tem) return false;
    const ligs = exp.cad.ligs ? exp.cad.ligs.split(SEP) : [];
    for (let i = 0; i < ligs.length; i++) if ((cadastro.get(ligs[i]) || "") !== exp.cad.vals[exp.cad.i[i]]) return false;
    return true;
  }
  class Agregador {
    constructor(opcoes = {}) {
      this.perfis = opcoes.perfis || null;
      this.combos = [];
      this.idxCombo = new Map();
      this.meses = new Map();
      this.descartadas = { semCredito: 0, semValor: 0 };
      this.zonasSemSup = new Map();
      this.subSemClasse = new Map();
      this.linhas = 0;
      this.ultimaAtualizacao = "";
      this.parcial = null;
      this.nomes = new Map();
    }
    combo(ck) {
      let i = this.idxCombo.get(ck);
      if (i !== undefined) return i;
      const [zona, util, perfil, supCad, perfilAtu] = ck.split(SEP);
      const [cidade, supZona] = zonaInfo(zona), [grupo, detalhe] = subInfo(util), sup = supCad || supZona;   // cadastro, senão a cidade
      if (!supCad && supZona === R.SEM_SUP) this.zonasSemSup.set(zona, 1);
      if (grupo === R.SEM_CLASSIFICACAO) this.subSemClasse.set(util, 1);
      i = this.combos.length;
      if (i >= MAX_COMBOS) throw new Error("combinações de zona × subcategoria × perfil demais");
      // perfil = o que as telas usam; perfilCong / perfilAtu = os dois arquivos (a página troca entre eles sem reler a pasta)
      this.combos.push({ zona, cidade, sup, util, grupo, detalhe, perfil, perfilCong: perfil, perfilAtu: perfilAtu || null });
      this.idxCombo.set(ck, i);
      return i;
    }
    // aceitaMes(mes) = false pula o mês (ex.: mês que vem do arquivo diário). Devolve { linhas usadas, puladas, meses }.
    // As listas L não são copiadas aqui: ficam referenciadas e só são juntadas no resultado, um mês por vez.
    junta(exp, aceitaMes) {
      let usadas = 0, puladas = 0;
      const meses = [], mapa = Int32Array.from(exp.combos, (ck) => this.combo(ck));
      for (const [mes, X] of Object.entries(exp.meses)) {
        if (aceitaMes && !aceitaMes(mes)) { puladas += X.linhas; continue; }
        meses.push(mes);
        usadas += X.linhas;
        let M = this.meses.get(mes);
        if (!M) { M = { V: new Map(), partes: [], pags: [], ultimoCredito: "" }; this.meses.set(mes, M); }
        if (X.ultimoCredito > M.ultimoCredito) M.ultimoCredito = X.ultimoCredito;
        const V = X.V;
        for (let i = 0; i < V.k.length; i++) {
          const k = V.k[i], vi = k % MAX_VENC, t = (k - vi) / MAX_VENC, c = t % MAX_COMBOS, ordem = (t - c) / MAX_COMBOS;
          const nk = (ordem * MAX_COMBOS + mapa[c]) * MAX_VENC + vi;
          const a = M.V.get(nk);
          if (a) { a[0] += V.valor[i]; a[1] += V.contas[i]; a[2] += V.linhas[i]; } else M.V.set(nk, [V.valor[i], V.contas[i], V.linhas[i]]);
        }
        M.partes.push({ L: X.L, mapa });
        if (X.P) M.pags.push(X.P);
      }
      this.linhas += usadas;
      this.descartadas.semCredito += exp.descartadas.semCredito;
      this.descartadas.semValor += exp.descartadas.semValor;
      if (exp.ultimaAtualizacao > this.ultimaAtualizacao) this.ultimaAtualizacao = exp.ultimaAtualizacao;
      if (exp.nomes && exp.nomes.lig.length) {
        const txt = exp.nomes.txt.split(SEP);
        exp.nomes.lig.forEach((lig, i) => { if (!this.nomes.has(lig)) this.nomes.set(lig, txt[i]); });
      }
      return { linhas: usadas, puladas, meses: meses.sort() };
    }
    adiciona(r) {                                      // atalho (testes): linha a linha, como um arquivo só
      if (!this.parcial) this.parcial = new LeituraArquivo(this.perfis);
      this.parcial.adiciona(r);
    }
    // descontos: Map mês → Map ligação → valor do desconto (positivo). O desconto de cada ligação entra no mês da
    // REFERENCIA e só para ligações que pagaram no mês (como no BI), na combinação e no 1º dia útil em que pagou.
    // economias: Map chaveLig → nº de economias (TOTAL_ECO do cadastro); sem ele, eco = 0 e semEco conta as ligações
    resultado(descontos, economias) {
      if (this.parcial) { this.junta(this.parcial.exporta()); this.parcial = null; }
      const meses = [...this.meses.keys()].sort();
      const VD = colunas(["mi", "d", "c", "valor", "contas"]), VE = colunas(["mi", "d", "c", "v", "valor"]);
      const CF = colunas(["mi", "ini", "len", "n", "desc", "eco"]), SE = colunas(["c", "m"]);
      const descontoSemPagamento = {}, ultimoCredito = {}, ecoInfo = { com: [], sem: [] }, entradas = [], descPorLig = [], pagamentos = [];
      meses.forEach((mes, mi) => {
        const M = this.meses.get(mes);
        ultimoCredito[mes] = M.ultimoCredito;
        const semVenc = new Map();
        for (const [k, a] of M.V) {
          const vi = k % MAX_VENC, t = (k - vi) / MAX_VENC, c = t % MAX_COMBOS, d = (t - c) / MAX_COMBOS;
          VE.add(mi, d, c, vi, a[0]);
          const s = semVenc.get(t);
          if (s) { s[0] += a[0]; s[1] += a[1]; } else semVenc.set(t, [a[0], a[1]]);
        }
        for (const [t, a] of semVenc) { const c = t % MAX_COMBOS; VD.add(mi, (t - c) / MAX_COMBOS, c, a[0], a[1]); }
        M.V = null;
        // dias em que cada (ligação, combinação) pagou: junta as partes do mês (arquivos R1, R4…)
        const L = new Map();
        for (const { L: P, mapa } of M.partes) for (let i = 0; i < P.k.length; i++) {
          const cl = P.k[i] % COMBOS_ARQ, lig = (P.k[i] - cl) / COMBOS_ARQ, nk = lig * MAX_COMBOS + mapa[cl];
          L.set(nk, (L.get(nk) || 0) | (1 << P.d[i]));
        }
        entradas[mi] = M.partes;                       // aba Análise: as próprias listas dos arquivos (sem cópia)
        pagamentos[mi] = M.pags;                       // cruzamento com o faturamento (Interior, por ligação + vencimento)
        M.partes = null;
        const dm = new Map();
        if (descontos && descontos.get(mes)) for (const [lig, v] of descontos.get(mes)) { const k = chaveLig(lig); dm.set(k, (dm.get(k) || 0) + v); }
        const descMes = new Map(dm);
        // Cliente distinto é a LIGAÇÃO (como o DISTINCTCOUNT do BI), mesmo que ela apareça em mais de uma combinação
        // (ex.: contas com contratos de perfis diferentes). Cada ligação vira uma "assinatura": a lista de
        // (combinação, dias em que pagou). Ligações com a mesma assinatura são somadas numa linha.
        const chaves = Float64Array.from(L.keys()).sort();
        let nEco = 0, nSem = 0;
        const sigs = new Map();                        // chave da assinatura → { ent: [[c, máscara]], n, desc }
        for (let a = 0; a < chaves.length;) {
          const lig = Math.floor(chaves[a] / MAX_COMBOS);
          let b = a;
          while (b < chaves.length && Math.floor(chaves[b] / MAX_COMBOS) === lig) b++;
          const ent = [];
          for (let x = a; x < b; x++) ent.push([chaves[x] - lig * MAX_COMBOS, L.get(chaves[x])]);
          if (ent.length > 1) ent.sort((e1, e2) => primeiroDia(e1[1]) - primeiroDia(e2[1]) || e1[0] - e2[0]);
          const k = ent.length === 1 ? ent[0][0] * DIAS_MASK + ent[0][1] : ent.map((e) => e[0] + ":" + e[1]).join(",");
          let sg = sigs.get(k);
          if (!sg) { sg = { ent, n: 0, desc: 0, eco: 0 }; sigs.set(k, sg); }
          sg.n++;
          const eco = economias && economias.size ? economias.get(lig) : undefined;
          if (eco !== undefined) { sg.eco += eco; nEco++; } else nSem++;
          const d = dm.get(lig);
          if (d) { sg.desc += d; dm.delete(lig); }
          a = b;
        }
        ecoInfo.com[mi] = nEco; ecoInfo.sem[mi] = nSem;
        descPorLig[mi] = descMes;
        let semPag = 0;
        for (const v of dm.values()) semPag += v;
        if (semPag) descontoSemPagamento[mes] = semPag;
        for (const sg of sigs.values()) {
          CF.add(mi, SE.tam(), sg.ent.length, sg.n, sg.desc, sg.eco);
          for (const [c, m] of sg.ent) SE.add(c, m);
        }
      });
      this.meses = new Map();
      return {
        meses, combos: this.combos, VD: VD.fim(TIPOS_VD), VE: VE.fim(TIPOS_VE), CF: CF.fim(TIPOS_CF), SE: SE.fim(TIPOS_SE),
        descontoSemPagamento, ultimoCredito, ecoInfo,
        linhas: this.linhas, descartadas: this.descartadas, ultimaAtualizacao: this.ultimaAtualizacao,
        zonasSemSup: [...this.zonasSemSup.keys()], subSemClasse: [...this.subSemClasse.keys()],
        // fica no worker (não vai para a página): base dos rankings por ligação da aba Análise
        analise: { entradas, descontos: descPorLig, nomes: this.nomes, pagamentos },
      };
    }
  }
  const TIPOS_VD = { mi: Uint8Array, d: Uint8Array, c: Uint16Array, valor: Float64Array, contas: Float64Array };
  const TIPOS_VE = { mi: Uint8Array, d: Uint8Array, c: Uint16Array, v: Uint16Array, valor: Float64Array };
  // CF: por mês × assinatura (SE[ini .. ini+len-1] = combinações e dias em que a ligação pagou): nº de ligações e o desconto delas
  const TIPOS_CF = { mi: Uint8Array, ini: Uint32Array, len: Uint16Array, n: Uint32Array, desc: Float64Array, eco: Float64Array };
  const TIPOS_SE = { c: Uint16Array, m: Uint32Array };
  const primeiroDia = (mask) => { for (let d = 1; d <= MAX_DIA; d++) if (mask & (1 << d)) return d; return 99; };
  const DIAS_MASK = 2 ** 24;
  function colunas(nomes) {                              // tabela por colunas: add(...valores) e fim(tipos) → { tam, coluna: TypedArray }
    const cols = nomes.map(() => []);
    return {
      add(...v) { for (let i = 0; i < cols.length; i++) cols[i].push(v[i]); },
      tam() { return cols[0].length; },
      fim(tipos) {
        const t = { tam: cols[0].length };
        nomes.forEach((nome, i) => { t[nome] = tipos[nome].from(cols[i]); cols[i] = null; });
        return t;
      },
    };
  }
  // buffers das tabelas, para o worker transferir sem copiar
  function buffers(dados) {
    const out = [];
    for (const t of [dados.VD, dados.VE, dados.CF, dados.SE]) for (const v of Object.values(t)) if (ArrayBuffer.isView(v)) out.push(v.buffer);
    return out;
  }

  // Superintendência (pela cidade) com mais valor num arquivo exportado: diz de qual base é o arquivo (Interior/Lagos ou
  // Leste), para que o arquivo diário de uma base só substitua os acumulados da mesma base.
  function supPrincipal(exp) {
    const zonaDe = exp.combos.map((ck) => zonaInfo(ck.split(SEP)[0])[1]), soma = new Map();
    for (const X of Object.values(exp.meses)) {
      const V = X.V;
      for (let i = 0; i < V.k.length; i++) {
        const k = V.k[i], vi = k % MAX_VENC, c = ((k - vi) / MAX_VENC) % MAX_COMBOS, s = zonaDe[c];
        soma.set(s, (soma.get(s) || 0) + Math.abs(V.valor[i]));
      }
    }
    let melhor = "", max = -1;
    for (const [s, v] of soma) if (v > max) { max = v; melhor = s; }
    return melhor;
  }

  // ---------- consultas (página) ----------
  // dados = resultado(); filtro = { sup, cidade, grupo } ("" = todos)
  // cada filtro: um valor, uma lista de valores (filtros de vários itens do cabeçalho) ou vazio = todos
  const passaFiltro = (f, v) => (Array.isArray(f) ? !f.length || f.includes(v) : !f || f === v);
  function marcaCombos(dados, filtro = {}) {
    const f = new Uint8Array(dados.combos.length);
    dados.combos.forEach((c, i) => {
      f[i] = passaFiltro(filtro.sup, c.sup) && passaFiltro(filtro.cidade, c.cidade) && passaFiltro(filtro.grupo, c.grupo) ? 1 : 0;
    });
    return f;
  }
  // Seleção de dias úteis = máscara de bits (bit d = dia útil d; bit 0 = fins de semana e feriados do mês inteiro),
  // igual ao filtro de dias úteis do BI: só os dias marcados entram, em todos os meses comparados.
  const mascaraAte = (N, incl0 = false) => { let m = incl0 ? 1 : 0; for (let d = 1; d <= N; d++) m |= 1 << d; return m >>> 0; };
  const diasDaMascara = (sel) => { const out = []; for (let d = 0; d <= MAX_DIA; d++) if (sel & (1 << d)) out.push(d); return out; };
  const noCorte = (d, sel) => (sel & (1 << d)) !== 0;
  // Fechamento: com o último dia útil do mês escolhido (uteis) marcado, entram também os dias úteis seguintes (até o 23º)
  // dos outros meses comparados, que podem ter mais dias úteis. Os botões 22 e 23 marcados à mão também valem.
  function estendeSel(sel, uteis) {
    if (!uteis || !(sel & (1 << uteis))) return sel >>> 0;
    let m = sel;
    for (let d = uteis + 1; d <= MAX_DIA; d++) m |= 1 << d;
    return m >>> 0;
  }
  const flagsMeses = (dados, mesesIdx) => { const q = new Uint8Array(dados.meses.length + 1); mesesIdx.forEach((m) => { if (m >= 0) q[m] = 1; }); return q; };

  // Por dia útil (0..23) de um mês: valor (sem desconto), contas, clientes distintos no dia
  function serieDoMes(dados, mi, marcas) {
    const s = { valor: new Float64Array(MAX_DIA + 1), contas: new Float64Array(MAX_DIA + 1), clientes: new Float64Array(MAX_DIA + 1) };
    const V = dados.VD, F = dados.CF, S = dados.SE;
    for (let i = 0; i < V.tam; i++) if (V.mi[i] === mi && marcas[V.c[i]]) { s.valor[V.d[i]] += V.valor[i]; s.contas[V.d[i]] += V.contas[i]; }
    for (let i = 0; i < F.tam; i++) {
      if (F.mi[i] !== mi) continue;
      let u = 0;                                       // dias em que a ligação pagou em alguma combinação do filtro
      for (let e = F.ini[i]; e < F.ini[i] + F.len[i]; e++) if (marcas[S.c[e]]) u |= S.m[e];
      for (let d = 0; u && d <= MAX_DIA; d++) if (u & (1 << d)) s.clientes[d] += F.n[i];
    }
    return s;
  }

  // Tabela por grupo × mês até o dia útil N: Map rótulo → Map mi → {valor, desconto, contas, clientes}
  // `grupoDe(combo)` dá o rótulo da linha (ex.: c => c.cidade). O desconto entra no valor (Arrecadação = Val. Autenticado + desconto).
  function porGrupo(dados, mesesIdx, marcas, sel, grupoDe) {
    const quer = flagsMeses(dados, mesesIdx), linhas = new Map();
    const rotulos = dados.combos.map((c) => grupoDe(c));
    const cel = (rot, mi) => {
      let l = linhas.get(rot);
      if (!l) { l = new Map(); linhas.set(rot, l); }
      let c = l.get(mi);
      if (!c) { c = { valor: 0, desconto: 0, contas: 0, clientes: 0, economias: 0 }; l.set(mi, c); }
      return c;
    };
    const V = dados.VD, F = dados.CF, S = dados.SE;
    for (let i = 0; i < V.tam; i++) {
      if (!quer[V.mi[i]] || !marcas[V.c[i]] || !noCorte(V.d[i], sel)) continue;
      const c = cel(rotulos[V.c[i]], V.mi[i]);
      c.valor += V.valor[i]; c.contas += V.contas[i];
    }
    // a ligação conta uma vez em cada linha onde pagou nos dias marcados; o desconto vai para a 1ª delas
    const vistos = [];
    for (let i = 0; i < F.tam; i++) {
      if (!quer[F.mi[i]]) continue;
      vistos.length = 0;
      for (let e = F.ini[i]; e < F.ini[i] + F.len[i]; e++) {
        if (!marcas[S.c[e]] || !(S.m[e] & sel)) continue;
        const rot = rotulos[S.c[e]];
        if (vistos.includes(rot)) continue;
        const c = cel(rot, F.mi[i]);
        c.clientes += F.n[i];
        if (F.eco) c.economias += F.eco[i];
        if (!vistos.length) { c.desconto -= F.desc[i]; c.valor -= F.desc[i]; }
        vistos.push(rot);
      }
    }
    return linhas;
  }
  // Economias pagantes por dia útil (0..23) de um mês, "novas no dia": cada ligação soma o TOTAL_ECO dela só no 1º dia útil
  // marcado em que pagou (o dia 0, fins de semana e feriados, só quando ela não pagou em dia útil marcado). Soma dos dias = total.
  function economiasPorDia(dados, mi, marcas, sel) {
    const out = new Float64Array(MAX_DIA + 1), F = dados.CF, S = dados.SE;
    if (!F.eco) return out;
    for (let i = 0; i < F.tam; i++) {
      if (F.mi[i] !== mi || !F.eco[i]) continue;
      let m = 0;
      for (let e = F.ini[i]; e < F.ini[i] + F.len[i]; e++) if (marcas[S.c[e]]) m |= S.m[e] & sel;
      if (!m) continue;
      const d = primeiroDia(m);
      out[d === 99 ? 0 : d] += F.eco[i];
    }
    return out;
  }
  function totalDoMes(dados, mi, marcas, sel) {
    const l = porGrupo(dados, [mi], marcas, sel, () => "T").get("T");
    return (l && l.get(mi)) || { valor: 0, desconto: 0, contas: 0, clientes: 0 };
  }
  // Desconto abatido em cada mês (todas as combinações, mês inteiro)
  function descontoPorMes(dados) {
    const out = new Float64Array(dados.meses.length), F = dados.CF;
    for (let i = 0; i < F.tam; i++) out[F.mi[i]] += F.desc[i];
    return out;
  }

  // Escada: mês de vencimento ("AAAA-MM"; "" = sem) × mês de crédito (valor sem desconto) + o desconto de cada mês à parte
  function escada(dados, mesesIdx, marcas, sel) {
    const quer = flagsMeses(dados, mesesIdx), linhas = new Map(), desconto = new Map();
    const E = dados.VE, F = dados.CF, S = dados.SE;
    for (let i = 0; i < E.tam; i++) {
      if (!quer[E.mi[i]] || !marcas[E.c[i]] || !noCorte(E.d[i], sel)) continue;
      const v = mesDoVenc(E.v[i]);
      let l = linhas.get(v);
      if (!l) { l = new Map(); linhas.set(v, l); }
      l.set(E.mi[i], (l.get(E.mi[i]) || 0) + E.valor[i]);
    }
    for (let i = 0; i < F.tam; i++) {
      if (!quer[F.mi[i]] || !F.desc[i]) continue;
      let pagou = false;
      for (let e = F.ini[i]; e < F.ini[i] + F.len[i] && !pagou; e++) pagou = marcas[S.c[e]] && (S.m[e] & sel) !== 0;
      if (pagou) desconto.set(F.mi[i], (desconto.get(F.mi[i]) || 0) - F.desc[i]);
    }
    return { linhas, desconto };
  }

  // ---------- faturamento (Fatura de ciclo) ----------
  // Uma linha por rubrica de cada conta. A conta é a matrícula + Data de Vencimento (o arquivo não tem nº da conta);
  // o valor da conta é a soma de TODAS as rubricas, inclusive as negativas (créditos/abatimentos). Contas "Em Análise" saem.
  class LeituraFaturamento {
    constructor() {
      this.contas = new Map();                         // "ligação|vencimento" → [valor, créditos, ref, combo, rubricas]
      this.idxCk = new Map();
      this.cks = [];
      this.linhas = 0;
      this.fora = { linhas: 0, valor: 0, contas: new Set() };
      this.semChave = 0;
      this.rejeitadas = { lig: 0, venc: 0, ref: 0, valor: 0, exemplo: "" };   // por que as linhas foram descartadas
      this.nomes = new Map();
    }
    // r: { lig, venc, ref, valor, cidade, categoria, situacao, cliente } — texto como vem do arquivo
    adiciona(r) {
      const valor = numeroBR(r.valor), venc = vencNum(dataISO(r.venc)), ref = refDeTexto(r.ref);
      if (!r.lig || !venc || !ref || !isFinite(valor)) {
        this.semChave++;
        const rj = this.rejeitadas;
        if (!r.lig) rj.lig++; if (!venc) rj.venc++; if (!ref) rj.ref++; if (!isFinite(valor)) rj.valor++;
        if (!rj.exemplo) rj.exemplo = `matrícula "${r.lig}", vencimento "${r.venc}", referência "${r.ref}", valor "${r.valor}"`;
        return;
      }
      const lig = chaveLig(r.lig), k = lig + "|" + venc;
      if (R.SITUACOES_FORA_DO_FATURAMENTO.includes(chave(r.situacao))) {
        this.fora.linhas++; this.fora.valor += valor; this.fora.contas.add(k);
        return;
      }
      this.linhas++;
      let cat = chave(r.categoria);
      cat = R.CATEGORIAS_FATURAMENTO[cat] || String(r.categoria || "").trim().toUpperCase() || R.SEM_CLASSIFICACAO;
      const ck = String(r.cidade || "").trim().toUpperCase() + SEP + cat;
      let c = this.idxCk.get(ck);
      if (c === undefined) { c = this.cks.length; this.cks.push(ck); this.idxCk.set(ck, c); }
      let a = this.contas.get(k);
      if (!a) { a = [0, 0, +ref.replace("-", ""), c, 0]; this.contas.set(k, a); }
      a[0] += valor;
      if (valor < 0) a[1] += valor;
      a[4]++;
      if (r.cliente && !this.nomes.has(lig)) this.nomes.set(lig, consertaAcento(String(r.cliente).trim()).split("").join(""));
    }
    exporta() {
      const n = this.contas.size;
      const C_ = { lig: new Float64Array(n), venc: new Int32Array(n), ref: new Int32Array(n), c: new Uint16Array(n), valor: new Float64Array(n), credito: new Float64Array(n) };
      let i = 0;
      for (const [k, a] of this.contas) {
        const p = k.indexOf("|");
        C_.lig[i] = +k.slice(0, p); C_.venc[i] = +k.slice(p + 1); C_.valor[i] = a[0]; C_.credito[i] = a[1]; C_.ref[i] = a[2]; C_.c[i] = a[3]; i++;
      }
      const refs = [...new Set(C_.ref)].sort().map((x) => `${String(x).slice(0, 4)}-${String(x).slice(4)}`);
      return { contas: C_, combos: this.cks.slice(), linhas: this.linhas, semChave: this.semChave, rejeitadas: this.rejeitadas, refs,
        fora: { linhas: this.fora.linhas, valor: this.fora.valor, contas: this.fora.contas.size },
        nomes: { lig: Float64Array.from(this.nomes.keys()), txt: [...this.nomes.values()].join(SEP) } };
    }
  }

  // Cruzamento faturamento × arrecadação (Interior). Junta as contas de todos os arquivos de fatura (conta repetida em dois
  // arquivos conta uma vez) e liga cada pagamento à conta de mesma matrícula + vencimento. Devolve só somas pequenas:
  //  fat:     por referência × cidade × categoria: valor faturado, créditos, contas, matrículas
  //  coorte:  por referência da conta × mês de crédito × cidade × categoria: valor pago e contas pagas pela 1ª vez (com o
  //           faturado delas)
  //  concil:  por mês de crédito × tipo de fatura: valor arrecadado que achou (ou não) a conta pelo vencimento
  function cruzaFaturamento(exportsFat, pagamentos, mesesArrec) {
    const combos = [], idxCombo = new Map(), comboDe = (ck) => {
      let i = idxCombo.get(ck);
      if (i === undefined) { i = combos.length; const [cidade, grupo] = ck.split(SEP); combos.push({ cidade, grupo, sup: zonaInfo(cidade)[1] }); idxCombo.set(ck, i); }
      return i;
    };
    const conta = new Map();                           // "ligação|vencimento" → posição
    const lig = [], venc = [], ref = [], cmb = [], valor = [], credito = [];
    let duplicadas = 0, linhas = 0, semChave = 0;
    const fora = { linhas: 0, valor: 0, contas: 0 };
    for (const e of exportsFat) {
      linhas += e.linhas; semChave += e.semChave; fora.linhas += e.fora.linhas; fora.valor += e.fora.valor; fora.contas += e.fora.contas;
      const mapa = e.combos.map(comboDe), C_ = e.contas;
      for (let i = 0; i < C_.lig.length; i++) {
        const k = C_.lig[i] + "|" + C_.venc[i];
        if (conta.has(k)) { duplicadas++; continue; }
        conta.set(k, lig.length);
        lig.push(C_.lig[i]); venc.push(C_.venc[i]); ref.push(C_.ref[i]); cmb.push(mapa[C_.c[i]]); valor.push(C_.valor[i]); credito.push(C_.credito[i]);
      }
    }
    const refTxt = (x) => `${String(x).slice(0, 4)}-${String(x).slice(4)}`;
    const fat = new Map(), ligsRef = new Map();
    for (let p = 0; p < lig.length; p++) {
      const k = ref[p] + "|" + cmb[p];
      let f = fat.get(k);
      if (!f) { f = { ref: refTxt(ref[p]), c: cmb[p], valor: 0, credito: 0, contas: 0, matriculas: 0 }; fat.set(k, f); ligsRef.set(k, new Set()); }
      f.valor += valor[p]; f.credito += credito[p]; f.contas++;
      ligsRef.get(k).add(lig[p]);
    }
    for (const [k, f] of fat) f.matriculas = ligsRef.get(k).size;
    // pagamentos, em ordem de mês de crédito: a conta fica "paga" no 1º mês em que recebe pagamento
    const pagaEm = new Int32Array(lig.length).fill(-1), coorte = new Map(), concil = [];
    // "mesmo vencimento": por mês de crédito × referência de origem da conta × cidade/categoria — o que foi pago no mês
    // e o faturado dessas contas (cada conta conta uma vez por mês em que recebe pagamento)
    const pagas = new Map(), contaNoMes = new Int32Array(lig.length).fill(-1), ligNoGrupo = new Map();
    const pagoConta = new Float64Array(lig.length);   // total pago em cada conta (aba Clientes e oportunidades)
    (pagamentos || []).forEach((partes, mi) => {
      const cc = { mes: mesesArrec[mi], achou: [0, 0, 0, 0], semConta: [0, 0, 0, 0], linhasAchou: 0, linhasSem: 0 };
      for (const P of partes || []) for (let i = 0; i < P.lig.length; i++) {
        const p = conta.get(P.lig[i] + "|" + P.venc[i]);
        if (p === undefined) { cc.semConta[P.tipo[i]] += P.v[i]; cc.linhasSem++; continue; }
        cc.achou[P.tipo[i]] += P.v[i]; cc.linhasAchou++; pagoConta[p] += P.v[i];
        const k = ref[p] + "|" + mi + "|" + cmb[p];
        let o = coorte.get(k);
        if (!o) { o = { ref: refTxt(ref[p]), mes: mesesArrec[mi], c: cmb[p], valor: 0, contas: 0, faturado: 0 }; coorte.set(k, o); }
        o.valor += P.v[i];
        if (pagaEm[p] < 0) { pagaEm[p] = mi; o.contas++; o.faturado += valor[p]; }
        const kp = mi + "|" + ref[p] + "|" + cmb[p];
        let q = pagas.get(kp);
        if (!q) { q = { mes: mesesArrec[mi], ref: refTxt(ref[p]), c: cmb[p], pago: 0, faturado: 0, contas: 0, matriculas: 0 }; pagas.set(kp, q); }
        q.pago += P.v[i];
        if (contaNoMes[p] !== mi) { contaNoMes[p] = mi; q.faturado += valor[p]; q.contas++; }
        if (ligNoGrupo.get(lig[p]) !== kp) { ligNoGrupo.set(lig[p], kp); q.matriculas++; }
      }
      concil.push(cc);
    });
    // base por conta, que fica no worker (não vai para a página): aba Clientes e oportunidades
    const nomes = new Map();
    for (const e of exportsFat) if (e.nomes) {
      const txt = e.nomes.txt ? e.nomes.txt.split(SEP) : [];
      e.nomes.lig.forEach((l, i) => { if (!nomes.has(l)) nomes.set(l, txt[i]); });
    }
    const base = { lig: Float64Array.from(lig), venc: Int32Array.from(venc), ref: Int32Array.from(ref), cmb: Uint16Array.from(cmb),
      valor: Float64Array.from(valor), pago: pagoConta, nomes };
    return { combos, fat: [...fat.values()], coorte: [...coorte.values()], concil, pagas: [...pagas.values()],
      diag: { contas: lig.length, duplicadas, linhas, semChave, fora }, base };
  }

  // Conversão por referência: para cada referência do faturamento (nos filtros de aceita(combo)), quanto foi recebido no
  // mês da referência (M), nos meses seguintes (M+1, M+2, ...) e antes dela, ligando o pagamento à conta pelo vencimento.
  // cel[k] fica undefined quando o mês M+k não tem arrecadação na pasta; a última coluna (maxCol) junta M+maxCol em diante.
  const numMes = (m) => +m.slice(0, 4) * 12 + +m.slice(5, 7);
  function matrizConversao(cz, aceita, mesesArrec, maxCol = 12) {
    const tem = new Set(mesesArrec), ultimo = mesesArrec[mesesArrec.length - 1], primeiro = mesesArrec[0];
    const L = new Map(), nova = () => ({ valor: 0, contas: 0, faturado: 0 });
    for (const f of cz.fat) {
      if (!aceita(cz.combos[f.c])) continue;
      let l = L.get(f.ref);
      if (!l) { l = { ref: f.ref, faturado: 0, contas: 0, matriculas: 0, cel: [], antes: nova(), recebido: 0, contasPagas: 0, fatPago: 0 }; L.set(f.ref, l); }
      l.faturado += f.valor; l.contas += f.contas; l.matriculas += f.matriculas;
    }
    for (const l of L.values()) {
      for (let k = 0; k <= maxCol; k++) if (tem.has(mesAnterior(l.ref, -k))) l.cel[k] = nova();
      if (l.cel[maxCol] && numMes(ultimo) > numMes(mesAnterior(l.ref, -maxCol))) l.cel[maxCol].junta = true;
      l.desdeInicio = !primeiro || numMes(primeiro) <= numMes(l.ref);   // a arrecadação da pasta começa até o mês M
    }
    for (const o of cz.coorte) {
      const l = L.get(o.ref);
      if (!l || !aceita(cz.combos[o.c])) continue;
      const k = numMes(o.mes) - numMes(o.ref);
      const c = k < 0 ? l.antes : (l.cel[Math.min(k, maxCol)] || (l.cel[Math.min(k, maxCol)] = nova()));
      c.valor += o.valor; c.contas += o.contas; c.faturado += o.faturado;
      l.recebido += o.valor; l.contasPagas += o.contas; l.fatPago += o.faturado;
    }
    let maxOff = 0;
    const linhas = [...L.values()].sort((a, b) => a.ref.localeCompare(b.ref));
    for (const l of linhas) {
      l.semPagamento = l.faturado - l.fatPago;
      l.cel.forEach((c, k) => { if (c && k > maxOff) maxOff = k; });
    }
    return { linhas, maxOff, ultimo };
  }

  // ---------- aba Análise: rankings por ligação ----------
  // Valor de cada ligação nos dias marcados e nas combinações do filtro, menos o desconto dela (como nas abas), no mês
  // e no mês anterior. Cidade/subcategoria/perfil mostrados: os do maior pagamento da ligação no mês (ou no anterior).
  // Para pastas grandes: um Map ligação → posição e listas de números; das listas só saem os n maiores (sem ordenar tudo).
  function rankings(an, mi, miAnt, marcas, sel, n = 100) {
    const pos = new Map(), lig = [], val = [[], []], pagou = [[], []], comb = [[], []], maior = [[], []];
    [mi, miAnt].forEach((m, t) => {
      const partes = m >= 0 ? an.entradas[m] : null;
      if (!partes) return;
      for (const { L, mapa } of partes) for (let i = 0; i < L.k.length; i++) {
        if (!(sel & (1 << L.d[i]))) continue;
        const cl = L.k[i] % COMBOS_ARQ, c = mapa[cl];
        if (!marcas[c]) continue;
        const l = (L.k[i] - cl) / COMBOS_ARQ;
        let p = pos.get(l);
        if (p === undefined) {
          p = lig.length; pos.set(l, p); lig.push(l);
          for (let u = 0; u < 2; u++) { val[u].push(0); pagou[u].push(0); comb[u].push(0); maior[u].push(-Infinity); }
        }
        val[t][p] += L.v[i]; pagou[t][p] = 1;
        if (L.v[i] > maior[t][p]) { maior[t][p] = L.v[i]; comb[t][p] = c; }
      }
      const dm = an.descontos[m];
      if (dm) for (const [l, d] of dm) { const p = pos.get(l); if (p !== undefined && pagou[t][p]) val[t][p] -= d; }
    });
    const item = (p) => ({ lig: lig[p], c: pagou[0][p] ? comb[0][p] : comb[1][p], atual: val[0][p], anterior: val[1][p], dif: val[0][p] - val[1][p] });
    // os n de maior nota (nota > 0), em ordem decrescente
    const topo = (nota) => {
      const sel_ = [];
      let piso = 0;
      for (let p = 0; p < lig.length; p++) {
        const x = nota(p);
        if (!(x > 0) || (sel_.length >= n && x <= piso)) continue;
        sel_.push([x, p]);
        if (sel_.length > 2 * n) { sel_.sort((a, b) => b[0] - a[0]); sel_.length = n; piso = sel_[n - 1][0]; }
      }
      sel_.sort((a, b) => b[0] - a[0]);
      return sel_.slice(0, n).map(([, p]) => item(p));
    };
    let nAumentos = 0, nQuedas = 0;                    // quantas ligações tiveram aumento / queda (as listas param em n)
    for (let p = 0; p < lig.length; p++) { const x = val[0][p] - val[1][p]; if (x > 0) nAumentos++; else if (x < 0) nQuedas++; }
    return {
      maiores: topo((p) => (pagou[0][p] ? val[0][p] : 0)),
      aumentos: topo((p) => val[0][p] - val[1][p]),
      quedas: topo((p) => val[1][p] - val[0][p]),
      nAumentos, nQuedas,
    };
  }

  // ---------- orçado diário ----------
  // Participação de cada posição de dia útil (0 = fins de semana e feriados) no total arrecadado do mês (sem desconto)
  function participacoes(dados, mi, marcas) {
    const s = serieDoMes(dados, mi, marcas).valor;
    const total = s.reduce((a, b) => a + b, 0);
    return total > 0 ? Array.from(s, (v) => v / total) : null;
  }
  // Meses da média: janeiro até o mês anterior ao escolhido (em janeiro: os 12 meses anteriores), só os que têm dados
  // inicio ("AAAA-MM", opcional): 1º mês da média; sem ele, janeiro do ano do mês escolhido
  function mesesDaCurva(dados, mes, inicio) {
    const de = inicio && inicio < mes ? inicio : mes.slice(0, 4) + "-01";
    let lista = dados.meses.filter((m) => m < mes && m >= de);
    if (!lista.length) lista = dados.meses.filter((m) => m < mes && m >= mesAnterior(mes, 12));
    return lista;
  }
  function curvaMedia(dados, mes, marcas, inicio) {
    const meses = mesesDaCurva(dados, mes, inicio), soma = new Array(MAX_DIA + 1).fill(0);
    let n = 0;
    const usados = [];
    for (const m of meses) {
      const p = participacoes(dados, dados.meses.indexOf(m), marcas);
      if (!p) continue;
      p.forEach((v, i) => { soma[i] += v; });
      n++;
      usados.push(m);
    }
    return { media: n ? soma.map((v) => v / n) : null, meses: usados };
  }
  // Pesos do mês: posições 1..D da média; o que a média tem nos dias D+1..23 é dividido igualmente entre os D dias úteis;
  // o peso do 0 vai para os fins de semana e feriados. Soma 1.
  function distribuiCurva(media, mes) {
    const cal = calendario(mes), D = cal.uteis, w = new Array(MAX_DIA + 1).fill(0);
    if (!media || !D) return w;
    let sobra = 0;
    for (let k = D + 1; k <= MAX_DIA; k++) sobra += media[k] || 0;
    for (let k = 1; k <= D; k++) w[k] = (media[k] || 0) + sobra / D;
    w[0] = cal.naoUteis ? media[0] || 0 : 0;
    const t = w.reduce((a, b) => a + b, 0);
    return t > 0 ? w.map((v) => v / t) : w;
  }

  // ---------- Clientes e oportunidades (roda no worker, com a base de análise e as contas da fatura) ----------
  const dataNum = (n) => Date.UTC(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100);
  const diasEntre = (a, b) => Math.round((dataNum(b) - dataNum(a)) / 864e5);   // datas AAAAMMDD
  const FAIXAS_VENCIDO = [[30, "até 30 dias"], [90, "31 a 90 dias"], [180, "91 a 180 dias"], [Infinity, "mais de 180 dias"]];
  // o = { mi, marcas (combinações da arrecadação), sel, aceitaFat (por combinação da fatura), hoje e corte (AAAAMMDD), inicio (AAAAMMDD) }
  //  semPagamento: contas da fatura com valor > 0, vencimento entre inicio e corte e nenhum pagamento ligado (matrícula + vencimento)
  //  deixaram: pagaram nos dias marcados dos 3 meses anteriores e não pagaram nos dias marcados do mês mi
  //  voltaram: pagaram nos dias marcados do mês mi e nada nos 3 meses anteriores (mês inteiro)
  function clientesOportunidades(an, base, o) {
    const { mi, marcas, sel } = o, pos = new Map(), ligs = [], v = [[], [], [], []], pagSel = [[], [], [], []], algum = [[], [], [], []], comb = [], maior = [];
    const temHist = [1, 2, 3].every((t) => mi - t >= 0 && an.entradas[mi - t]);
    for (let t = 0; t < 4; t++) {
      const partes = mi - t >= 0 ? an.entradas[mi - t] : null;
      if (!partes) continue;
      for (const { L, mapa } of partes) for (let i = 0; i < L.k.length; i++) {
        const cl = L.k[i] % COMBOS_ARQ, c = mapa[cl];
        if (!marcas[c]) continue;
        const l = (L.k[i] - cl) / COMBOS_ARQ;
        let p = pos.get(l);
        if (p === undefined) {
          p = ligs.length; pos.set(l, p); ligs.push(l); comb.push(c); maior.push(-Infinity);
          for (let u = 0; u < 4; u++) { v[u].push(0); pagSel[u].push(0); algum[u].push(0); }
        }
        algum[t][p] = 1;
        if (sel & (1 << L.d[i])) { v[t][p] += L.v[i]; pagSel[t][p] = 1; }
        if (L.v[i] > maior[p]) { maior[p] = L.v[i]; comb[p] = c; }
      }
    }
    const deixaram = [], voltaram = [];
    if (temHist) for (let p = 0; p < ligs.length; p++) {
      if (!pagSel[0][p] && v[1][p] > 0 && v[2][p] > 0 && v[3][p] > 0)
        deixaram.push({ lig: ligs[p], c: comb[p], m1: v[1][p], m2: v[2][p], m3: v[3][p], media: (v[1][p] + v[2][p] + v[3][p]) / 3 });
      else if (pagSel[0][p] && v[0][p] > 0 && !algum[1][p] && !algum[2][p] && !algum[3][p]) voltaram.push({ lig: ligs[p], c: comb[p], valor: v[0][p] });
    }
    deixaram.sort((a, b) => b.media - a.media);
    voltaram.sort((a, b) => b.valor - a.valor);
    // faturado sem pagamento
    const porLig = new Map(), faixas = FAIXAS_VENCIDO.map(([, rot]) => ({ rot, contas: 0, valor: 0 })), porCombo = new Map(), porRef = new Map();
    let contas = 0, valorT = 0;
    if (base) for (let p = 0; p < base.lig.length; p++) {
      if (!o.aceitaFat[base.cmb[p]] || base.valor[p] <= 0.005 || base.pago[p] > 0 || base.venc[p] > o.corte || base.venc[p] < o.inicio) continue;
      const val = base.valor[p], dias = diasEntre(base.venc[p], o.hoje);
      contas++; valorT += val;
      const f = faixas[FAIXAS_VENCIDO.findIndex(([lim]) => dias <= lim)]; f.contas++; f.valor += val;
      const rf = porRef.get(base.ref[p]) || { ref: base.ref[p], contas: 0, valor: 0 }; rf.contas++; rf.valor += val; porRef.set(base.ref[p], rf);
      let x = porLig.get(base.lig[p]);
      if (!x) { x = { lig: base.lig[p], c: base.cmb[p], contas: 0, valor: 0, maior: 0, refMin: base.ref[p], vencMin: base.venc[p], ultimo: -1 }; porLig.set(base.lig[p], x); }
      x.contas++; x.valor += val;
      if (val > x.maior) { x.maior = val; x.c = base.cmb[p]; }
      if (base.ref[p] < x.refMin) x.refMin = base.ref[p];
      if (base.venc[p] < x.vencMin) x.vencMin = base.venc[p];
    }
    // último mês com algum pagamento (qualquer conta) de cada matrícula da lista
    if (porLig.size) an.entradas.forEach((partes, m) => {
      for (const { L } of partes || []) for (let i = 0; i < L.k.length; i++) {
        const x = porLig.get(Math.floor(L.k[i] / COMBOS_ARQ));
        if (x && m > x.ultimo) x.ultimo = m;
      }
    });
    let semNenhum = 0, valorSemNenhum = 0;
    for (const x of porLig.values()) {
      const pc = porCombo.get(x.c) || { c: x.c, matriculas: 0, contas: 0, valor: 0 };
      pc.matriculas++; pc.contas += x.contas; pc.valor += x.valor; porCombo.set(x.c, pc);
      if (x.ultimo < 0) { semNenhum++; valorSemNenhum += x.valor; }
    }
    return {
      temHist,
      semPagamento: { matriculas: porLig.size, contas, valor: valorT, semNenhum, valorSemNenhum, faixas, porCombo: [...porCombo.values()],
        porRef: [...porRef.values()].sort((a, b) => a.ref - b.ref), lista: [...porLig.values()].sort((a, b) => b.valor - a.valor) },
      deixaram, voltaram,
    };
  }
  // Base de oportunidades: matrículas (nas combinações marcadas) com pagamento no mês miA e nenhum pagamento no mês miB.
  // Devolve, por matrícula, o valor pago em miA (Val. Autenticado), em quantos dias e a combinação do maior pagamento.
  // Vários meses: pagaram em PELO MENOS UM dos meses misA e deixaram de pagar em PELO MENOS UM dos meses misB (decisão do
  // usuário). Por matrícula: valor pago em cada mês de misA (vals), total, dias com pagamento (somados nos meses de misA),
  // a combinação do maior pagamento e se pagou em cada mês de misB (pagouB). Mês sem dados na pasta (índice < 0) = não pagou.
  function pagaramNaoPagaramMeses(an, misA, misB, marcas) {
    const kA = misA.length, kB = misB.length, pagB = misB.map(() => new Set()), porLig = new Map();
    misB.forEach((mi, j) => {
      for (const { L, mapa } of (mi >= 0 && an.entradas[mi]) || []) for (let i = 0; i < L.k.length; i++) {
        const cl = L.k[i] % COMBOS_ARQ;
        if (!marcas || marcas[mapa[cl]]) pagB[j].add((L.k[i] - cl) / COMBOS_ARQ);
      }
    });
    misA.forEach((mi, j) => {
      for (const { L, mapa } of (mi >= 0 && an.entradas[mi]) || []) for (let i = 0; i < L.k.length; i++) {
        const cl = L.k[i] % COMBOS_ARQ, c = mapa[cl], l = (L.k[i] - cl) / COMBOS_ARQ;
        if (marcas && !marcas[c]) continue;
        let x = porLig.get(l);
        if (x === null) continue;
        if (!x) {
          const pagouB = pagB.map((s) => s.has(l));
          if (pagouB.every(Boolean)) { porLig.set(l, null); continue; }   // pagou em todos os meses de B: fica de fora
          x = { lig: l, c, vals: new Array(kA).fill(0), masks: new Array(kA).fill(0), maior: -Infinity, pagouB };
          porLig.set(l, x);
        }
        x.vals[j] += L.v[i]; x.masks[j] |= 1 << L.d[i];
        if (L.v[i] > x.maior) { x.maior = L.v[i]; x.c = c; }
      }
    });
    const out = [];
    for (const x of porLig.values()) {
      if (!x) continue;
      let dias = 0;
      for (const m of x.masks) for (let k = 0; k <= MAX_DIA; k++) if (m & (1 << k)) dias++;
      out.push({ lig: x.lig, c: x.c, vals: x.vals, valor: x.vals.reduce((a, v) => a + v, 0), dias, pagouB: x.pagouB });
    }
    return out.sort((a, b) => b.valor - a.valor);
  }
  function pagaramNaoPagaram(an, miA, miB, marcas) {
    const pagouB = new Set(), porLig = new Map();
    for (const { L, mapa } of an.entradas[miB] || []) for (let i = 0; i < L.k.length; i++) {
      const cl = L.k[i] % COMBOS_ARQ;
      if (!marcas || marcas[mapa[cl]]) pagouB.add((L.k[i] - cl) / COMBOS_ARQ);
    }
    for (const { L, mapa } of an.entradas[miA] || []) for (let i = 0; i < L.k.length; i++) {
      const cl = L.k[i] % COMBOS_ARQ, c = mapa[cl], l = (L.k[i] - cl) / COMBOS_ARQ;
      if ((marcas && !marcas[c]) || pagouB.has(l)) continue;
      let x = porLig.get(l);
      if (!x) { x = { lig: l, c, valor: 0, dias: 0, maior: -Infinity, mask: 0 }; porLig.set(l, x); }
      x.valor += L.v[i]; x.mask |= 1 << L.d[i];
      if (L.v[i] > x.maior) { x.maior = L.v[i]; x.c = c; }
    }
    const out = [];
    for (const x of porLig.values()) {
      let d = 0;
      for (let k = 0; k <= MAX_DIA; k++) if (x.mask & (1 << k)) d++;
      out.push({ lig: x.lig, c: x.c, valor: x.valor, dias: d });
    }
    return out.sort((a, b) => b.valor - a.valor);
  }
  // Comparativo por mês: cada matrícula (nas combinações marcadas) com pagamento em algum dos meses mis, e o valor pago em
  // cada um (Val. Autenticado). pagou[p * k + j] = 1 se a matrícula p teve pagamento no mês j (valor em branco quando 0).
  // sel (opcional): só os pagamentos nos dias úteis marcados (máscara do seletor; bit 0 = fins de semana e feriados)
  function valoresPorMes(an, mis, marcas, sel) {
    const k = mis.length, pos = new Map(), ligs = [], comb = [], maior = [], vals = [], pagou = [];
    mis.forEach((mi, j) => {
      for (const { L, mapa } of (mi >= 0 && an.entradas[mi]) || []) for (let i = 0; i < L.k.length; i++) {
        const cl = L.k[i] % COMBOS_ARQ, c = mapa[cl];
        if (marcas && !marcas[c]) continue;
        if (sel != null && !(sel & (1 << L.d[i]))) continue;
        const l = (L.k[i] - cl) / COMBOS_ARQ;
        let p = pos.get(l);
        if (p === undefined) {
          p = ligs.length; pos.set(l, p); ligs.push(l); comb.push(c); maior.push(-Infinity);
          for (let t = 0; t < k; t++) { vals.push(0); pagou.push(0); }
        }
        vals[p * k + j] += L.v[i]; pagou[p * k + j] = 1;
        if (L.v[i] > maior[p]) { maior[p] = L.v[i]; comb[p] = c; }
      }
    });
    return { k, ligs, comb, vals: Float64Array.from(vals), pagou: Uint8Array.from(pagou) };
  }
  // Negociação: matrículas que pagaram nos meses misPagou e não pagaram em NENHUM dos meses misNao (um índice ou uma lista;
  // nas combinações marcadas). modo "todos" = pagou em cada mês de misPagou; "algum" = em pelo menos um. vals[j] = valor pago
  // no mês misPagou[j]. Do maior total pago para o menor. incluiPagantes: entram também os que pagaram em algum mês de misNao
  // (pagouRef = true, valRef = soma paga neles), para a coluna de indicativo.
  // sel (opcional): só os dias úteis marcados, em todos os meses (como o card Deixaram de pagar de Clientes e oportunidades)
  function negociacao(an, misPagou, misNao, marcas, incluiPagantes = false, sel = null, modo = "todos") {
    const nao = Array.isArray(misNao) ? misNao : [misNao];
    const r = valoresPorMes(an, [...misPagou, ...nao], marcas, sel), k = r.k, n = misPagou.length, out = [];
    for (let p = 0; p < r.ligs.length; p++) {
      let pagouRef = false, valRef = 0;
      for (let j = n; j < k; j++) { if (r.pagou[p * k + j] === 1) pagouRef = true; valRef += r.vals[p * k + j]; }
      if (pagouRef && !incluiPagantes) continue;
      let qtd = 0, tot = 0;
      for (let j = 0; j < n; j++) { if (r.pagou[p * k + j] === 1) qtd++; tot += r.vals[p * k + j]; }
      const ok = n > 0 && (modo === "algum" ? qtd > 0 : qtd === n);
      if (ok) out.push({ lig: r.ligs[p], c: r.comb[p], vals: Array.from({ length: n }, (_, j) => r.vals[p * k + j]), total: tot, mesesPagos: qtd, pagouRef, valRef });
    }
    return out.sort((a, b) => b.total - a.total || a.lig - b.lig);
  }
  // ---------- Contas a receber (base de contas vencidas e a vencer, por matrícula × faixa de atraso) ----------
  // Faixa "00 - A Vencer" = 0; "01 - 30 Dias" = 1; "366 Dias >>" = 366 (o 1º número do texto ordena as faixas)
  const faixaNum = (t) => { const m = /\d+/.exec(String(t || "")); return m ? +m[0] : 9999; };
  // registros: [{ lig, nome, contas, saldo, faixa, sitLig, tipo, contato, cidade }] → Map matrícula → resumo
  function montaReceber(registros) {
    const mapa = new Map();
    for (const r of registros) {
      const l = chaveLig(r.lig), saldo = numeroBR(r.saldo), contas = +numeroBR(r.contas) || 0, n = faixaNum(r.faixa);
      if (!r.lig || !isFinite(saldo)) continue;
      let x = mapa.get(l);
      if (!x) {
        x = { lig: l, nome: String(r.nome || "").trim(), cidade: String(r.cidade || "").trim().toUpperCase(), sitLig: String(r.sitLig || "").trim(),
          tipo: String(r.tipo || "").trim(), contato: String(r.contato || "").trim(), vencido: 0, aVencer: 0, contasV: 0, contasAV: 0, faixaMax: -1, faixaMaxTxt: "", faixas: [] };
        mapa.set(l, x);
      }
      if (n === 0) { x.aVencer += saldo; x.contasAV += contas; }
      else { x.vencido += saldo; x.contasV += contas; if (n > x.faixaMax) { x.faixaMax = n; x.faixaMaxTxt = String(r.faixa).trim(); } }
      x.faixas.push({ txt: String(r.faixa || "").trim(), num: n, contas, saldo });
    }
    return mapa;
  }
  // Situação da ligação no padrão da base de contas a receber ("Ativa", "Cortada", "Corte Pedido"): tira o código do
  // faturamento ("A-Ativa" → "Ativa", "CP-CORTE PEDIDO" → "Corte Pedido")
  const situacaoPadrao = (t) => String(t || "").trim().replace(/^[A-Z0-9]{1,3}\s*-\s*/i, "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  // Colunas da base de contas a receber nas bases da aba Base (uma linha por matrícula): saldo vencido (todas as faixas
  // menos "00 - A Vencer") e SIT_LIG (da base; sem a matrícula nela, a do faturamento no mesmo padrão)
  function colunasReceber(x, sitFaturamento) {
    if (!x) return { saldo: null, sit: sitFaturamento ? situacaoPadrao(sitFaturamento) : "" };
    return { saldo: x.vencido, sit: x.sitLig || situacaoPadrao(sitFaturamento) };
  }
  // Análise da base nos filtros (aceita(resumo) → bool), com a arrecadação: pagou no mês mi? último mês com pagamento?
  // meses: os meses da arrecadação (índice = mi); sem3 = devedoras sem pagamento no mês e nos 2 meses de calendário anteriores
  function analisaReceber(rec, an, mi, aceita, meses) {
    const sel = [...rec.values()].filter(aceita), quer = new Map(sel.map((x) => [x.lig, { ultimo: -1, noMes: 0 }]));
    an.entradas.forEach((partes, m) => {
      for (const { L } of partes || []) for (let i = 0; i < L.k.length; i++) {
        const q = quer.get(Math.floor(L.k[i] / COMBOS_ARQ));
        if (!q) continue;
        if (m > q.ultimo) q.ultimo = m;
        if (m === mi) q.noMes += L.v[i];
      }
    });
    const soma = (mapa, k, x, f) => {
      let o = mapa.get(k);
      if (!o) { o = { nome: k, matriculas: 0, contas: 0, saldo: 0, ...f }; mapa.set(k, o); }
      return o;
    };
    const tot = { matriculas: 0, devedoras: 0, vencido: 0, aVencer: 0, contasV: 0, contasAV: 0 }, pagaram = { matriculas: 0, vencido: 0, valor: 0 }, sem3 = { matriculas: 0, vencido: 0 };
    const porFaixa = new Map(), porCidade = new Map(), porSit = new Map(), porContato = new Map(), lista = [];
    for (const x of sel) {
      const q = quer.get(x.lig);
      tot.matriculas++; tot.vencido += x.vencido; tot.aVencer += x.aVencer; tot.contasV += x.contasV; tot.contasAV += x.contasAV;
      if (x.vencido > 0) tot.devedoras++;
      if (q.noMes > 0 && x.vencido > 0) { pagaram.matriculas++; pagaram.vencido += x.vencido; pagaram.valor += q.noMes; }
      if (x.vencido > 0 && (q.ultimo < 0 || numMes(meses[q.ultimo]) < numMes(meses[mi]) - 2)) { sem3.matriculas++; sem3.vencido += x.vencido; }
      for (const f of x.faixas) { const o = soma(porFaixa, f.txt, x, { num: f.num }); o.matriculas++; o.contas += f.contas; o.saldo += f.saldo; }
      for (const [mapa, k] of [[porCidade, x.cidade], [porSit, x.sitLig], [porContato, x.contato]]) {
        const o = soma(mapa, k || "—", x, { aVencer: 0 });
        o.matriculas++; o.contas += x.contasV; o.saldo += x.vencido; o.aVencer += x.aVencer;
      }
      lista.push({ ...x, faixas: undefined, ultimo: q.ultimo, noMes: q.noMes });
    }
    const ord = (m) => [...m.values()].sort((a, b) => b.saldo - a.saldo);
    return { tot, pagaram, sem3, porFaixa: [...porFaixa.values()].sort((a, b) => a.num - b.num), porCidade: ord(porCidade), porSit: ord(porSit),
      porContato: ord(porContato), lista: lista.sort((a, b) => b.vencido - a.vencido) };
  }
  // Histórico de uma matrícula: arrecadação de cada mês (todas as combinações) e cada conta da fatura com os pagamentos dela
  function historicoMatricula(an, base, l) {
    const meses = an.entradas.map((partes, m) => {
      const r = { mi: m, valor: 0, dias: 0, desconto: (an.descontos[m] && an.descontos[m].get(l)) || 0, c: -1 };
      let mask = 0, maior = -Infinity;
      for (const { L, mapa } of partes || []) for (let i = 0; i < L.k.length; i++) {
        const cl = L.k[i] % COMBOS_ARQ;
        if ((L.k[i] - cl) / COMBOS_ARQ !== l) continue;
        r.valor += L.v[i]; mask |= 1 << L.d[i];
        if (L.v[i] > maior) { maior = L.v[i]; r.c = mapa[cl]; }
      }
      for (let d = 0; d <= MAX_DIA; d++) if (mask & (1 << d)) r.dias++;
      return r;
    });
    const faturas = [], porVenc = new Map(), semConta = [];
    if (base) for (let p = 0; p < base.lig.length; p++) if (base.lig[p] === l) {
      const f = { ref: base.ref[p], venc: base.venc[p], valor: base.valor[p], pago: base.pago[p], c: base.cmb[p], pagamentos: [] };
      faturas.push(f); porVenc.set(f.venc, f);
    }
    (an.pagamentos || []).forEach((partes, m) => {
      for (const P of partes || []) for (let i = 0; i < P.lig.length; i++) {
        if (P.lig[i] !== l) continue;
        const f = porVenc.get(P.venc[i]);
        if (f) f.pagamentos.push({ mi: m, v: P.v[i] });
        else semConta.push({ mi: m, venc: P.venc[i], tipo: P.tipo[i], v: P.v[i] });
      }
    });
    faturas.sort((a, b) => a.venc - b.venc);
    return { meses: meses.filter((r) => r.valor || r.desconto), faturas, semConta,
      nome: an.nomes.get(l) || (base && base.nomes.get(l)) || "" };
  }

  // ---------- Diagnóstico por localidade ----------
  const MASCARA_MES = mascaraAte(MAX_DIA, true);       // todos os dias do mês (úteis e fins de semana/feriados)
  // Por localidade (grupoDe): o mês mi e a média dos meses de comparação, nos mesmos dias marcados (desconto incluído)
  function comparaGrupos(dados, mi, misBase, marcas, sel, grupoDe) {
    const base = misBase.filter((m) => m >= 0), g = porGrupo(dados, [mi, ...base], marcas, sel, grupoDe), out = [];
    const zero = { valor: 0, contas: 0, clientes: 0 };
    for (const [rot, l] of g) {
      const a = l.get(mi) || zero, b = { valor: 0, contas: 0, clientes: 0 };
      for (const m of base) { const c = l.get(m) || zero; b.valor += c.valor; b.contas += c.contas; b.clientes += c.clientes; }
      if (base.length) { b.valor /= base.length; b.contas /= base.length; b.clientes /= base.length; }
      out.push({ rot, atual: { valor: a.valor, contas: a.contas, clientes: a.clientes }, base: base.length ? b : null });
    }
    return out;
  }
  // Meses da projeção pelo método "mesmos dias úteis": meses anteriores do mesmo ano com o mesmo nº de dias úteis.
  // Sem nenhum: os dos últimos 12 meses com o mesmo nº; depois, os anteriores do ano; por fim, os últimos 12 meses.
  function mesesMesmosUteis(dados, mes) {
    const U = calendario(mes).uteis, ano = mes.slice(0, 4), antes = dados.meses.filter((m) => m < mes);
    const doAno = antes.filter((m) => m.slice(0, 4) === ano), ult12 = antes.filter((m) => m >= mesAnterior(mes, 12));
    const iguais = (l) => l.filter((m) => calendario(m).uteis === U);
    if (iguais(doAno).length) return { meses: iguais(doAno), criterio: "iguais" };
    if (iguais(ult12).length) return { meses: iguais(ult12), criterio: "iguais12" };
    if (doAno.length) return { meses: doAno, criterio: "ano" };
    return { meses: ult12, criterio: "ult12" };
  }
  // Fração do mês que costuma entrar até os dias marcados: média, nos meses dados, de (arrecadado nos dias marcados ÷
  // arrecadado no mês inteiro), por localidade. Map rótulo → fração (só localidades com arrecadação nesses meses).
  function fracaoAteDias(dados, meses, marcas, sel, grupoDe) {
    const idx = meses.map((m) => dados.meses.indexOf(m)).filter((m) => m >= 0);
    const ate = porGrupo(dados, idx, marcas, sel, grupoDe), mes = porGrupo(dados, idx, marcas, MASCARA_MES, grupoDe), res = new Map();
    for (const [rot, lm] of mes) {
      const la = ate.get(rot);
      let s = 0, n = 0;
      for (const mi of idx) {
        const t = lm.get(mi);
        if (!t || t.valor <= 0) continue;
        const a = la && la.get(mi);
        s += (a ? a.valor : 0) / t.valor; n++;
      }
      if (n) res.set(rot, s / n);
    }
    return res;
  }
  // Projeção pelos dias úteis restantes: o que falta entrar = dias úteis que faltam × média por dia útil até agora × k.
  // k = quanto um dia útil do resto do mês costuma render em relação a um dia útil do começo, nos últimos 12 meses
  // (cada mês: média por dia útil depois dos dias marcados ÷ média por dia útil nos dias marcados); a média dos meses dá
  // peso `peso` aos meses com o mesmo nº de dias úteis do mês atual e peso 1 aos outros.
  // Devolve a fração do mês já arrecadada (projeção = arrecadado ÷ fração), por localidade, e os números da explicação.
  function fracaoDiasRestantes(dados, mes, marcas, sel, grupoDe, peso = 3) {
    const U = calendario(mes).uteis, uteisSel = (u) => diasDaMascara(sel).filter((k) => k > 0 && k <= u).length;
    const n = uteisSel(U), falta = U - n;
    const hist = dados.meses.filter((m) => m < mes && m >= mesAnterior(mes, 12)).map((m) => ({ mes: m, mi: dados.meses.indexOf(m), uteis: calendario(m).uteis }))
      .filter((h) => uteisSel(h.uteis) > 0 && h.uteis > uteisSel(h.uteis));
    hist.forEach((h) => { h.peso = h.uteis === U ? peso : 1; });
    const idx = hist.map((h) => h.mi), ate = porGrupo(dados, idx, marcas, sel, grupoDe), tudo = porGrupo(dados, idx, marcas, MASCARA_MES, grupoDe);
    const fr = new Map(), kDe = new Map();
    for (const [rot, lm] of tudo) {
      const la = ate.get(rot);
      let s = 0, w = 0;
      for (const h of hist) {
        const t = lm.get(h.mi), a = la && la.get(h.mi), na = uteisSel(h.uteis), nr = h.uteis - na;
        if (!t || !a || a.valor <= 0 || t.valor <= a.valor) continue;
        s += h.peso * (((t.valor - a.valor) / nr) / (a.valor / na)); w += h.peso;
      }
      if (!w) continue;
      const k = s / w;
      kDe.set(rot, k);
      fr.set(rot, n > 0 ? 1 / (1 + (falta / n) * k) : null);
    }
    return { fr, k: kDe, n, falta, uteis: U, meses: hist.map(({ mes: m, uteis, peso: p }) => ({ mes: m, uteis, peso: p })) };
  }
  // Pareto: itens {rot, v} (v > 0), do maior para o menor, com a participação acumulada; n80 = quantos somam 80%
  function pareto(itens) {
    const l = itens.filter((x) => x.v > 0).sort((a, b) => b.v - a.v), tot = l.reduce((a, x) => a + x.v, 0);
    let ac = 0, n80 = 0;
    const out = l.map((x) => { ac += x.v; return { ...x, acum: tot ? ac / tot : 0 }; });
    for (const x of out) { n80++; if (x.acum >= 0.8 - 1e-9) break; }
    return { itens: out, total: tot, n80: out.length ? n80 : 0 };
  }

  // ---------- leitura dos prints do One page por OCR ----------
  // As palavras vêm do Tesseract: { t: texto, x0, y0, x1, y1 } na imagem (qualquer escala). Nada aqui depende do navegador.
  const OCR_MESES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
  const ocrCx = (w) => (w.x0 + w.x1) / 2, ocrCy = (w) => (w.y0 + w.y1) / 2;
  const ocrNorm = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  // número do print: "1.085.817", "-7.442", "4,391" (vírgula lida no lugar do ponto), "O5" (letra O no lugar do zero),
  // "o" / "-" sozinhos = 0; "-29,8%" e "R$" não são números da tabela. Devolve null quando não é número.
  function ocrNumero(t) {
    let s = String(t || "").trim().replace(/^[–—]/, "-");
    if (/^[-–—'.]+$/.test(s)) return null;
    if (/^[oO0]$/.test(s)) return 0;
    if (/%|R\$|[a-np-zA-NP-Z]/.test(s)) return null;
    s = s.replace(/[oO]/g, "0").replace(/[^0-9,.\-]/g, "");
    if (!/\d/.test(s)) return null;
    const neg = s.startsWith("-"), d = s.replace(/-/g, "");
    let v;
    if (/^\d{1,3}([.,]\d{3})+$/.test(d)) v = +d.replace(/[.,]/g, "");             // milhar com ponto (ou vírgula lida errado)
    else if (/^\d+,\d{1,2}$/.test(d)) v = +d.replace(",", ".");                     // decimal com vírgula
    else if (/^\d+$/.test(d)) v = +d;
    else return null;
    return neg ? -v : v;
  }
  // valor em reais do BI: "23.276,31", "4,852,89" (vírgula no lugar do ponto) → 23276.31
  function ocrReais(t) {
    const s = String(t || "").replace(/^R\$/, "").replace(/[^0-9,.]/g, "");
    const m = /^(.*)[.,](\d{2})$/.exec(s);
    if (!m) return /^\d+$/.test(s) ? +s : null;
    const inteiro = m[1].replace(/[.,]/g, "");
    return /^\d+$/.test(inteiro) ? +(inteiro + "." + m[2]) : null;
  }
  // Prévia da arrecadação financeira: tabela por dia (Dia, …, Realizado, Repasse, Desconto, Pagantes, Faturas, Economias, …)
  // e o "Acumulado até dd/mmm". As colunas saem pela posição do cabeçalho (cada número vai para o cabeçalho mais perto) e o dia
  // de cada linha pela posição vertical (reta ajustada nos dias que o OCR leu: acerta também as linhas sem o dia legível).
  // ano: o ano do mês (o print só tem dd/mmm). Devolve { mes, ate, dias: {iso: {realizado, desconto, pagantes, faturas,
  // economias}}, acum: {realizado, pagantes, faturas, economias, desconto}, conferencia: [...] } ou { erro }.
  function lePrintPrevia(words, ano) {
    const W = words.filter((w) => w.t && String(w.t).trim());
    const achaTodos = (re) => W.filter((w) => re.test(ocrNorm(w.t))).sort((a, b) => a.y0 - b.y0);
    const real = achaTodos(/^realizado$/)[0];
    if (!real) return { erro: "não achei o cabeçalho da tabela (coluna Realizado)" };
    const hY = ocrCy(real), alt = real.y1 - real.y0;
    const cab = W.filter((w) => Math.abs(ocrCy(w) - hY) < alt * 1.2 && /[a-z]/i.test(w.t));
    const COLS = { realizado: /^realizado$/, desconto: /^desconto$/, pagantes: /^pagantes$/, faturas: /^faturas$/, economias: /^economias$/, repasse: /^repasse$/ };
    const colunas = cab.map((w) => ({ cx: ocrCx(w), nome: Object.keys(COLS).find((k) => COLS[k].test(ocrNorm(w.t))) || "" }));
    const falta = ["realizado", "pagantes", "faturas", "economias"].filter((k) => !colunas.some((c) => c.nome === k));
    if (falta.length) return { erro: "não achei as colunas " + falta.join(", ") };
    const colDe = (w) => { let b = null, d = Infinity; for (const c of colunas) { const x = Math.abs(ocrCx(w) - c.cx); if (x < d) { d = x; b = c; } } return b.nome; };
    // início do bloco de acumulados
    const acums = achaTodos(/^acumulado$/).filter((w) => w.y0 > hY);
    const yAcum = acums.length ? acums[0].y0 : Infinity, yAcum2 = acums.length > 1 ? acums[1].y0 : Infinity;
    // dias: "03/nov", "O5/nov"; reta y → dia
    const pts = [];
    let mesN = 0;
    for (const w of W) {
      const m = /^([0-9oO]{1,2})\/([a-z]{3})$/i.exec(String(w.t).trim());
      if (!m || ocrCy(w) > yAcum - alt || w.y0 < hY) continue;
      const dia = +m[1].replace(/[oO]/g, "0"), mm = OCR_MESES[m[2].toLowerCase()];
      if (!mm || !dia || dia > 31) continue;
      mesN = mesN || mm;
      if (mm === mesN) pts.push([ocrCy(w), dia]);
    }
    if (pts.length < 3 || !mesN) return { erro: "não achei os dias da tabela (ex.: 03/nov)" };
    const ajusta = (P) => {
      const n = P.length, sx = P.reduce((a, p) => a + p[0], 0), sy = P.reduce((a, p) => a + p[1], 0);
      const sxx = P.reduce((a, p) => a + p[0] * p[0], 0), sxy = P.reduce((a, p) => a + p[0] * p[1], 0);
      const i = (n * sxy - sx * sy) / (n * sxx - sx * sx);
      return [i, (sy - i * sx) / n];
    };
    let [inc, lin] = ajusta(pts);
    const bons = pts.filter((p) => Math.abs(inc * p[0] + lin - p[1]) < 0.5);   // tira dia lido errado e refaz a reta
    if (bons.length >= 3 && bons.length < pts.length) [inc, lin] = ajusta(bons);
    const mes = `${ano}-${String(mesN).padStart(2, "0")}`, ultimo = new Date(Date.UTC(ano, mesN, 0)).getUTCDate();
    const dias = {}, iso = (d) => `${mes}-${String(d).padStart(2, "0")}`;
    for (const w of W) {
      if (w.y0 <= hY + alt || ocrCy(w) >= yAcum - alt / 2) continue;
      if (/\//.test(w.t)) continue;
      const v = ocrNumero(w.t), nome = colDe(w);
      if (v == null || !nome) continue;
      const d = Math.round(inc * ocrCy(w) + lin);
      if (d < 1 || d > ultimo) continue;
      const o = (dias[iso(d)] = dias[iso(d)] || {});
      if (o[nome] == null) o[nome] = v;
    }
    // acumulado até: a 1ª linha de números de cada coluna dentro do bloco (antes do 2º "Acumulado")
    const acum = {};
    let ate = "";
    if (acums.length) {
      const pos = W.filter((w) => w.y0 >= yAcum - alt && w.y0 < yAcum2 - alt / 2).sort((a, b) => a.y0 - b.y0);
      const at = pos.find((w) => /^\d{1,2}\/[a-z]{3}$/i.test(String(w.t).trim().replace(/^[oO]/, "0")));
      if (at) { const m = /^(\d{1,2})\/([a-z]{3})$/i.exec(String(at.t).trim().replace(/^[oO]/, "0")); if (OCR_MESES[m[2].toLowerCase()] === mesN) ate = iso(+m[1]); }
      for (const w of pos) {
        if (/[%/]/.test(w.t)) continue;
        const v = ocrNumero(w.t), nome = colDe(w);
        if (v == null || !nome || acum[nome] != null) continue;
        if (nome === "realizado" && Math.abs(ocrCy(w) - ocrCy(acums[0])) > alt * 1.5) continue;   // a linha do Δ não é o acumulado
        acum[nome] = v;
      }
    }
    if (!ate) { const ds = Object.keys(dias).filter((k) => dias[k].realizado); ate = ds.sort().pop() || ""; }
    // confere a soma dos dias com o acumulado
    const conferencia = [];
    for (const k of ["realizado", "pagantes", "faturas", "economias"]) {
      const soma = Object.entries(dias).filter(([dd]) => !ate || dd <= ate).reduce((a, [, o]) => a + (o[k] || 0), 0);
      if (acum[k] == null) acum[k] = soma;
      else conferencia.push({ col: k, soma, acum: acum[k], ok: Math.abs(soma - acum[k]) <= Object.keys(dias).length });   // tolera o arredondamento de cada dia
    }
    acum.desconto = Object.entries(dias).filter(([dd]) => !ate || dd <= ate).reduce((a, [, o]) => a + (o.desconto || 0), 0);
    return { mes, ate, dias, acum, conferencia };
  }
  // Print do BI: "TOP10 - PAGANTES" (cliente, Fat. Líquido, Faturas PG., Arrecadação f.) e "TOP10 - NÃO PAGOU" (cliente, Fat
  // Diretas Total, DT. VENC.). Cada linha começa pela matrícula (9 dígitos); as palavras vão para a matrícula mais perto na
  // vertical (o OCR às vezes quebra a linha em duas). Valores de Arrecadação em mil ("R$24,77 Mil"); o "R$" às vezes vira
  // "R$5": como a lista vem do maior para o menor, o 5 a mais é tirado quando quebra a ordem.
  function lePrintBI(words) {
    const W = words.filter((w) => w.t && String(w.t).trim());
    const y = (re) => { const w = W.filter((x) => re.test(ocrNorm(x.t))).sort((a, b) => a.y0 - b.y0)[0]; return w ? ocrCy(w) : null; };
    const yPag = y(/^pagantes$/), yNao = y(/^pagou$/);
    if (yPag == null && yNao == null) return { erro: "não achei as tabelas TOP10 - PAGANTES e TOP10 - NÃO PAGOU" };
    const mats = W.filter((w) => /^1\d{8}$/.test(String(w.t).replace(/[_\W].*$/, ""))).map((w) => ({ w, lig: String(w.t).replace(/[_\W].*$/, ""), cy: ocrCy(w), itens: [] }));
    if (!mats.length) return { erro: "não achei as matrículas" };
    const gap = mats.length > 1 ? Math.min(...mats.slice(1).map((m, i) => Math.abs(m.cy - mats[i].cy)).filter((g) => g > 1)) : 30;
    for (const w of W) {
      let b = null, d = Infinity;
      for (const m of mats) { const x = Math.abs(ocrCy(w) - m.cy); if (x < d) { d = x; b = m; } }
      if (b && d < gap * 0.6 && w !== b.w) b.itens.push(w);
    }
    const nomeDe = (m) => [String(m.w.t).replace(/^1\d{8}_?/, ""), ...m.itens.filter((w) => w.x0 > m.w.x0 && !/\d/.test(w.t) && !/^(R\$|Mil|Mi|-|=|\|)$/i.test(w.t)).sort((a, b) => a.x0 - b.x0).map((w) => w.t)]
      .filter(Boolean).join(" ").replace(/\s+-\s+/g, " - ").replace(/(\s+(M|l+|I|\|))+$/, "").trim();   // "M" / "ll" soltos: resto do "Mil" ou da borda
    const pagantes = [], naoPagou = [];
    for (const m of mats.sort((a, b) => a.cy - b.cy)) {
      const naNao = yNao != null && m.cy > yNao, ord = m.itens.slice().sort((a, b) => a.x0 - b.x0);
      if (naNao) {
        const venc = ord.find((w) => /^\d{2}\/\d{2}\/\d{4}$/.test(w.t));
        const val = ord.filter((w) => w !== venc && /\d[.,]\d{2}$/.test(w.t)).map((w) => ocrReais(w.t)).filter((v) => v != null).pop();
        naoPagou.push({ lig: m.lig, nome: nomeDe(m), valor: val == null ? null : val, venc: venc ? venc.t.split("/").reverse().join("-") : "" });
      } else if (yPag != null && m.cy > yPag) {
        const din = ord.filter((w) => /^R\$\s?\d/.test(w.t) || (/^\d+,\d{2}$/.test(w.t) && ord[ord.indexOf(w) - 1] && /^R\$$/.test(ord[ord.indexOf(w) - 1].t)));
        const ult = din.pop(), txt = ult ? String(ult.t).replace(/^R\$\s?/, "") : null;
        pagantes.push({ lig: m.lig, nome: nomeDe(m), valor: txt == null ? null : ocrReais(txt) * 1e3, txt });
      }
    }
    // "R$5" no lugar de "R$": tira o 5 quando o valor quebra a ordem decrescente e sem ele a ordem fica certa
    for (let i = 0; i < pagantes.length; i++) {
      const p = pagantes[i], ant = i > 0 ? pagantes[i - 1].valor : Infinity, prox = pagantes.slice(i + 1).map((x) => x.valor).find((v) => v != null);
      if (p.valor == null || !p.txt || !/^5\d/.test(p.txt)) continue;
      const sem = ocrReais(p.txt.slice(1)) * 1e3, quebra = p.valor > ant || (i === 0 && prox != null && p.valor > prox * 3);
      if (quebra && sem <= ant) p.valor = sem;
    }
    pagantes.forEach((p) => { delete p.txt; });
    return { pagantes, naoPagou };
  }

  // Tabela no formato do BI (Cidade × Subcategoria × Mês/ano × Classificação = perfil): arrecadação e clientes pagantes
  // distintos nos dias marcados de cada mês, e os clientes da mesma linha no mês anterior (mesmos dias). Ordem: mês, cidade,
  // subcategoria, perfil. Mês anterior fora da pasta: null.
  // Tabela do BI por matrícula: para cada mês mis[j], uma linha por ligação × (cidade, subcategoria, perfil) com o valor nos dias
  // marcados (o desconto da ligação sai da 1ª linha dela no mês, como nas abas), os dias com pagamento e se a ligação pagou no
  // mês anterior misAnt[j] na mesma linha (cidade, subcategoria e perfil, nos mesmos dias e filtros, como no BI) e as contas pagas.
  // ligs: Set de ligações (null = todas). Ordem: mês, ligação.
  // emite(x): recebe cada linha em vez de juntar numa lista (base completa: milhões de linhas sem guardar todas)
  function porMatricula(an, combos, mis, misAnt, marcas, sel, ligs, emite) {
    const S = "\u0001", rot = combos.map((c) => c.cidade + S + c.grupo + S + c.perfil + S + c.sup), out = [];
    const linhaBI = combos.map((c) => c.cidade + S + c.grupo + S + c.perfil);
    const pagaram = (mi) => {
      const s = new Map();                              // "ligação|cidade|subcategoria|perfil" → combinação
      for (const { L, mapa } of (mi >= 0 && an.entradas[mi]) || []) for (let i = 0; i < L.k.length; i++) {
        if (!(sel & (1 << L.d[i]))) continue;
        const cl = L.k[i] % COMBOS_ARQ, c = mapa[cl];
        if (marcas[c]) s.set((L.k[i] - cl) / COMBOS_ARQ + S + linhaBI[c], c);
      }
      return s;
    };
    mis.forEach((mi, j) => {
      const porLig = new Map(), ant = misAnt[j] >= 0 ? pagaram(misAnt[j]) : null, vistos = new Set(), linhasMes = new Set();
      for (const { L, mapa } of (mi >= 0 && an.entradas[mi]) || []) for (let i = 0; i < L.k.length; i++) {
        if (!(sel & (1 << L.d[i]))) continue;
        const cl = L.k[i] % COMBOS_ARQ, c = mapa[cl];
        if (!marcas[c]) continue;
        const l = (L.k[i] - cl) / COMBOS_ARQ;
        linhasMes.add(linhaBI[c]); vistos.add(l + S + linhaBI[c]);
        if (ligs && !ligs.has(l)) continue;
        let m = porLig.get(l);
        if (!m) { m = new Map(); porLig.set(l, m); }
        const r = rot[c];
        let x = m.get(r);
        if (!x) { x = { valor: 0, mask: 0, contas: 0, ordem: m.size }; m.set(r, x); }
        x.valor += L.v[i]; x.mask |= 1 << L.d[i]; if (L.n) x.contas += L.n[i];
      }
      // pagou no mês anterior numa linha que tem pagamento neste mês, mas não pagou nela neste mês: entra com valor 0 e cliente
      // 0, só para o "mês anterior" (assim a soma das matrículas dá a tabela do BI, que conta quem pagou no mês anterior)
      if (ant) for (const [k, c] of ant) {
        const l = +k.slice(0, k.indexOf(S));
        if (vistos.has(k) || !linhasMes.has(linhaBI[c]) || (ligs && !ligs.has(l))) continue;
        let m = porLig.get(l);
        if (!m) { m = new Map(); porLig.set(l, m); }
        if (!m.has(rot[c])) m.set(rot[c], { valor: 0, mask: 0, contas: 0, soAnt: true });
      }
      const dm = an.descontos[mi];
      for (const l of [...porLig.keys()].sort((a, b) => a - b)) {
        let prim = true;
        for (const [r, x] of porLig.get(l)) {
          const [cidade, grupo, perfil, sup] = r.split(S);
          let dias = 0;
          for (let d = 0; d <= MAX_DIA; d++) if (x.mask & (1 << d)) dias++;
          const desc = prim && !x.soAnt && dm ? dm.get(l) || 0 : 0;
          if (!x.soAnt) prim = false;
          const linha = { lig: l, j, sup, cidade, grupo, perfil, valor: x.valor - desc, dias, contas: x.contas, pagou: !x.soAnt,
            pagouAnt: ant ? ant.has(l + S + cidade + S + grupo + S + perfil) : null };
          if (emite) emite(linha); else out.push(linha);
        }
      }
    });
    return out;
  }
  function tabelaBI(dados, marcas, sel) {
    const S = "\u0001", idx = dados.meses.map((_, i) => i);
    const g = porGrupo(dados, idx, marcas, sel, (c) => c.cidade + S + c.grupo + S + c.perfil), out = [];
    for (const [k, l] of g) {
      const [cidade, grupo, perfil] = k.split(S);
      for (const [mi, c] of l) {
        const ant = dados.meses.indexOf(mesAnterior(dados.meses[mi])), ca = ant >= 0 ? l.get(ant) : null;
        out.push({ cidade, grupo, mes: dados.meses[mi], perfil, valor: c.valor, clientes: c.clientes,
          clientesAnt: ant < 0 ? null : ca ? ca.clientes : 0, contas: c.contas });
      }
    }
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return out.sort((a, b) => cmp(a.mes, b.mes) || cmp(a.cidade, b.cidade) || cmp(a.grupo, b.grupo) || cmp(a.perfil, b.perfil));
  }

  return {
    MAX_DIA, MAX_VENC_: MAX_VENC, MAX_COMBOS_: MAX_COMBOS, MESES_CURTOS, chave, separaCsv, refDeTexto, vencNum, consertaAcento, LeituraFaturamento, cruzaFaturamento, matrizConversao, ehLinhaArrecadacao, ordemOrcado, numeroBR, dataISO, ligacao, rotuloMes, mesAnterior, calendario, rotuloDia,
    zonaInfo, supPrincipal, subInfo, chaveLig, mascaraAte, diasDaMascara, estendeSel, vencIdx, mesDoVenc, LeituraArquivo, Agregador, buffers, marcaCombos, serieDoMes, porGrupo, totalDoMes,
    descontoPorMes, escada, rankings,
    participacoes, mesesDaCurva, curvaMedia, distribuiCurva,
    clientesOportunidades, historicoMatricula, diasEntre, pagaramNaoPagaram, pagaramNaoPagaramMeses, valoresPorMes, negociacao, economiasPorDia, cadastroConfere, faixaNum, montaReceber, analisaReceber, situacaoPadrao, colunasReceber,
    ocrNumero, ocrReais, lePrintPrevia, lePrintBI,
    MASCARA_MES, comparaGrupos, tabelaBI, porMatricula, mesesMesmosUteis, fracaoAteDias, fracaoDiasRestantes, pareto,
  };
});
