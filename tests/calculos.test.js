// Testes dos cálculos (node --test tests). Dados sintéticos, com os resultados conferidos à mão.
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../assets/calculos.js");
const R = require("../assets/regras.js");

const perto = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const linha = (lig, credito, valor, extra = {}) => ({
  lig: String(lig), contrato: "1", vencimento: "10/" + credito.slice(3), credito, valor,
  util: "100-RESIDENCIAL NORMAL", zona: "14-RIO BONITO", tipo: "1-NOTA FISCAL MENSAL", ...extra,
});

test("números e datas no formato brasileiro", () => {
  assert.equal(C.numeroBR("1.398,69"), 1398.69);
  assert.equal(C.numeroBR("-50,66"), -50.66);
  assert.equal(C.numeroBR("R$ 12.103.044,93"), 12103044.93);
  assert.equal(C.dataISO("02/10/2026 02:09"), "2026-10-02");
  assert.equal(C.dataISO(""), "");
  assert.equal(C.ligacao("0100000001"), "100000001");
  assert.equal(C.rotuloMes("2026-10"), "out/2026");
  assert.equal(C.mesAnterior("2026-01", 2), "2025-11");
  assert.equal(C.mesAnterior("2026-11", -2), "2027-01");
});

test("dias úteis de outubro/2026 batem com o BI (21 dias, 12 = dia 19)", () => {
  const cal = C.calendario("2026-10");
  assert.equal(cal.uteis, 21);
  assert.equal(cal.ordem["2026-10-01"], 1);
  assert.equal(cal.ordem["2026-10-02"], 2);
  assert.equal(cal.ordem["2026-10-05"], 3);
  assert.equal(cal.ordem["2026-10-12"], 0);           // Nossa Senhora Aparecida
  assert.equal(cal.ordem["2026-10-19"], 12);
  assert.equal(cal.ordem["2026-10-30"], 21);
  assert.equal(C.rotuloDia("2026-10-19"), "19, seg");
});

test("feriados nacionais móveis e do RJ", () => {
  const f = R.feriados(2026);
  ["2026-02-16", "2026-02-17", "2026-04-03", "2026-06-04", "2026-04-23", "2026-11-20"].forEach((d) => assert.ok(f.has(d), d));
  assert.ok(R.feriados(2025).has("2025-03-04"));       // Carnaval 2025
});

test("zona e subcategoria seguem as tabelas do BI", () => {
  assert.deepEqual(C.zonaInfo("14-RIO BONITO"), ["RIO BONITO", "INTERIOR"]);
  assert.deepEqual(C.zonaInfo("16-SAO GONCALO"), ["SAO GONCALO", "LESTE"]);
  assert.deepEqual(C.zonaInfo("99-NOVA CIDADE"), ["NOVA CIDADE", R.SEM_SUP]);
  assert.deepEqual(C.subInfo("202-PUBLICO MUNICIPAL"), ["PUBLICO", "402-PUBLICO MUNICIPAL"]);
  assert.equal(C.subInfo("999-XYZ")[0], R.SEM_CLASSIFICACAO);
});

function exemplo() {
  const perfis = new Map([["1|1", "Adimplente"], ["2|1", "Inadimplente"]]);
  const a = new C.Agregador({ perfis });
  // outubro/2026: dia útil 1 = 01/10, 2 = 02/10, sábado 03/10 = 0
  a.adiciona(linha(1, "01/10/2026", "100,00"));
  a.adiciona(linha(1, "02/10/2026", "50,00", { tipo: "3-PARCELA" }));       // parcela: não conta como conta paga
  a.adiciona(linha(2, "02/10/2026", "200,00", { util: "202-PUBLICO MUNICIPAL" }));
  a.adiciona(linha(3, "03/10/2026", "30,00"));                              // sábado: dia 0
  a.adiciona(linha(4, "05/10/2026", "40,00", { zona: "16-SAO GONCALO" }));   // dia útil 3, Leste
  a.adiciona(linha(5, "", "10,00"));                                         // sem crédito: ignorada
  a.adiciona(linha(1, "01/09/2026", "80,00"));
  const descontos = new Map([["2026-10", new Map([["1", 15], ["9", 7]])]]);
  return a.resultado(descontos);
}

test("agregação: valores, contas, clientes distintos e desconto", () => {
  const d = exemplo();
  assert.deepEqual(d.meses, ["2026-09", "2026-10"]);
  assert.equal(d.linhas, 6);
  assert.equal(d.descartadas.semCredito, 1);
  assert.deepEqual(d.descontoSemPagamento, { "2026-10": 7 });
  const tudo = C.marcaCombos(d, {}), mi = 1;
  const s = C.serieDoMes(d, mi, tudo);
  assert.equal(s.valor[1], 100);
  assert.equal(s.valor[2], 250);
  assert.equal(s.valor[0], 30);
  assert.equal(s.contas[2], 1);
  assert.equal(s.clientes[2], 2);
  // até o dia útil 2, sem o 0: 350 - desconto 15 da ligação 1 (pagou no dia 1)
  const t2 = C.totalDoMes(d, mi, tudo, C.mascaraAte(2, false));
  perto(t2.valor, 335);
  perto(t2.desconto, -15);
  assert.equal(t2.contas, 2);
  assert.equal(t2.clientes, 2);
  // com o 0 (fins de semana e feriados): + 30 e + 1 cliente
  const t2z = C.totalDoMes(d, mi, tudo, C.mascaraAte(2, true));
  perto(t2z.valor, 365);
  assert.equal(t2z.clientes, 3);
  // só Interior: tira São Gonçalo
  const interior = C.marcaCombos(d, { sup: "INTERIOR" });
  perto(C.totalDoMes(d, mi, interior, C.mascaraAte(3, false)).valor, 335);
  perto(C.totalDoMes(d, mi, tudo, C.mascaraAte(3, false)).valor, 375);
});

test("tabelas por grupo: subcategoria, perfil e o desconto na linha da ligação", () => {
  const d = exemplo(), tudo = C.marcaCombos(d, {});
  const g = C.porGrupo(d, [1], tudo, C.mascaraAte(3), (c) => c.grupo);
  perto(g.get("RESIDENCIAL").get(1).valor, 100 + 50 + 40 - 15);
  perto(g.get("PUBLICO").get(1).valor, 200);
  const p = C.porGrupo(d, [1], tudo, C.mascaraAte(3), (c) => c.perfil);
  assert.equal(p.get("Adimplente").get(1).clientes, 1);
  assert.equal(p.get(R.SEM_PERFIL).get(1).clientes, 1);       // ligação 4 (sem perfil); a 3 pagou só no sábado
});

test("tabela no formato do BI: cidade × subcategoria × mês × perfil, com os clientes do mês anterior", () => {
  const d = exemplo(), tudo = C.marcaCombos(d, {}), t = C.tabelaBI(d, tudo, C.mascaraAte(3));
  const g = C.porGrupo(d, [0, 1], tudo, C.mascaraAte(3), () => "T").get("T");
  perto(t.filter((x) => x.mes === d.meses[1]).reduce((a, x) => a + x.valor, 0), g.get(1).valor);
  perto(t.filter((x) => x.mes === d.meses[0]).reduce((a, x) => a + x.valor, 0), g.get(0).valor);
  t.filter((x) => x.mes === d.meses[0]).forEach((x) => assert.equal(x.clientesAnt, null));   // mês anterior fora da pasta
  t.filter((x) => x.mes === d.meses[1]).forEach((x) => {
    const a = t.find((y) => y.mes === d.meses[0] && y.cidade === x.cidade && y.grupo === x.grupo && y.perfil === x.perfil);
    assert.equal(x.clientesAnt, a ? a.clientes : 0);
  });
  const rb = t.find((x) => x.mes === "2026-10" && x.cidade === "RIO BONITO" && x.grupo === "RESIDENCIAL" && x.perfil === "Adimplente");
  assert.equal(rb.clientes, 1); assert.equal(rb.clientesAnt, 1); assert.equal(rb.contas, 1); perto(rb.valor, 100 + 50 - 15);   // ligação 1 pagou em set e out
  assert.ok(t.every((x, i) => !i || t[i - 1].mes <= x.mes));
});

