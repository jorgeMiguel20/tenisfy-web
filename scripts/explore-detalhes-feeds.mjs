// scripts/explore-detalhes-feeds.mjs
//
// SÓ LEITURA: vê o que os ficheiros da Spartoo (Daisycon 19559) e da
// Esdemarca (Daisycon 22083) dizem sobre material, sola, fecho e ajuste dos
// ténis. Não escreve na base de dados nem mexe no site. Imprime um resumo
// (sem endereços) no registo e no resumo da execução.
// Variáveis: STORE ("spartoo" ou "esdemarca") e o endereço do ficheiro em
// SPARTOO_FEED_URL / ESDEMARCA_FEED_URL (vêm dos "secrets" do repositório).
import { execFileSync } from 'node:child_process'
import { createReadStream, statSync } from 'node:fs'

const STORE = process.env.STORE
const FEED_URL = STORE === 'spartoo' ? process.env.SPARTOO_FEED_URL : STORE === 'esdemarca' ? process.env.ESDEMARCA_FEED_URL : null
if (!FEED_URL) { console.error('Falta STORE (spartoo/esdemarca) ou o endereço do ficheiro'); process.exit(1) }
const CATEGORIES = new Set((process.env.SHOP_CATEGORIES || (STORE === 'spartoo' ? 'Tênis' : 'Sapatos')).split(',').map((c) => c.trim().toLowerCase()))
const FILE = '/tmp/feed-detalhes.dat'
const clean = (v, n = 300) => String(v ?? '').replace(/https?:\/\/\S+/g, '[url]').replace(/\s+/g, ' ').trim().slice(0, n)
const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n }

function download() {
  for (let a = 1; a <= 5; a++) {
    try {
      execFileSync('curl', ['-sS', '-L', '--compressed', '--retry', '5', '--retry-all-errors', '--retry-delay', '3', '--connect-timeout', '30', '--max-time', '900', '-o', FILE, FEED_URL], { stdio: ['ignore', 'inherit', 'inherit'] })
      console.log(`Ficheiro descarregado: ${statSync(FILE).size} bytes`)
      return
    } catch (e) { console.log(`Tentativa ${a} falhou (código ${e.status})`) }
  }
  throw new Error('Não consegui descarregar o ficheiro')
}

const unescapeXml = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const FIELD_RE = /<([a-zA-Z_0-9]+)(?:\/>|>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/\1>)/g
function parseBlock(block) {
  const flat = block.replace(/<images>[\s\S]*?<\/images>/, '')
  const f = {}
  FIELD_RE.lastIndex = 0
  let m
  while ((m = FIELD_RE.exec(flat)) !== null) if (f[m[1]] === undefined) f[m[1]] = m[2] !== undefined ? m[2] : unescapeXml(m[3] ?? '')
  return f
}
async function* products() {
  const decoder = new TextDecoder('utf-8')
  let rest = ''
  const extract = function* () {
    let pos
    while ((pos = rest.indexOf('</product_info>')) !== -1) {
      const block = rest.slice(0, pos)
      rest = rest.slice(pos + '</product_info>'.length)
      yield parseBlock(block)
    }
  }
  for await (const chunk of createReadStream(FILE)) { rest += decoder.decode(chunk, { stream: true }); yield* extract() }
  rest += decoder.decode()
  yield* extract()
}

// Palavras que indicam sola / fecho / ajuste nos textos (só para CONTAR e mostrar exemplos)
const TOPICS = {
  fecho_atacadores: /atacador|cord[õo]es|cordao|cordões|laces?\b/i,
  fecho_velcro: /velcro|aderente|strap|tira\b/i,
  fecho_elastico: /el[áa]stic|slip[- ]?on/i,
  fecho_ziper: /z[ií]p|fecho (de )?(correr|[ée]clair)|zipper/i,
  sola: /\bsola\b|sole\b|solado|entresola|palmilha|borracha|\bEVA\b/i,
  ajuste: /ajuste|largura|largo|estreito|medida|tamanho (pequeno|grande)|cai\b|corte/i,
  material: /couro|pele|camur|t[êe]xtil|malha|tecido|sint[ée]tic|lona|mesh|nylon|poli[ée]ster/i,
}

download()
const filled = {}, tags = {}, topicHits = {}, valueTops = {}
const seen = new Set()
const samples = []
let rows = 0, articles = 0
for await (const p of products()) {
  rows++
  if (!CATEGORIES.has(String(p.category || '').trim().toLowerCase())) continue
  const key = `${p.brand}|${p.title}|${p.color}`
  if (seen.has(key)) continue
  seen.add(key)
  articles++
  for (const [k, v] of Object.entries(p)) {
    inc(tags, k)
    if (String(v ?? '').trim() && String(v).trim() !== '0' && String(v).trim() !== '-') inc(filled, k)
    // campos curtos que parecem atributos: guarda os valores mais comuns
    if (v && String(v).length <= 40 && !/^(link|image|ean|sku|price|id|size|title|url)/i.test(k)) { (valueTops[k] ||= {})[v] = (valueTops[k][v] || 0) + 1 }
  }
  const text = [p.description, p.description_short, p.short_description, p.title].filter(Boolean).join(' | ')
  for (const [t, re] of Object.entries(TOPICS)) if (re.test(text)) inc(topicHits, t)
  if (samples.length < 6 && articles % 700 === 1) samples.push(p)
}

console.log(`\nLoja: ${STORE} | linhas no ficheiro: ${rows} | artigos (modelo+cor) da categoria: ${articles}`)
console.log('\nCAMPOS (artigos com o campo preenchido):')
for (const [k, n] of Object.entries(filled).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(28)} ${String(n).padStart(7)} / ${articles}`)
console.log('\nPALAVRAS-CHAVE NOS TEXTOS (artigos que as mencionam):')
for (const [t, n] of Object.entries(topicHits).sort((a, b) => b[1] - a[1])) console.log(`  ${t.padEnd(18)} ${n}`)
console.log('\nVALORES MAIS COMUNS DOS CAMPOS CURTOS (campos com poucos valores diferentes):')
for (const [k, vals] of Object.entries(valueTops)) {
  const entries = Object.entries(vals)
  if (entries.length > 60 || entries.length < 2) continue
  console.log(`  ${k}: ` + entries.sort((a, b) => b[1] - a[1]).slice(0, 15).map(([v, n]) => `${clean(v, 40)} (${n})`).join(' | '))
}
console.log('\nEXEMPLOS (campos de texto):')
for (const s of samples) {
  console.log(`--- ${clean(s.brand, 30)} | ${clean(s.title, 90)}`)
  for (const [k, v] of Object.entries(s)) if (v && String(v).length > 25 && !/^(link|image|url)/i.test(k) && !['title'].includes(k)) console.log(`  ${k} = ${clean(v, 420)}`)
}
