// Análise SÓ DE LEITURA do ficheiro de produtos da Esdemarca (Daisycon, campanha 22083, ficheiro "Fashion" para Portugal).
// Não escreve na base de dados, não toca no site. Só descarrega o ficheiro, conta e imprime um resumo.
// Uso: ESDEMARCA_FEED_URL=<endereço> node scripts/explore-esdemarca.mjs

const URL_FEED = process.env.ESDEMARCA_FEED_URL;
if (!URL_FEED) {
  console.error('Falta o segredo ESDEMARCA_FEED_URL.');
  process.exit(1);
}

// ---------- leitor de CSV em streaming (separador ;, aspas duplas, quebras de linha dentro de aspas) ----------
async function* lerLinhas(stream) {
  const decoder = new TextDecoder('utf-8');
  let campo = '';
  let linha = [];
  let dentroAspas = false;
  let aspasPendentes = false; // vimos uma aspa dentro de aspas; pode ser fecho ou aspa escapada
  const emitirCampo = () => { linha.push(campo); campo = ''; };

  const processar = function* (texto) {
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (aspasPendentes) {
        aspasPendentes = false;
        if (c === '"') { campo += '"'; continue; }
        dentroAspas = false; // era fecho
      }
      if (dentroAspas) {
        if (c === '"') aspasPendentes = true;
        else campo += c;
      } else if (c === '"') {
        dentroAspas = true;
      } else if (c === ';') {
        emitirCampo();
      } else if (c === '\n') {
        emitirCampo();
        yield linha;
        linha = [];
      } else if (c === '\r') {
        // ignora
      } else {
        campo += c;
      }
    }
  };

  for await (const pedaco of stream) {
    yield* processar(decoder.decode(pedaco, { stream: true }));
  }
  yield* processar(decoder.decode());
  if (aspasPendentes) { aspasPendentes = false; dentroAspas = false; }
  if (campo !== '' || linha.length) { linha.push(campo); yield linha; }
}

// ---------- contadores ----------
const inc = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
const topo = (m, n = 25) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
const num = (s) => { const v = parseFloat(String(s ?? '').replace(',', '.')); return Number.isFinite(v) ? v : null; };
const idProduto = (l, sku) => null; // não se sabe ainda como a loja identifica um artigo: agrupa-se por marca+modelo+cor (ver mais abaixo)
const EH_TENIS = /(t[eê]nis|sapatilh|sneaker|zapatilla|trainer|running|baskets|calçado desportivo|calcado desportivo)/i;
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '-');

const linhasTotal = { n: 0 };
const categorias = new Map();
const cabecalho = [];
const preenchido = new Map(); // coluna -> nº de linhas com valor (todas as linhas)
const preenchidoTenis = new Map();

const prodAll = new Set();
const prodTenis = new Set();
const marcasTenis = new Map(); // marca -> set de produtos
const marcasTodas = new Map();
const tamanhosTenis = new Map();
const tamanhosEstranhos = new Map();
const generoTenis = new Map();
const wiVistos = new Map();
const moedas = new Map();
const entregaTenis = new Map();
const portesTenis = new Map();
const stockTenis = { comStock: 0, semStock: 0 };
const descontoTenis = { comDesconto: 0, semDesconto: 0 };
const precos = [];
const catPathTenis = new Map();
const catPathTodas = new Map();
const catTenisCand = new Map();
const tenisPorProduto = new Map(); // id -> {marca, titulo, preco, linhas}
const exemplos = [];
const tituloExemplosSapatilhas = new Map();
const palavrasExcluir = /(sand[aá]lia|chinelo|chinelos|bota|botas|botins|botim|sabrina|sapato de sal|mocassim|tamanco|pantufa|chinelas)/i;
let tenisSuspeitos = 0;
const suspeitosExemplos = [];