test("escada: mês de vencimento × mês de crédito e desconto à parte", () => {
  const d = exemplo(), e = C.escada(d, [0, 1], C.marcaCombos(d, {}), C.mascaraAte(23, true));
  assert.equal(e.linhas.get("2026-10").get(1), 100 + 50 + 200 + 30 + 40);
  assert.equal(e.linhas.get("2026-09").get(0), 80);
  assert.equal(e.desconto.get(1), -15);
});

test("curva do orçado: média dos meses anteriores do ano e sobra dividida entre os dias úteis", () => {
  const a = new C.Agregador();
  // agosto/2026 (21 dias úteis) e setembro/2026 (21): o dia útil 1 recebe 60%, o 2 recebe 40%
  for (const [mes, d1, d2] of [["08", "03", "04"], ["09", "01", "02"]]) {
    a.adiciona(linha(1, `${d1}/${mes}/2026`, "60,00"));
    a.adiciona(linha(2, `${d2}/${mes}/2026`, "40,00"));
  }
  a.adiciona(linha(3, "01/10/2026", "1,00"));
  const d = a.resultado(new Map()), tudo = C.marcaCombos(d, {});
  const cm = C.curvaMedia(d, "2026-10", tudo);
  assert.deepEqual(cm.meses, ["2026-08", "2026-09"]);
  perto(cm.media[1], 0.6);
  perto(cm.media[2], 0.4);
  const w = C.distribuiCurva(cm.media, "2026-10");
  perto(w.reduce((x, y) => x + y, 0), 1);
  perto(w[1], 0.6);
  // mês com menos dias úteis: a média nas posições que sobram é dividida igualmente
  const media = new Array(24).fill(0);
  for (let k = 1; k <= 23; k++) media[k] = 1 / 23;
  const fev = C.distribuiCurva(media, "2026-02");          // fevereiro/2026: 18 dias úteis (Carnaval)
  assert.equal(C.calendario("2026-02").uteis, 18);
  perto(fev[1], 1 / 18);
  perto(fev[19], 0);
});

test("arquivos lidos separados e juntados: o mês do arquivo diário substitui o acumulado", () => {
  const diaria = new C.LeituraArquivo(), acumulada = new C.LeituraArquivo();
  diaria.adiciona(linha(1, "01/10/2026", "100,00"));
  acumulada.adiciona(linha(1, "01/10/2026", "999,00"));        // outubro velho no acumulado: não entra
  acumulada.adiciona(linha(1, "01/09/2026", "50,00"));
  acumulada.adiciona(linha(2, "02/09/2026", "70,00", { zona: "16-SAO GONCALO" }));
  const a = new C.Agregador();
  const rd = a.junta(diaria.exporta());
  const ra = a.junta(acumulada.exporta(), (m) => !rd.meses.includes(m));
  assert.deepEqual(rd.meses, ["2026-10"]);
  assert.deepEqual(ra.meses, ["2026-09"]);
  assert.equal(ra.puladas, 1);
  const d = a.resultado(new Map()), tudo = C.marcaCombos(d, {});
  perto(C.totalDoMes(d, 1, tudo, C.mascaraAte(23, true)).valor, 100);
  perto(C.totalDoMes(d, 0, tudo, C.mascaraAte(23, true)).valor, 120);
  assert.equal(d.combos.length, 2);                            // Rio Bonito e São Gonçalo: mesma combinação reaproveitada
});

test("economias pagantes: soma o TOTAL_ECO do cadastro das ligações que pagaram", () => {
  const a = new C.Agregador();
  a.adiciona(linha(1, "01/10/2026", "10,00"));
  a.adiciona(linha(1, "02/10/2026", "10,00"));                 // mesma ligação: economias contam uma vez
  a.adiciona(linha(2, "02/10/2026", "10,00"));
  a.adiciona(linha(3, "05/10/2026", "10,00"));                 // fora do cadastro: 0 economias
  const d = a.resultado(new Map(), new Map([[1, 3], [2, 1], [9, 50]])), tudo = C.marcaCombos(d, {});
  const t = C.totalDoMes(d, 0, tudo, C.mascaraAte(23, true));
  assert.equal(t.clientes, 3);
  assert.equal(t.economias, 4);
  assert.equal(d.ecoInfo.com[0], 2); assert.equal(d.ecoInfo.sem[0], 1);
  assert.equal(C.totalDoMes(d, 0, tudo, C.mascaraAte(1, true)).economias, 3);   // até o dia útil 1: só a ligação 1
  const pd = C.economiasPorDia(d, 0, tudo, C.mascaraAte(23, true));                // novas no dia: 1º dia em que pagou
  assert.deepEqual([pd[1], pd[2], pd[3]], [3, 1, 0]);
  assert.deepEqual([...C.economiasPorDia(d, 0, tudo, C.mascaraAte(23, true) & ~2)].slice(1, 3), [0, 4]);   // sem o dia 1: a ligação 1 entra no dia 2
});

test("a mesma ligação em dois arquivos do mês conta uma vez como cliente", () => {
  const x = new C.LeituraArquivo(), y = new C.LeituraArquivo();
  x.adiciona(linha(1, "01/10/2026", "10,00"));
  y.adiciona(linha(1, "02/10/2026", "10,00"));
  const a = new C.Agregador();
  a.junta(x.exporta()); a.junta(y.exporta());
  const d = a.resultado(new Map());
  assert.equal(C.totalDoMes(d, 0, C.marcaCombos(d, {}), C.mascaraAte(2)).clientes, 1);
  assert.equal(C.serieDoMes(d, 0, C.marcaCombos(d, {})).clientes[2], 1);
});

test("dias úteis escolhidos um a um (ex.: só o 1 e o 3)", () => {
  const d = exemplo(), tudo = C.marcaCombos(d, {}), so13 = (1 << 1) | (1 << 3);
  const t = C.totalDoMes(d, 1, tudo, so13);
  perto(t.valor, 100 + 40 - 15);                               // dia 1 (ligação 1, com o desconto dela) + dia 3
  assert.equal(t.clientes, 2);
  assert.equal(C.totalDoMes(d, 1, tudo, 1 << 2).clientes, 2);   // só o dia 2: ligações 1 e 2
  perto(C.totalDoMes(d, 1, tudo, 1 << 2).desconto, -15);        // a ligação 1 também pagou no dia 2
  assert.equal(C.totalDoMes(d, 1, tudo, 0).valor, 0);
  assert.deepEqual(C.diasDaMascara(so13), [1, 3]);
});

test("orçado: linha da arrecadação nos três modelos de RF e ordem das planilhas", () => {
  ["ARRECADAÇÃO CRÉDITO", "(+) Arrecadação", "05.01. Arrecadação"].forEach((r) => assert.ok(C.ehLinhaArrecadacao(r), r));
  ["ARRECADAÇÃO BAIXA", "Faturamento Bruto", "", null].forEach((r) => assert.ok(!C.ehLinhaArrecadacao(r), String(r)));
  const ordem = ["RF02T26", "RF3T25", "RF01T26"].sort((a, b) => C.ordemOrcado(a) - C.ordemOrcado(b));
  assert.deepEqual(ordem, ["RF3T25", "RF01T26", "RF02T26"]);
});

