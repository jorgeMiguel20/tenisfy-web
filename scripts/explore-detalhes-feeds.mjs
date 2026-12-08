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
const TEXTOS = STORE === 'esdemarca-textos' // análise dos textos de descrição da Esdemarca (só ténis)
const FEED_URL = STORE === 'spartoo' ? process.env.SPARTOO_FEED_URL : (STORE === 'esdemarca' || TEXTOS) ? process.env.ESDEMARCA_FEED_URL : null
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
if (TEXTOS) {
  const SNEAKER_TITLE = /t[eê]nis|sapatilh|sneaker|zapatilla|trainers?\b|running/i
  const NOT_WANTED = /chinelo|chinela|sand[áa]lia|sandal|claquette|\btongs?\b|flip.?flop|\bslides?\b|adilette|pantufa|slipper|havaiana|chancla|\bbotas?\b|botins?|botim|galocha|mocassim|mocassins|loafer/i
  const articleId = (link, sku) => { let dl = ''; try { dl = new URL(link).searchParams.get('dl') || '' } catch {} return /-(\d{6,9})\.html/.exec(dl)?.[1] || /^(\d{6,9})/.exec(sku || '')?.[1] || null }
  const seenA = new Set()
  const tailKeys = {}, fecho = {}, matExt = {}, estilo = {}, solaPh = {}, ajustePh = {}
  let n = 0, comFecho = 0, comMat = 0, comSola = 0, comAjuste = 0, comNada = 0
  const ex = []
  for await (const p of products()) {
    if (!CATEGORIES.has(String(p.category || '').trim().toLowerCase())) continue
    if (!SNEAKER_TITLE.test(p.title || '') || NOT_WANTED.test(p.title || '')) continue
    const id = articleId(p.link, p.sku) || `${p.brand}|${p.title}`
    if (seenA.has(id)) continue
    seenA.add(id); n++
    const d = String(p.description || '')
    // parte final "Ref.: X, Material exterior: Y, Cor: Z, Fecho: W, Estilo: V"
    const tail = d.includes('Ref.:') ? d.slice(d.lastIndexOf('Ref.:')) : ''
    const kv = {}
    for (const part of tail.split(/,\s*(?=[A-ZÀ-Ý][^,:]{1,30}:)/)) { const i = part.indexOf(':'); if (i > 0) kv[part.slice(0, i).trim()] = part.slice(i + 1).trim() }
    for (const k of Object.keys(kv)) inc(tailKeys, k)
    if (kv['Fecho']) { comFecho++; inc(fecho, kv['Fecho']) }
    if (kv['Material exterior']) { comMat++; inc(matExt, kv['Material exterior']) }
    if (kv['Estilo']) inc(estilo, kv['Estilo'])
    const prose = tail ? d.slice(0, d.lastIndexOf('Ref.:')) : d
    const ms = [...prose.matchAll(/\bsola\s+(?:exterior\s+|interior\s+)?(?:de|em|com|em forma de)?\s*([^.,;:]{3,50})/gi)]
    if (ms.length) { comSola++; for (const m of ms.slice(0, 2)) inc(solaPh, clean(m[0].toLowerCase(), 60)) }
    const as = [...prose.matchAll(/\b(ajuste|encaixe|forma|corte|largura)\s+([^.,;:]{3,40})/gi)]
    if (as.length) { comAjuste++; for (const m of as.slice(0, 1)) inc(ajustePh, clean(m[0].toLowerCase(), 50)) }
    if (!kv['Fecho'] && !kv['Material exterior'] && !ms.length) comNada++
    if (ex.length < 5 && n % 700 === 3) ex.push(`${clean(p.brand, 20)} | ${clean(p.title, 70)}\n    ${clean(d, 700)}`)
  }
  const top = (o, k = 25) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, k).map(([v, c]) => `${clean(v, 50)} (${c})`).join(' | ')
  console.log(`\nEsdemarca - ténis (sem chinelos/botas): ${n} artigos`)
  console.log(`Com "Fecho:" explícito: ${comFecho} | com "Material exterior:" explícito: ${comMat} | com frase sobre a sola: ${comSola} | com frase sobre ajuste/forma: ${comAjuste} | sem nenhum destes: ${comNada}`)
  console.log('\nCHAVES NO FIM DA DESCRIÇÃO: ' + top(tailKeys))
  console.log('\nFecho: ' + top(fecho))
  console.log('\nMaterial exterior: ' + top(matExt))
  console.log('\nEstilo: ' + top(estilo))
  console.log('\nFRASES SOBRE A SOLA (mais comuns): ' + top(solaPh, 40))
  console.log('\nFRASES SOBRE AJUSTE/FORMA (mais comuns): ' + top(ajustePh, 30))
  console.log('\nEXEMPLOS:'); for (const e of ex) console.log('--- ' + e)
  process.exit(0)
}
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