// ---------- descarregar para o disco (com repetições) e espreitar o início ----------
import { execFileSync } from 'node:child_process';
import { createReadStream, statSync, readFileSync, openSync, readSync, closeSync } from 'node:fs';
const FICHEIRO = '/tmp/esdemarca-feed.dat';
let descarregado = false;
for (let tentativa = 1; tentativa <= 5 && !descarregado; tentativa++) {
  try {
    execFileSync('curl', ['-sS', '-L', '--compressed', '--retry', '5', '--retry-all-errors', '--retry-delay', '3',
      '--connect-timeout', '30', '--max-time', '900', '-D', '/tmp/esdemarca-headers.txt', '-o', FICHEIRO, URL_FEED], { stdio: ['ignore', 'inherit', 'inherit'] });
    descarregado = true;
  } catch (e) {
    console.log(`Tentativa ${tentativa} falhou (código ${e.status}).`);
    try { console.log(`  já recebidos: ${statSync(FICHEIRO).size} bytes`); } catch {}
  }
}
if (!descarregado) { console.error('Não consegui descarregar o ficheiro completo.'); process.exit(1); }
const tamanho = statSync(FICHEIRO).size;
console.log(`Ficheiro descarregado: ${tamanho} bytes`);
try { console.log('Cabeçalhos da resposta:\n' + readFileSync('/tmp/esdemarca-headers.txt', 'utf8').split('\n').filter((l) => /^(HTTP|content-type|content-encoding|content-length|content-disposition)/i.test(l)).join('\n')); } catch {}
const fd = openSync(FICHEIRO, 'r');
const buf = Buffer.alloc(700);
const lidos = readSync(fd, buf, 0, 700, 0);
closeSync(fd);
const inicio = buf.slice(0, lidos).toString('utf8');
console.log('--- primeiros 700 caracteres ---\n' + inicio.replace(/pid=[0-9a-f]+/g, 'pid=…') + '\n--- fim do início ---');
const ehXml = inicio.trimStart().startsWith('<');
if (!ehXml && !inicio.includes(';')) {
  console.error('Formato desconhecido (nem XML nem CSV com ";").');
  process.exit(2);
}
console.log(`Formato detetado: ${ehXml ? 'XML' : 'CSV'}`);

// ---------- leitor de XML em streaming: <product_info><campo><![CDATA[valor]]></campo>...</product_info> ----------
let amostrasBrutas = 0;
const desescapar = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
async function* lerXml(stream) {
  const decoder = new TextDecoder('utf-8');
  let resto = '';
  let cabecalhoEnviado = false;
  const campoRe = /<([a-zA-Z_0-9]+)(?:\/>|>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/\1>)/g;
  const extrair = function* (texto) {
    let pos;
    while ((pos = resto.indexOf('</product_info>')) !== -1) {
      const bloco = resto.slice(0, pos);
      resto = resto.slice(pos + '</product_info>'.length);
      if (amostrasBrutas < 3 && EH_TENIS.test(bloco.replace(/<description>[\s\S]*?<\/description>/, '').slice(0, 3000))) {
        amostrasBrutas++;
        console.log(`--- BLOCO XML BRUTO ${amostrasBrutas} (texto longo encurtado) ---`);
        console.log(bloco.replace(/pid=[0-9a-f]+/g, 'pid=\u2026').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (m, t) => '<![CDATA[' + (t.length > 90 ? t.slice(0, 90) + '\u2026' : t) + ']]>').slice(0, 7000));
        console.log('--- FIM DO BLOCO ---');
      }
      const campos = {};
      campoRe.lastIndex = 0;
      let m;
      while ((m = campoRe.exec(bloco)) !== null) {
        if (campos[m[1]] === undefined) campos[m[1]] = m[2] !== undefined ? m[2] : desescapar(m[3] ?? ''); // a primeira ocorrência ganha (evita campos aninhados com o mesmo nome)
      }
      if (!cabecalhoEnviado) { cabecalhoEnviado = true; xmlNomes = Object.keys(campos); yield xmlNomes; }
      yield xmlNomes.map((n) => campos[n] ?? '');
    }
  };
  let xmlNomes = [];
  for await (const pedaco of stream) {
    resto += decoder.decode(pedaco, { stream: true });
    yield* extrair();
  }
  resto += decoder.decode();
  yield* extrair();
}
const resposta = { body: createReadStream(FICHEIRO) };
const leitor = ehXml ? lerXml : lerLinhas;