test("curva: a média começa no mês escolhido (padrão: janeiro do ano)", () => {
  const d = { meses: ["2025-11", "2025-12", "2026-01", "2026-02", "2026-03"] };
  assert.deepEqual(C.mesesDaCurva(d, "2026-03"), ["2026-01", "2026-02"]);
  assert.deepEqual(C.mesesDaCurva(d, "2026-03", "2025-12"), ["2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(C.mesesDaCurva(d, "2026-01"), ["2025-11", "2025-12"]);   // janeiro: os 12 meses anteriores
});

test("cliente distinto é a ligação, mesmo com contas de perfis (contratos) diferentes no mês", () => {
  const perfis = new Map([["7|1", "Adimplente"], ["7|2", "Inadimplente"]]);
  const a = new C.Agregador({ perfis });
  a.adiciona(linha(7, "01/10/2026", "10,00", { contrato: "1" }));
  a.adiciona(linha(7, "01/10/2026", "20,00", { contrato: "2" }));
  a.adiciona(linha(7, "02/10/2026", "5,00", { contrato: "2" }));
  a.adiciona(linha(8, "02/10/2026", "5,00"));
  const d = a.resultado(new Map([["2026-10", new Map([["7", 3]])]])), tudo = C.marcaCombos(d, {});
  const t = C.totalDoMes(d, 0, tudo, C.mascaraAte(2));
  assert.equal(t.clientes, 2);                                 // ligações 7 e 8 (antes: 3)
  perto(t.valor, 40 - 3);                                      // desconto da ligação 7 abatido uma vez
  const s = C.serieDoMes(d, 0, tudo);
  assert.equal(s.clientes[1], 1);
  assert.equal(s.clientes[2], 2);
  const p = C.porGrupo(d, [0], tudo, C.mascaraAte(2), (c) => c.perfil);
  assert.equal(p.get("Adimplente").get(0).clientes, 1);       // em cada perfil ela conta uma vez (como no BI)
  assert.equal(p.get("Inadimplente").get(0).clientes, 1);
  perto([...p.values()].reduce((x, l) => x + l.get(0).desconto, 0), -3);
});

test("análise: maiores arrecadações, aumentos e quedas por ligação (mesmos dias úteis, com desconto)", () => {
  const a = new C.Agregador();
  // setembro: 1 paga 100, 2 paga 300, 3 paga 50; outubro: 1 paga 400 (desconto 20), 2 paga 100, 4 paga 70 (novo)
  a.adiciona(linha(1, "01/09/2026", "100,00", { cliente: "ANA" }));
  a.adiciona(linha(2, "01/09/2026", "300,00", { cliente: "BETO" }));
  a.adiciona(linha(3, "02/09/2026", "50,00"));
  a.adiciona(linha(1, "01/10/2026", "250,00", { cliente: "ANA" }));
  a.adiciona(linha(1, "02/10/2026", "150,00"));
  a.adiciona(linha(2, "02/10/2026", "100,00"));
  a.adiciona(linha(4, "01/10/2026", "70,00"));
  a.adiciona(linha(4, "30/10/2026", "999,00"));                  // fora dos dias marcados
  const d = a.resultado(new Map([["2026-10", new Map([["1", 20]])]])), tudo = C.marcaCombos(d, {});
  const r = C.rankings(d.analise, 1, 0, tudo, C.mascaraAte(2));
  assert.deepEqual(r.maiores.map((x) => [x.lig, x.atual]), [[1, 380], [2, 100], [4, 70]]);
  assert.deepEqual(r.aumentos.map((x) => [x.lig, x.dif]), [[1, 280], [4, 70]]);
  assert.deepEqual(r.quedas.map((x) => [x.lig, x.dif]), [[2, -200], [3, -50]]);
  assert.equal(r.nAumentos, 2);
  assert.equal(r.nQuedas, 2);
  assert.equal(d.analise.nomes.get(2), "BETO");               // pagamento ≥ R$ 200 guarda o nome
  assert.equal(d.analise.nomes.get(3), undefined);
  assert.equal(C.rankings(d.analise, 1, 0, tudo, C.mascaraAte(2), 1).maiores.length, 1);
});

// ---------- faturamento (Fatura de ciclo) e cruzamento com a arrecadação ----------
const fat = (lig, venc, valor, extra = {}) => ({ lig: String(lig), venc, ref: "set/26", valor, cidade: "RIO BONITO", categoria: "RESIDENCIAL",
  situacao: "LIBERADA", cliente: "FULANO", ...extra });

test("referência e acentos do faturamento", () => {
  assert.equal(C.refDeTexto("set/26"), "2026-09");
  assert.equal(C.refDeTexto("09/2026"), "2026-09");
  assert.equal(C.refDeTexto("Soma de 01/10/2025".replace(/^Soma de /, "")), "2025-10");
  assert.equal(C.refDeTexto("xyz"), "");
  assert.equal(C.refDeTexto("2026-08"), "2026-08");             // referência tirada do nome do arquivo
  assert.equal(C.vencNum("2026-10-10"), 20261010);
  assert.equal(C.consertaAcento("CORREÃ‡ÃƒO MONETÃ\u0081RIA"), "CORREÇÃO MONETÁRIA");   // como vem no arquivo real (com o \x81)
  assert.equal(C.consertaAcento("NORMAL"), "NORMAL");
});

test("faturamento: conta = matrícula + vencimento, soma todas as rubricas (créditos inclusive), Em Análise fica de fora", () => {
  const f = new C.LeituraFaturamento();
  f.adiciona(fat(1, "10/10/2026", "129,16"));                       // VALOR DE AGUA
  f.adiciona(fat(1, "10/10/2026", "-53,42"));                       // CREDITO/DEBITO DE ARRECADACAO
  f.adiciona(fat(1, "10/10/2026", "4,01"));                         // JUROS
  f.adiciona(fat(2, "05/10/2026", "300,00", { categoria: "PUBLICA", cidade: "CORDEIRO" }));
  f.adiciona(fat(3, "05/10/2026", "999,00", { situacao: "EM ANALISE" }));
  f.adiciona(fat("", "05/10/2026", "1,00"));                        // sem matrícula: ignorada e contada
  const e = f.exporta();
  assert.equal(e.contas.lig.length, 2);
  assert.equal(e.linhas, 4);
  assert.deepEqual(e.fora, { linhas: 1, valor: 999, contas: 1 });
  assert.equal(e.semChave, 1);
  assert.deepEqual(e.refs, ["2026-09"]);
  const i1 = [...e.contas.lig].indexOf(1);
  perto(e.contas.valor[i1], 129.16 - 53.42 + 4.01);
  perto(e.contas.credito[i1], -53.42);
});

test("cruzamento: pagamento acha a conta pela matrícula + vencimento; parcela e conta repetida", () => {
  const f1 = new C.LeituraFaturamento(), f2 = new C.LeituraFaturamento();
  f1.adiciona(fat(1, "10/10/2026", "100,00"));
  f1.adiciona(fat(2, "05/10/2026", "300,00", { categoria: "PUBLICA", cidade: "CORDEIRO" }));
  f1.adiciona(fat(4, "05/10/2026", "50,00"));                       // não paga
  f2.adiciona(fat(1, "10/10/2026", "100,00"));                      // mesma conta em outro arquivo: conta uma vez
  const a = new C.Agregador();
  const arr = (lig, venc, cred, valor, tipo = "1-NOTA FISCAL MENSAL") => ({ lig: String(lig), contrato: "1", vencimento: venc, credito: cred, valor,
    util: "100-RESIDENCIAL NORMAL", zona: "14-RIO BONITO", tipo });
  a.adiciona(arr(1, "10/10/2026", "08/10/2026", "60,00"));          // paga parte em outubro
  a.adiciona(arr(1, "10/10/2026", "03/11/2026", "40,00"));          // e o resto em novembro
  a.adiciona(arr(2, "05/10/2026", "05/10/2026", "300,00"));
  a.adiciona(arr(2, "15/10/2026", "15/10/2026", "80,00", "3-PARCELA"));   // parcela: sem conta na fatura
  a.adiciona({ ...arr(9, "10/10/2026", "08/10/2026", "70,00"), zona: "16-SAO GONCALO" });   // Leste: fora do cruzamento
  const d = a.resultado(new Map());
  const x = C.cruzaFaturamento([f1.exporta(), f2.exporta()], d.analise.pagamentos, d.meses);
  assert.equal(x.diag.contas, 3);
  assert.equal(x.diag.duplicadas, 1);
  const totFat = x.fat.reduce((s, r) => s + r.valor, 0);
  perto(totFat, 450);
  assert.equal(x.fat.reduce((s, r) => s + r.matriculas, 0), 3);
  const out = x.concil.find((c) => c.mes === "2026-10"), nov = x.concil.find((c) => c.mes === "2026-11");
  perto(out.achou[1], 360);
  perto(out.semConta[3], 80);
  perto(out.achou.reduce((s, v) => s + v, 0) + out.semConta.reduce((s, v) => s + v, 0), 440);   // Leste não entra
  perto(nov.achou[1], 40);
  // coorte da referência set/26: 360 em out (2 contas pagas) e 40 em nov (nenhuma conta nova)
  const co = (mes) => x.coorte.filter((r) => r.ref === "2026-09" && r.mes === mes);
  perto(co("2026-10").reduce((s, r) => s + r.valor, 0), 360);
  assert.equal(co("2026-10").reduce((s, r) => s + r.contas, 0), 2);
  assert.equal(co("2026-11").reduce((s, r) => s + r.contas, 0), 0);
  perto(co("2026-10").reduce((s, r) => s + r.faturado, 0), 400);   // faturado das contas pagas pela 1ª vez no mês
  // matriz de conversão: set/26 tem 450 faturados (3 contas; a de 50 não foi paga); out/26 = M+1 (360), nov/26 = M+2 (40)
  const mz = C.matrizConversao(x, () => true, ["2026-09", "2026-10", "2026-11"]);
  const s9 = mz.linhas.find((l) => l.ref === "2026-09");
  perto(s9.faturado, 450);
  assert.equal(s9.contas, 3);
  perto(s9.cel[1].valor, 360);
  perto(s9.cel[2].valor, 40);
  assert.equal(s9.cel[0].valor, 0);
  assert.equal(s9.cel[3], undefined);                 // dez/26 ainda não tem arrecadação
  perto(s9.recebido, 400);
  assert.equal(s9.contasPagas, 2);
  perto(s9.semPagamento, 50);
  assert.equal(mz.maxOff, 2);
  assert.equal(C.matrizConversao(x, (c) => c.cidade === "NADA", ["2026-10"]).linhas.length, 0);
  assert.equal(x.combos.find((c) => c.cidade === "CORDEIRO").grupo, "PUBLICO");
  // mesmo vencimento: em out/26 foram pagos 360 de contas da ref. set/26 cujo faturado é 100 + 300 = 400; em nov/26, 40 da conta de 100
  const pg = (mes) => x.pagas.filter((r) => r.mes === mes);
  perto(pg("2026-10").reduce((s, r) => s + r.pago, 0), 360);
  perto(pg("2026-10").reduce((s, r) => s + r.faturado, 0), 400);
  assert.equal(pg("2026-10").reduce((s, r) => s + r.contas, 0), 2);
  assert.equal(pg("2026-10").reduce((s, r) => s + r.matriculas, 0), 2);
  perto(pg("2026-11").reduce((s, r) => s + r.faturado, 0), 100);
  assert.ok(pg("2026-10").every((r) => r.ref === "2026-09"));
  assert.equal(x.combos[0].sup, "INTERIOR");
});

test("cruzamento sem faturamento ou sem arrecadação não quebra", () => {
  const vazio = C.cruzaFaturamento([], [], []);
  assert.deepEqual(vazio.fat, []);
  assert.equal(vazio.diag.contas, 0);
  const f = new C.LeituraFaturamento();
  f.adiciona(fat(1, "10/10/2026", "10,00"));
  assert.equal(C.cruzaFaturamento([f.exporta()], undefined, []).fat.length, 1);
});

test("faturamento: campos entre aspas, ano com 2 dígitos e motivo das linhas descartadas", () => {
  assert.deepEqual(C.separaCsv('"101";"10/10/2026";"R. A; casa";"1,50"'), ["101", "10/10/2026", "R. A; casa", "1,50"]);
  assert.deepEqual(C.separaCsv('a;"di""z";c'), ["a", 'di"z', "c"]);
  assert.equal(C.dataISO("10/10/26"), "2026-10-10");
  assert.equal(C.dataISO('"10/10/2026"'), "2026-10-10");
  assert.equal(C.dataISO("10-10-2026"), "2026-10-10");
  assert.equal(C.dataISO("2026/03/01"), "2026-03-01");          // como vem na Fatura de ciclo (ano/mês/dia)
  assert.equal(C.dataISO("2026/3/1"), "2026-03-01");
  const f = new C.LeituraFaturamento();
  f.adiciona(fat(1, "10/10/26", "10,00"));
  f.adiciona(fat(3, "2026/03/01", "5,00", { ref: "01/2026" }));
  f.adiciona(fat(2, "xx", "10,00"));
  const e = f.exporta();
  assert.equal(e.contas.lig.length, 2);
  assert.equal(e.rejeitadas.venc, 1);
  assert.deepEqual(e.refs, ["2026-01", "2026-09"]);
  assert.match(e.rejeitadas.exemplo, /vencimento "xx"/);
});

test("diagnóstico: comparação nos mesmos dias, fração do mês pelos meses com os mesmos dias úteis e Pareto", () => {
  const a = new C.Agregador();
  // agosto e setembro/2026 (21 dias úteis, como outubro): dia útil 1 = 60% e 30% do mês
  a.adiciona(linha(1, "03/08/2026", "60,00")); a.adiciona(linha(2, "04/08/2026", "40,00"));
  a.adiciona(linha(1, "01/09/2026", "30,00")); a.adiciona(linha(2, "02/09/2026", "70,00"));
  a.adiciona(linha(1, "01/10/2026", "50,00"));
  const d = a.resultado(new Map()), tudo = C.marcaCombos(d, {}), dia1 = 1 << 1, mi = (m) => d.meses.indexOf(m);
  const mm = C.mesesMesmosUteis(d, "2026-10");
  assert.deepEqual(mm, { meses: ["2026-08", "2026-09"], criterio: "iguais" });
  const fr = C.fracaoAteDias(d, mm.meses, tudo, dia1, () => "T");
  perto(fr.get("T"), (0.6 + 0.3) / 2);
  perto(C.fracaoAteDias(d, mm.meses, tudo, C.MASCARA_MES, () => "T").get("T"), 1);
  // projeção de outubro pelo dia útil 1: 50 ÷ 0,45
  perto(50 / fr.get("T"), 111.111111, 1e-4);
  const cg = C.comparaGrupos(d, mi("2026-10"), [mi("2026-09")], tudo, dia1, (c) => c.cidade);
  assert.equal(cg.length, 1);
  perto(cg[0].atual.valor, 50); perto(cg[0].base.valor, 30);
  const media = C.comparaGrupos(d, mi("2026-10"), [mi("2026-08"), mi("2026-09")], tudo, dia1, (c) => c.cidade)[0];
  perto(media.base.valor, 45); perto(media.base.clientes, 1);
  assert.equal(C.comparaGrupos(d, mi("2026-10"), [-1], tudo, dia1, (c) => c.cidade)[0].base, null);   // mês sem dados
  const p = C.pareto([{ rot: "a", v: 50 }, { rot: "c", v: 20 }, { rot: "b", v: 30 }, { rot: "d", v: -5 }]);
  assert.deepEqual(p.itens.map((x) => x.rot), ["a", "b", "c"]);
  perto(p.itens[1].acum, 0.8);
  assert.equal(p.n80, 2);
  perto(p.total, 100);
  assert.equal(C.pareto([]).n80, 0);
});

test("clientes e oportunidades: deixaram de pagar, voltaram a pagar, faturado sem pagamento e histórico", () => {
  const a = new C.Agregador();
  // matrícula 1: paga no dia útil 1 de jul, ago e set e não paga em out; 2: só paga em out; 4: paga todo mês
  for (const d of ["01/07/2026", "03/08/2026", "01/09/2026"]) { a.adiciona(linha(1, d, "100,00")); a.adiciona(linha(4, d, "30,00")); }
  a.adiciona(linha(4, "01/10/2026", "30,00"));
  a.adiciona(linha(2, "01/10/2026", "70,00"));
  const f = new C.LeituraFaturamento();
  f.adiciona(fat(1, "10/09/2026", "100,00"));                       // paga em set (vencimento 10/09)
  f.adiciona(fat(3, "05/08/2026", "50,00", { ref: "ago/26" }));      // nunca paga, sem pagamento nenhum na pasta
  f.adiciona(fat(3, "05/09/2026", "60,00"));                         // idem
  f.adiciona(fat(4, "20/09/2026", "-5,00"));                         // crédito: não entra
  const d = a.resultado(new Map());
  const cz = C.cruzaFaturamento([f.exporta()], d.analise.pagamentos, d.meses);
  assert.equal(cz.base.lig.length, 4);
  assert.equal(cz.base.nomes.get(3), "FULANO");
  const mi = d.meses.indexOf("2026-10"), tudo = C.marcaCombos(d, {}), aceita = cz.combos.map(() => 1);
  const o = { mi, marcas: tudo, sel: 1 << 1, aceitaFat: aceita, hoje: 20261020, corte: 20260920, inicio: 20260701 };
  const r = C.clientesOportunidades(d.analise, cz.base, o);
  assert.equal(r.temHist, true);
  assert.deepEqual(r.deixaram.map((x) => x.lig), [1]);
  perto(r.deixaram[0].media, 100);
  assert.deepEqual(r.voltaram.map((x) => x.lig), [2]);
  perto(r.voltaram[0].valor, 70);
  const sp = r.semPagamento;
  assert.equal(sp.matriculas, 1); assert.equal(sp.contas, 2); perto(sp.valor, 110);
  assert.equal(sp.semNenhum, 1);
  assert.equal(sp.lista[0].refMin, 202608); assert.equal(sp.lista[0].vencMin, 20260805);
  assert.deepEqual(sp.faixas.map((x) => x.contas), [0, 2, 0, 0]);   // 45 e 76 dias de vencido em 20/10
  assert.deepEqual(sp.porRef.map((x) => x.ref), [202608, 202609]);
  // corte mais cedo: a conta de 05/09 ainda não entra
  assert.equal(C.clientesOportunidades(d.analise, cz.base, { ...o, corte: 20260901 }).semPagamento.contas, 1);
  // sem os 3 meses anteriores na pasta: não calcula deixaram/voltaram
  assert.equal(C.clientesOportunidades(d.analise, cz.base, { ...o, mi: d.meses.indexOf("2026-09") }).temHist, false);
  assert.equal(C.diasEntre(20260805, 20261020), 76);
  // histórico da matrícula 1: 3 meses de pagamento e a conta de set paga em set
  const h = C.historicoMatricula(d.analise, cz.base, 1);
  assert.equal(h.meses.length, 3);
  perto(h.meses[0].valor, 100); assert.equal(h.meses[0].dias, 1);
  assert.equal(h.faturas.length, 1);
  perto(h.faturas[0].pago, 100);
  assert.deepEqual(h.faturas[0].pagamentos.map((x) => d.meses[x.mi]), ["2026-09"]);
  assert.equal(h.semConta.length, 2);                                 // jul e ago: vencimentos sem conta na fatura
  assert.equal(C.historicoMatricula(d.analise, cz.base, 3).nome, "FULANO");
});

test("base de cobrança: pagaram num mês e não pagaram em outro", () => {
  const a = new C.Agregador();
  a.adiciona(linha(1, "01/06/2026", "100,00")); a.adiciona(linha(1, "02/06/2026", "20,00"));   // jun: 2 dias; não paga em out
  a.adiciona(linha(2, "01/06/2026", "50,00")); a.adiciona(linha(2, "01/10/2026", "50,00"));    // pagou nos dois
  a.adiciona(linha(3, "01/10/2026", "70,00"));                                                  // só out
  a.adiciona({ ...linha(4, "01/06/2026", "90,00"), zona: "16-SAO GONCALO" });                   // Leste, só jun
  const d = a.resultado(new Map()), jun = d.meses.indexOf("2026-06"), out = d.meses.indexOf("2026-10");
  const r = C.pagaramNaoPagaram(d.analise, jun, out, C.marcaCombos(d, {}));
  assert.deepEqual(r.map((x) => x.lig), [1, 4]);                                             // do maior valor para o menor
  perto(r[0].valor, 120); assert.equal(r[0].dias, 2);
  const interior = C.pagaramNaoPagaram(d.analise, jun, out, C.marcaCombos(d, { sup: "INTERIOR" }));
  assert.deepEqual(interior.map((x) => x.lig), [1]);
  assert.equal(C.pagaramNaoPagaram(d.analise, jun, -1, C.marcaCombos(d, {})).length, 3);       // mês B sem dados: todos de jun
});

test("base de oportunidades com vários meses: pagou em pelo menos um e faltou em pelo menos um", () => {
  const a = new C.Agregador();
  a.adiciona(linha(1, "01/06/2026", "100,00")); a.adiciona(linha(1, "01/07/2026", "30,00"));      // jun e jul; não paga set/out
  a.adiciona(linha(2, "01/07/2026", "50,00")); a.adiciona(linha(2, "01/09/2026", "50,00"));       // jul; pagou set, faltou out
  a.adiciona(linha(3, "01/06/2026", "70,00")); a.adiciona(linha(3, "01/09/2026", "70,00")); a.adiciona(linha(3, "01/10/2026", "70,00"));   // pagou set e out: fora
  a.adiciona(linha(4, "01/09/2026", "90,00"));                                                     // não pagou jun/jul: fora
  const d = a.resultado(new Map()), mi = (m) => d.meses.indexOf(m);
  const r = C.pagaramNaoPagaramMeses(d.analise, [mi("2026-06"), mi("2026-07")], [mi("2026-09"), mi("2026-10")], C.marcaCombos(d, {}));
  assert.deepEqual(r.map((x) => [x.lig, x.vals, x.valor, x.dias, x.pagouB]), [[1, [100, 30], 130, 2, [false, false]], [2, [0, 50], 50, 1, [true, false]]]);
  // um mês em cada lista: o mesmo que a base antiga
  assert.deepEqual(C.pagaramNaoPagaramMeses(d.analise, [mi("2026-06")], [mi("2026-10")], C.marcaCombos(d, {})).map((x) => x.lig),
    C.pagaramNaoPagaram(d.analise, mi("2026-06"), mi("2026-10"), C.marcaCombos(d, {})).map((x) => x.lig));
});

test("comparativo por mês: uma coluna por mês, em branco onde não pagou", () => {
  const a = new C.Agregador();
  a.adiciona(linha(1, "01/06/2026", "100,00")); a.adiciona(linha(1, "02/06/2026", "20,00"));
  a.adiciona(linha(2, "01/06/2026", "50,00")); a.adiciona(linha(2, "01/10/2026", "40,00"));
  a.adiciona(linha(3, "01/10/2026", "70,00"));
  a.adiciona({ ...linha(4, "01/06/2026", "90,00"), zona: "16-SAO GONCALO" });
  const d = a.resultado(new Map()), mis = ["2026-06", "2026-10"].map((m) => d.meses.indexOf(m));
  const r = C.valoresPorMes(d.analise, mis, C.marcaCombos(d, {}));
  assert.equal(r.k, 2);
  assert.deepEqual([...r.ligs].sort(), [1, 2, 3, 4]);
  const lin = (l) => { const p = r.ligs.indexOf(l); return [0, 1].map((j) => (r.pagou[p * 2 + j] ? r.vals[p * 2 + j] : null)); };
  assert.deepEqual(lin(1), [120, null]);
  assert.deepEqual(lin(2), [50, 40]);
  assert.deepEqual(lin(3), [null, 70]);
  assert.deepEqual(C.valoresPorMes(d.analise, mis, C.marcaCombos(d, { sup: "LESTE" })).ligs, [4]);
});

test("base de cada arquivo (para o diário só substituir o acumulado da mesma base): a superintendência com mais valor", () => {
  const lagos = new C.LeituraArquivo(), leste = new C.LeituraArquivo();
  lagos.adiciona(linha(1, "03/11/2026", "500,00")); lagos.adiciona({ ...linha(2, "03/11/2026", "20,00"), zona: "16-SAO GONCALO" });
  leste.adiciona({ ...linha(3, "03/11/2026", "900,00"), zona: "16-SAO GONCALO" }); leste.adiciona({ ...linha(4, "03/11/2026", "300,00"), zona: "12-MARICA" });
  const eL = lagos.exporta(), eE = leste.exporta();
  assert.equal(C.supPrincipal(eL), "INTERIOR");
  assert.equal(C.supPrincipal(eE), "LESTE");
  // diário do Interior e acumulado da Leste no mesmo mês: os dois entram
  const a = new C.Agregador(), base = new Set(["INTERIOR|2026-11"]);
  a.junta(eL); a.junta(eE, (m) => !base.has(C.supPrincipal(eE) + "|" + m));
  const d = a.resultado(new Map());
  perto(C.totalDoMes(d, 0, C.marcaCombos(d, {}), C.mascaraAte(23, true)).valor, 500 + 20 + 900 + 300);
});

test("tabela do BI por matrícula: valor nos dias marcados com o desconto, dias e se pagou no mês anterior", () => {
  const perfis = new Map([["1|1", "Adimplente"]]);
  const a = new C.Agregador({ perfis });
  a.adiciona(linha(1, "01/09/2026", "80,00"));
  a.adiciona(linha(1, "01/10/2026", "100,00")); a.adiciona(linha(1, "02/10/2026", "50,00"));
  a.adiciona(linha(2, "02/10/2026", "200,00", { util: "202-PUBLICO MUNICIPAL" }));
  a.adiciona(linha(2, "05/10/2026", "999,00", { util: "202-PUBLICO MUNICIPAL" }));            // dia útil 3: fora dos dias 1 e 2
  const d = a.resultado(new Map([["2026-10", new Map([["1", 15]])]])), tudo = C.marcaCombos(d, {});
  const r = C.porMatricula(d.analise, d.combos, [1], [0], tudo, C.mascaraAte(2), null);
  assert.equal(r[0].sup, "INTERIOR");
  assert.deepEqual(r.map((x) => [x.lig, x.grupo, x.perfil, x.valor, x.dias, x.pagouAnt]),
    [[1, "RESIDENCIAL", "Adimplente", 135, 2, true], [2, "PUBLICO", R.SEM_PERFIL, 200, 1, false]]);
  assert.deepEqual(r.map((x) => x.contas), [2, 1]);
  // a soma bate com a tabela agregada nos mesmos dias
  perto(r.reduce((s, x) => s + x.valor, 0), C.totalDoMes(d, 1, tudo, C.mascaraAte(2)).valor);
  // contas pagas e clientes do mês anterior: somando as matrículas, dá a tabela do BI nos mesmos dias
  const bi = C.tabelaBI(d, tudo, C.mascaraAte(2)).filter((x) => x.mes === "2026-10");
  assert.equal(r.reduce((s, x) => s + x.contas, 0), bi.reduce((s, x) => s + x.contas, 0));
  assert.equal(r.filter((x) => x.pagouAnt).length, bi.reduce((s, x) => s + (x.clientesAnt || 0), 0));
  assert.deepEqual(C.porMatricula(d.analise, d.combos, [1], [0], tudo, C.mascaraAte(2), new Set([2])).map((x) => x.lig), [2]);
});

test("negociação: pagaram em todos os meses marcados e não pagaram no mês de referência", () => {
  const a = new C.Agregador();
  a.adiciona(linha(1, "01/07/2026", "100,00")); a.adiciona(linha(1, "03/08/2026", "50,00"));                       // jul e ago, não set
  a.adiciona(linha(2, "01/07/2026", "30,00"));                                                                    // só jul
  a.adiciona(linha(3, "01/07/2026", "10,00")); a.adiciona(linha(3, "03/08/2026", "10,00")); a.adiciona(linha(3, "01/09/2026", "10,00"));   // pagou set
  a.adiciona({ ...linha(4, "01/07/2026", "90,00"), zona: "16-SAO GONCALO" }); a.adiciona({ ...linha(4, "03/08/2026", "90,00"), zona: "16-SAO GONCALO" });
  const d = a.resultado(new Map()), mi = (m) => d.meses.indexOf(m), tudo = C.marcaCombos(d, {});
  const r = C.negociacao(d.analise, [mi("2026-07"), mi("2026-08")], mi("2026-09"), tudo);
  assert.deepEqual(r.map((x) => x.lig), [4, 1]);
  assert.deepEqual(r[1].vals, [100, 50]); perto(r[1].total, 150);
  assert.deepEqual(C.negociacao(d.analise, [mi("2026-07")], mi("2026-08"), tudo).map((x) => x.lig), [2]);   // jul e não ago
  assert.deepEqual(C.negociacao(d.analise, [mi("2026-07"), mi("2026-08")], mi("2026-09"), C.marcaCombos(d, { sup: "INTERIOR" })).map((x) => x.lig), [1]);
  assert.equal(C.negociacao(d.analise, [], mi("2026-09"), tudo).length, 0);
  const todos = C.negociacao(d.analise, [mi("2026-07"), mi("2026-08")], mi("2026-09"), tudo, true);   // com o indicativo
  assert.deepEqual(todos.map((x) => [x.lig, x.pagouRef]), [[4, false], [1, false], [3, true]]);
  perto(todos[2].valRef, 10);
  // pagou em pelo menos um (jul ou ago) e não pagou em nenhum de ago e set
  const algum = C.negociacao(d.analise, [mi("2026-07")], [mi("2026-08"), mi("2026-09")], tudo, false, null, "algum");
  assert.deepEqual(algum.map((x) => x.lig), [2]);
  const algum2 = C.negociacao(d.analise, [mi("2026-07"), mi("2026-08")], [mi("2026-09")], tudo, false, null, "algum");
  assert.deepEqual(algum2.map((x) => x.lig), [4, 1, 2]);
  assert.equal(algum2[2].mesesPagos, 1);
});

test("contas a receber: saldo por matrícula e faixa, cruzado com a arrecadação", () => {
  const reg = (lig, faixa, contas, saldo, extra = {}) => ({ lig, nome: "FULANO", contas, saldo, faixa, sitLig: "Ativa", tipo: "Hidrometrado",
    contato: "CPF", cidade: "RIO BONITO", ...extra });
  const rec = C.montaReceber([
    reg(1, "00 - A Vencer", 1, 50), reg(1, "01 - 30 Dias", 1, 100), reg(1, "366 Dias >>", 10, 1000),
    reg(2, "31 - 60 Dias", 2, 200, { sitLig: "Cortada", cidade: "CORDEIRO" }),
    reg(3, "00 - A Vencer", 1, 80),                                        // só a vencer: não é devedora
  ]);
  assert.equal(C.faixaNum("366 Dias >>"), 366); assert.equal(C.faixaNum("00 - A Vencer"), 0);
  const m1 = rec.get(1);
  perto(m1.vencido, 1100); perto(m1.aVencer, 50); assert.equal(m1.contasV, 11); assert.equal(m1.faixaMaxTxt, "366 Dias >>");
  // arrecadação: a 1 pagou em out/26; a 2 pagou só em jun/26
  const a = new C.Agregador();
  a.adiciona(linha(1, "01/10/2026", "30,00")); a.adiciona(linha(2, "01/06/2026", "40,00")); a.adiciona(linha(9, "01/07/2026", "1,00"));
  const d = a.resultado(new Map()), mi = d.meses.indexOf("2026-10");
  const r = C.analisaReceber(rec, d.analise, mi, () => true, d.meses);
  assert.equal(r.tot.matriculas, 3); assert.equal(r.tot.devedoras, 2); perto(r.tot.vencido, 1300); perto(r.tot.aVencer, 130);
  assert.deepEqual([r.pagaram.matriculas, r.pagaram.vencido, r.pagaram.valor], [1, 1100, 30]);
  assert.deepEqual([r.sem3.matriculas, r.sem3.vencido], [1, 200]);           // a 2: último pagamento em jun (antes de ago)
  assert.deepEqual(r.porFaixa.map((f) => f.num), [0, 1, 31, 366]);
  assert.equal(r.porSit[0].nome, "Ativa"); perto(r.porSit[0].saldo, 1100);
  assert.deepEqual(r.lista.map((x) => x.lig), [1, 2, 3]);
  assert.equal(r.lista[1].ultimo, d.meses.indexOf("2026-06"));
  assert.equal(C.analisaReceber(rec, d.analise, mi, (x) => x.cidade === "CORDEIRO", d.meses).tot.matriculas, 1);
});

test("base de oportunidades: colunas da base de contas a receber e situação da ligação num padrão só", () => {
  assert.equal(C.situacaoPadrao("A-Ativa"), "Ativa");
  assert.equal(C.situacaoPadrao("CP-CORTE PEDIDO"), "Corte Pedido");
  assert.equal(C.situacaoPadrao("Cortada"), "Cortada");
  const reg = (lig, faixa, contas, saldo, sitLig = "Cortada") => ({ lig, contas, saldo, faixa, sitLig, cidade: "RIO BONITO" });
  const rec = C.montaReceber([reg(1, "00 - A Vencer", 1, 50), reg(1, "31 - 60 Dias", 2, 200), reg(1, "366 Dias >>", 3, 300), reg(2, "00 - A Vencer", 1, 80, "Ativa")]);
  // na base: só o saldo vencido (sem o a vencer); a situação dela vale mesmo diferente da do faturamento
  assert.deepEqual(C.colunasReceber(rec.get(1), "A-Ativa"), { saldo: 500, sit: "Cortada" });
  assert.deepEqual(C.colunasReceber(rec.get(2), "A-Ativa"), { saldo: 0, sit: "Ativa" });            // só a vencer: vencido 0
  // fora da base: a do faturamento, no padrão da base
  assert.deepEqual(C.colunasReceber(undefined, "A-Ativa"), { saldo: null, sit: "Ativa" });
  assert.deepEqual(C.colunasReceber(undefined, ""), { saldo: null, sit: "" });
});

test("fechamento: com o último dia útil marcado, entram os dias úteis seguintes dos meses mais longos", () => {
  const ate21 = C.mascaraAte(21, true);
  assert.deepEqual(C.diasDaMascara(C.estendeSel(ate21, 21)), [...Array(24).keys()]);          // 0 e 1 a 23
  assert.equal(C.estendeSel(C.mascaraAte(13), 21), C.mascaraAte(13));                          // mês em andamento: igual
  assert.deepEqual(C.diasDaMascara(C.estendeSel(1 << 21, 21)), [21, 22, 23]);                  // só o último dia: também
  assert.deepEqual(C.diasDaMascara(C.estendeSel((1 << 5) | (1 << 22), 21)), [5, 22]);          // 22 marcado à mão vale
  // julho/2026 (23 dias úteis) comparado com outubro/2026 (21) fechado: entram os dias 22 e 23 de julho
  const a = new C.Agregador();
  a.adiciona(linha(1, "30/07/2026", "100,00")); a.adiciona(linha(2, "31/07/2026", "50,00"));   // 22º e 23º dias úteis de julho
  a.adiciona(linha(3, "01/07/2026", "10,00")); a.adiciona(linha(4, "30/10/2026", "7,00"));     // 1º de julho e 21º de outubro
  const d = a.resultado(new Map()), tudo = C.marcaCombos(d, {}), jul = d.meses.indexOf("2026-07");
  assert.equal(C.calendario("2026-07").uteis, 23);
  perto(C.totalDoMes(d, jul, tudo, C.mascaraAte(21)).valor, 10);
  perto(C.totalDoMes(d, jul, tudo, C.estendeSel(C.mascaraAte(21), 21)).valor, 160);
});

test("filtros de vários itens: listas de superintendências, cidades e subcategorias", () => {
  const a = new C.Agregador();
  a.adiciona(linha(1, "01/10/2026", "10,00"));                                                        // Rio Bonito, Interior
  a.adiciona({ ...linha(2, "01/10/2026", "20,00"), zona: "7-CORDEIRO" });                            // Cordeiro, Interior
  a.adiciona({ ...linha(3, "01/10/2026", "40,00"), zona: "16-SAO GONCALO" });                        // São Gonçalo, Leste
  a.adiciona({ ...linha(4, "01/10/2026", "80,00"), util: "200-COMERCIAL" });                         // Rio Bonito, Comercial
  const d = a.resultado(new Map()), mi = d.meses.indexOf("2026-10"), sel = 1 << 1;
  const tot = (f) => C.totalDoMes(d, mi, C.marcaCombos(d, f), sel).valor;
  perto(tot({}), 150);
  perto(tot({ sup: [] }), 150);                                                                       // lista vazia = todas
  perto(tot({ sup: ["INTERIOR", "LESTE"] }), 150);
  perto(tot({ cidade: ["RIO BONITO", "CORDEIRO"] }), 110);
  perto(tot({ cidade: ["RIO BONITO"], grupo: ["RESIDENCIAL"] }), 10);
  perto(tot({ sup: "LESTE" }), 40);                                                                   // um valor só continua valendo
});

test("superintendência: Interior pela cidade; cidades da Leste pelo cadastro (SUP FINAL); Magé fora", () => {
  assert.equal(R.supDoCadastro("LAGOS"), "INTERIOR");
  assert.equal(R.supDoCadastro(" Leste "), "LESTE");
  assert.equal(R.supDoCadastro("'-"), "");
  assert.equal(C.zonaInfo("11-MAGE")[1], R.SEM_SUP);
  for (const z of ["19-TANGUA", "16-SAO GONCALO", "12-MARICA", "9-ITABORAI", "18-SAQUAREMA", "1-RIO DE JANEIRO", "1-RIO DE JANEIRO - A"]) assert.equal(C.zonaInfo(z)[1], "LESTE");
  const cad = new Map([[C.ligacao("1"), "INTERIOR"], [C.ligacao("2"), "LESTE"], [C.ligacao("3"), "CAPITAL"], [C.ligacao("6"), "LESTE"]]);
  const monta = (cadastro) => {
    const l = new C.LeituraArquivo(null, cadastro);
    for (const lig of [1, 2, 3, 4]) l.adiciona(linha(lig, "01/10/2026", `${lig}0,00`));             // Rio Bonito (Interior): 100, o cadastro não vale
    for (const lig of [1, 2, 3, 5]) l.adiciona(linha(lig, "01/10/2026", `${lig},00`, { zona: "1-RIO DE JANEIRO" }));   // Rio: só a 2 (e a 1, Interior no cadastro) na Leste
    l.adiciona(linha(6, "01/10/2026", "7,00", { zona: "11-MAGE" }));                                // Magé: Sem SUP, mesmo Leste no cadastro
    const a = new C.Agregador(); a.junta(l.exporta()); return a.resultado(new Map());
  };
  const tot = (d, sup) => C.totalDoMes(d, d.meses.indexOf("2026-10"), C.marcaCombos(d, { sup }), 1 << 1).valor;
  const d = monta(cad);
  perto(tot(d, "INTERIOR"), 100); perto(tot(d, "LESTE"), 1 + 2); perto(tot(d, "CAPITAL"), 3); perto(tot(d, R.SEM_SUP), 5 + 7);
  const semCad = monta(null);
  perto(tot(semCad, "INTERIOR"), 100); perto(tot(semCad, "LESTE"), 11); perto(tot(semCad, R.SEM_SUP), 7);   // sem cadastro: pela cidade
});

test("cache de arquivo: vale enquanto o cadastro disser o mesmo das ligações consultadas", () => {
  const cad = new Map([[C.ligacao("2"), "LESTE"]]);
  const l = new C.LeituraArquivo(null, cad);
  l.adiciona(linha(1, "01/10/2026", "10,00"));                                   // Interior: não consulta o cadastro
  l.adiciona(linha(2, "01/10/2026", "5,00", { zona: "9-ITABORAI" }));
  l.adiciona(linha(3, "01/10/2026", "5,00", { zona: "9-ITABORAI" }));            // fora do cadastro
  const exp = l.exporta();
  assert.equal(C.cadastroConfere(exp, new Map([[C.ligacao("2"), "LESTE"], [C.ligacao("9"), "X"]])), true);   // outras ligações mudaram: vale
  assert.equal(C.cadastroConfere(exp, new Map([[C.ligacao("2"), "LESTE"], [C.ligacao("3"), "LESTE"]])), false);   // a 3 entrou no cadastro
  assert.equal(C.cadastroConfere(exp, new Map([[C.ligacao("2"), "CAPITAL"]])), false);
  assert.equal(C.cadastroConfere(exp, new Map()), false);                        // sem cadastro agora
  assert.equal(C.cadastroConfere(new C.LeituraArquivo().exporta(), new Map()), true);
});

test("projeção pelos dias úteis restantes: ritmo dos dias que faltam, com peso maior nos meses com os mesmos dias úteis", () => {
  // out/2026 tem 21 dias úteis; set/2026 (22) e ago/2026 (21): em cada mês, R$ 10 por dia útil até o 5º e R$ 20 depois
  const l = new C.LeituraArquivo(null);
  for (const mes of ["2026-08", "2026-09"]) {
    const cal = C.calendario(mes);
    for (let k = 1; k <= cal.uteis; k++) {
      const iso = cal.dataDoDia[k], br = iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);
      l.adiciona(linha(100 + k, br, k <= 5 ? "10,00" : "20,00"));
    }
  }
  const calO = C.calendario("2026-10");
  for (let k = 1; k <= 5; k++) { const iso = calO.dataDoDia[k]; l.adiciona(linha(100 + k, iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4), "12,00")); }
  const a = new C.Agregador(); a.junta(l.exporta()); const d = a.resultado(new Map());
  const sel = C.mascaraAte(5), r = C.fracaoDiasRestantes(d, "2026-10", C.marcaCombos(d, {}), sel, () => "T");
  assert.equal(r.n, 5); assert.equal(r.falta, calO.uteis - 5);
  perto(r.k.get("T"), 2);                                   // depois do 5º dia útil, cada dia rende 2× um dia do começo
  const A = 60, proj = A / r.fr.get("T");
  perto(proj, A + (calO.uteis - 5) * 12 * 2);               // 60 + dias que faltam × R$ 12 × 2
  assert.deepEqual(r.meses.map((m) => [m.mes, m.peso]), [["2026-08", C.calendario("2026-08").uteis === calO.uteis ? 3 : 1], ["2026-09", C.calendario("2026-09").uteis === calO.uteis ? 3 : 1]]);
});

test("negociação só nos dias úteis marcados: pagou nesses dias dos meses marcados e não pagou nesses dias na referência", () => {
  const br = (iso) => iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);
  const dia = (mes, k) => br(C.calendario(mes).dataDoDia[k]);
  const l = new C.LeituraArquivo(null);
  for (const mes of ["2026-08", "2026-09", "2026-10"]) {
    l.adiciona(linha(1, dia(mes, 1), "10,00"));          // 1: paga no 1º dia útil
    l.adiciona(linha(2, dia(mes, 5), "20,00"));          // 2: paga no 5º dia útil (fora dos dias 1 a 2)
  }
  l.adiciona(linha(1, dia("2026-11", 8), "10,00"));      // em nov, a 1 só paga no 8º dia útil (fora dos dias marcados)
  const a = new C.Agregador(); a.junta(l.exporta()); const d = a.resultado(new Map());
  const mi = (m) => d.meses.indexOf(m), an = a.analise || d.analise;
  const pag = ["2026-08", "2026-09", "2026-10"].map(mi);
  const tudo = C.negociacao(an, pag, mi("2026-11"), null, false).map((x) => x.lig);
  const dias = C.negociacao(an, pag, mi("2026-11"), null, false, C.mascaraAte(2)).map((x) => x.lig);
  assert.deepEqual(tudo.sort(), [2]);                    // mês inteiro: a 1 pagou em nov (no 8º dia), sai
  assert.deepEqual(dias, [1]);                           // só dias 1 a 2: a 1 pagou nesses dias e não pagou neles em nov; a 2 nunca pagou neles
});