let col = {};
for await (const f of leitor(resposta.body)) {
  if (!cabecalho.length) {
    f.forEach((nome, i) => { cabecalho.push(nome); col[nome] = i; });
    continue;
  }
  if (f.length < 5) continue;
  linhasTotal.n++;
  const g = (nome) => (f[col[nome]] ?? '').trim();

  const categoria = g('category');
  const marca = g('brand');
  const link = g('link');
  const sku = g('sku');
  const id = [marca, g('model') || g('title'), g('color_primary')].join('|').toLowerCase();

  inc(categorias, categoria || '(vazio)');
  if (id) prodAll.add(id);
  inc(marcasTodas, marca || '(vazio)');
  inc(moedas, g('currency') || '(vazio)');
  const wi = /[?&]wi=(\d+)/.exec(link);
  inc(wiVistos, wi ? wi[1] : '(sem wi)');

  cabecalho.forEach((nome, i) => { if ((f[i] ?? '').trim() !== '') inc(preenchido, nome); });

  inc(catPathTodas, g('category_path') || '(vazio)');
  if (!EH_TENIS.test(categoria + ' ' + g('category_path') + ' ' + g('title'))) continue;
  inc(catTenisCand, categoria + ' | ' + g('category_path'));

  // ----- ténis -----
  cabecalho.forEach((nome, i) => { if ((f[i] ?? '').trim() !== '') inc(preenchidoTenis, nome); });
  if (id) {
    prodTenis.add(id);
    if (!marcasTenis.has(marca)) marcasTenis.set(marca, new Set());
    marcasTenis.get(marca).add(id);
  }
  const tam = g('size');
  inc(tamanhosTenis, tam || '(vazio)');
  if (tam && !/^(1[6-9]|[2-5]\d)([ ]?(1\/3|2\/3|1\/2)|[.,]5)?$/.test(tam)) inc(tamanhosEstranhos, tam);
  inc(generoTenis, g('gender_target') || '(vazio)');
  inc(entregaTenis, g('delivery_time') || '(vazio)');
  inc(portesTenis, g('price_shipping') || '(vazio)');
  inc(catPathTenis, g('category_path') || '(vazio)');
  if (g('in_stock') === 'true') stockTenis.comStock++; else stockTenis.semStock++;
  if (g('discount') === 'true') descontoTenis.comDesconto++; else descontoTenis.semDesconto++;
  const p = num(g('price'));
  if (p !== null) precos.push(p);

  const titulo = g('title');
  if (palavrasExcluir.test(titulo) || palavrasExcluir.test(g('category_path'))) {
    tenisSuspeitos++;
    if (suspeitosExemplos.length < 15) suspeitosExemplos.push(`${titulo} | ${g('category_path')}`);
  }

  if (id) {
    const e = tenisPorProduto.get(id) || { marca, titulo, preco: p, linhas: 0, cor: g('color_primary'), imagem: g('image_large') || g('image_default'), modelo: g('model') };
    e.linhas++;
    tenisPorProduto.set(id, e);
  }
  if (exemplos.length < 6 && g('in_stock') === 'true') {
    // sem o link de afiliado completo no registo (por segurança dos registos), mostramos só o caminho
    exemplos.push({
      marca, titulo, cor: g('color_primary'), tamanho: tam, preco: g('price'), preco_antigo: g('price_old'),
      genero: g('gender_target'), stock: g('in_stock_amount'), entrega: g('delivery_description'),
      material: g('material_description'), ean: g('ean') ? 'sim' : 'não', caminho_loja: (/dl=([^&]+)/.exec(link) || [])[1] || '',
      tem_imagem_grande: g('image_large') ? 'sim' : 'não',
    });
  }
}

// ---------- relatório ----------
const L = (...a) => console.log(...a);
const secao = (t) => L(`\n===== ${t} =====`);