test("perfil congelado e atualizado: a combinação guarda os dois, e a matrícula fora do atualizado fica Sem perfil", () => {
  const cong = new Map([["1|1", "Adimplente"], ["2|1", "Inadimplente"]]), atu = new Map([["1|1", "Inadimplente"]]);
  const l = new C.LeituraArquivo(cong, null, atu);
  l.adiciona(linha(1, "01/10/2026", "10,00")); l.adiciona(linha(2, "01/10/2026", "20,00"));
  const a = new C.Agregador(); a.junta(l.exporta()); const d = a.resultado(new Map());
  const de = (lig) => d.combos.find((c) => c.perfilCong === (lig === 1 ? "Adimplente" : "Inadimplente"));
  assert.deepEqual([de(1).perfil, de(1).perfilAtu], ["Adimplente", "Inadimplente"]);
  assert.deepEqual([de(2).perfil, de(2).perfilAtu], ["Inadimplente", R.SEM_PERFIL]);
  const sem = new C.LeituraArquivo(cong); sem.adiciona(linha(1, "01/10/2026", "10,00"));
  const b = new C.Agregador(); b.junta(sem.exporta()); assert.equal(b.resultado(new Map()).combos[0].perfilAtu, null);   // sem arquivo atualizado
});

test("prints do One page por OCR: números, prévia e BI", () => {
  assert.equal(C.ocrNumero("1.085.817"), 1085817); assert.equal(C.ocrNumero("-7.442"), -7442); assert.equal(C.ocrNumero("4,391"), 4391);
  assert.equal(C.ocrNumero("O5"), 5); assert.equal(C.ocrNumero("o"), 0); assert.equal(C.ocrNumero("-29,8%"), null);
  assert.equal(C.ocrReais("4,852,89"), 4852.89); assert.equal(C.ocrReais("23.276,31"), 23276.31);
  const w = (t, x, y) => ({ t, x0: x - 20, x1: x + 20, y0: y - 5, y1: y + 5 });
  // prévia: cabeçalho, 3 dias (o do meio sem a data legível) e o acumulado
  const P = C.lePrintPrevia([
    w("Dia", 50, 10), w("Realizado", 300, 10), w("Desconto", 400, 10), w("Pagantes", 500, 10), w("Faturas", 600, 10), w("Economias", 700, 10),
    w("03/nov", 50, 50), w("100.000", 300, 50), w("-10", 400, 50), w("10", 500, 50), w("12", 600, 50), w("11", 700, 50),
    w("200.000", 300, 70), w("20", 500, 70), w("24", 600, 70), w("22", 700, 70),
    w("O5/nov", 50, 90), w("o", 300, 90), w("06/nov", 50, 110),
    w("Acumulado", 50, 200), w("até", 100, 200), w("04/nov", 150, 200), w("300.000", 300, 200), w("30", 500, 215), w("36", 600, 215), w("33", 700, 215),
  ], 2026);
  assert.equal(P.mes, "2026-11"); assert.equal(P.ate, "2026-11-04");
  assert.deepEqual(P.dias["2026-11-04"], { realizado: 200000, pagantes: 20, faturas: 24, economias: 22 });
  assert.deepEqual([P.acum.realizado, P.acum.pagantes, P.acum.faturas, P.acum.economias, P.acum.desconto], [300000, 30, 36, 33, -10]);
  assert.ok(P.conferencia.every((c) => c.ok));
  // BI: o "R$5" a mais (R$524,77 no lugar de R$24,77) sai pela ordem decrescente
  const B = C.lePrintBI([
    w("PAGANTES", 100, 10), w("100000001_A", 40, 50), w("R$34,87", 500, 50), w("Mil", 560, 50), w("100000002_B", 40, 80), w("R$524,77", 500, 80), w("Mil", 560, 80),
    w("PAGOU", 100, 150), w("100000003", 40, 200), w("HOSPITAL", 120, 200), w("R$", 450, 200), w("23.276,31", 500, 200), w("16/11/2026", 600, 200),
  ]);
  assert.deepEqual(B.pagantes.map((x) => [x.lig, x.valor]), [["100000001", 34870], ["100000002", 24770]]);
  assert.deepEqual(B.naoPagou.map((x) => [x.lig, x.nome, x.valor, x.venc]), [["100000003", "HOSPITAL", 23276.31, "2026-11-16"]]);
});