secao('VISÃO GERAL');
L(`Linhas no ficheiro (uma por tamanho): ${linhasTotal.n}`);
L(`Artigos distintos (todas as categorias, por marca+modelo+cor): ${prodAll.size}`);
L(`Colunas: ${cabecalho.length} -> ${cabecalho.join(', ')}`);
L(`Moedas: ${JSON.stringify(topo(moedas))}`);
L(`Identificador de site (wi) nos links: ${JSON.stringify(topo(wiVistos))}  (esperado: 452914 = Parjusto)`);

secao('CATEGORIAS (linhas)');
for (const [k, v] of topo(categorias, 60)) L(`${String(v).padStart(8)}  ${k}`);

secao('CAMINHOS DE CATEGORIA (todas as linhas, top 60)');
for (const [k, v] of topo(catPathTodas, 60)) L(`${String(v).padStart(8)}  ${k}`);

secao('CANDIDATOS A TÉNIS: categoria | caminho (top 40)');
for (const [k, v] of topo(catTenisCand, 40)) L(`${String(v).padStart(8)}  ${k}`);

secao('TÉNIS (candidatos pela categoria, caminho ou título)');
L(`Linhas (tamanhos): ${[...tamanhosTenis.values()].reduce((a, b) => a + b, 0)}`);
L(`Artigos distintos: ${prodTenis.size}`);
L(`Com stock: ${stockTenis.comStock} linhas | sem stock: ${stockTenis.semStock} linhas`);
L(`Com desconto: ${descontoTenis.comDesconto} linhas | sem: ${descontoTenis.semDesconto} linhas`);
if (precos.length) {
  precos.sort((a, b) => a - b);
  const q = (x) => precos[Math.floor((precos.length - 1) * x)];
  L(`Preço (€): mínimo ${q(0)} | 25% ${q(0.25)} | mediana ${q(0.5)} | 75% ${q(0.75)} | máximo ${q(1)}`);
}
L(`Género: ${JSON.stringify(topo(generoTenis))}`);
L(`Prazo de entrega (dias): ${JSON.stringify(topo(entregaTenis, 10))}`);
L(`Portes (€): ${JSON.stringify(topo(portesTenis, 10))}`);
L(`Caminhos de categoria: ${JSON.stringify(topo(catPathTenis, 10))}`);

secao('MARCAS DE TÉNIS (nº de artigos)');
const mt = [...marcasTenis.entries()].map(([m, s]) => [m, s.size]).sort((a, b) => b[1] - a[1]);
L(`Total de marcas: ${mt.length}`);
for (const [m, n] of mt.slice(0, 60)) L(`${String(n).padStart(7)}  ${m}`);

secao('TAMANHOS DE TÉNIS (linhas)');
const tams = [...tamanhosTenis.entries()].sort((a, b) => b[1] - a[1]);
for (const [t, n] of tams.slice(0, 60)) L(`${String(n).padStart(7)}  "${t}"`);
L(`Tamanhos que o Parjusto NÃO aceitaria à partida: ${JSON.stringify(topo(tamanhosEstranhos, 40))}`);

secao('POSSÍVEIS INTRUSOS NOS TÉNIS (sandálias, botas, etc. no título/caminho)');
L(`Linhas suspeitas: ${tenisSuspeitos}`);
suspeitosExemplos.forEach((e) => L(' -', e));

secao('PREENCHIMENTO DAS COLUNAS (só ténis)');
const totalTenis = [...tamanhosTenis.values()].reduce((a, b) => a + b, 0);
for (const nome of cabecalho) L(`${nome.padEnd(22)} ${pct(preenchidoTenis.get(nome) || 0, totalTenis)}`);

secao('EXEMPLOS (ténis com stock)');
exemplos.forEach((e) => L(JSON.stringify(e)));

secao('ARTIGOS COM MAIS TAMANHOS (ténis)');
[...tenisPorProduto.entries()].sort((a, b) => b[1].linhas - a[1].linhas).slice(0, 8)
  .forEach(([id, e]) => L(`${id} | ${e.marca} | ${e.titulo} | ${e.preco}€ | ${e.linhas} tamanhos`));

L('\nFim da análise. Nada foi escrito no site nem na base de dados.');
