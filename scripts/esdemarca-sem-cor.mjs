// scripts/esdemarca-sem-cor.mjs
//
// SÓ LEITURA. Para os ténis visíveis da Esdemarca sem cor no Parjusto, mostra
// o que o ficheiro da loja diz de cada um (título, cor, texto e campos finais),
// para se ver se a cor, o material, o fecho e a sola vêm explícitos.
// Não grava nada. Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ESDEMARCA_FEED_URL.
import { execFileSync } from 'node:child_process'
import { createReadStream, statSync } from 'node:fs'

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const FEED_URL = process.env.ESDEMARCA_FEED_URL
if (!SUPABASE_URL || !SUPABASE_KEY || !FEED_URL) { console.error('Falta SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ou ESDEMARCA_FEED_URL'); process.exit(1) }
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const FILE = '/tmp/esdemarca-detalhes.dat'
const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n }
const empty = (v) => v == null || String(v).trim() === ''

async function sb(path, { method = 'GET', body, prefer, range } = {}) {
  const headers = { ...H }
  if (prefer) headers.Prefer = prefer
  if (range) headers.Range = range
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
    if (r.ok) { const t = await r.text(); return t ? JSON.parse(t) : null }
    if (attempt < 4 && (r.status >= 500 || r.status === 429)) { await sleep(2000 * attempt); continue }
    throw new Error(`Supabase ${method} ${path.split('?')[0]}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`)
  }
}
async function sbAll(path) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const rows = await sb(path, { range: `${from}-${from + 999}` })
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}

function download() {
  for (let a = 1; a <= 5; a++) {
    try {
      execFileSync('curl', ['-sS', '-L', '--compressed', '--retry', '5', '--retry-all-errors', '--retry-delay', '3', '--connect-timeout', '30', '--max-time', '900', '-o', FILE, FEED_URL], { stdio: ['ignore', 'inherit', 'inherit'] })
      console.log(`Ficheiro descarregado: ${statSync(FILE).size} bytes`)
      return
    } catch (e) { console.log(`Tentativa ${a} falhou (código ${e.status})`) }
  }
  throw new Error('Não consegui descarregar o ficheiro da Esdemarca')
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

// as mesmas regras de "ténis" do importador da Esdemarca
const SHOP_CATEGORIES = new Set(['sapatos'])
const SNEAKER_TITLE = /t[eê]nis|sapatilh|sneaker|zapatilla|trainers?\b|running/i
const NOT_WANTED = /chinelo|chinela|sand[áa]lia|sandal|claquette|\btongs?\b|flip.?flop|\bslides?\b|adilette|pantufa|slipper|havaiana|chancla|\bbotas?\b|botins?|botim|galocha|mocassim|mocassins|loafer/i
const articleId = (link, sku) => { let dl = ''; try { dl = new URL(link).searchParams.get('dl') || '' } catch {} return /-(\d{6,9})\.html/.exec(dl)?.[1] || /^(\d{6,9})/.exec(sku || '')?.[1] || null }

const CLOSURE = { 'cordão': 'Atacadores', cordao: 'Atacadores', velcro: 'Fecho de velcro', 'zíper': 'Fecho de correr', ziper: 'Fecho de correr', fivela: 'Fivela' }
const MATERIAL = {
  'couro': 'Couro', 'sintético': 'Sintético', 'sintetico': 'Sintético', 'camurça': 'Camurça', 'camurca': 'Camurça', 'tecido': 'Têxtil', 'mesh': 'Malha',
  'serraje': 'Serraje', 'nubuck': 'Nubuck', 'charão': 'Verniz', 'charao': 'Verniz', 'poliéster reciclado': 'Poliéster reciclado',
  'nylon reciclado': 'Nylon reciclado', 'couro sintético': 'Couro sintético',
}
const SOLE_RE = /\bsola\s+(?:exterior\s+)?de\s+borracha\b/i

function details(p) {
  const d = String(p.description || '')
  const i = d.lastIndexOf('Ref.:')
  const tail = i >= 0 ? d.slice(i) : ''
  const prose = i >= 0 ? d.slice(0, i) : d
  const kv = {}
  for (const part of tail.split(/,\s*(?=[A-ZÀ-Ý][^,:]{1,30}:)/)) { const j = part.indexOf(':'); if (j > 0) kv[part.slice(0, j).trim()] = part.slice(j + 1).trim() }
  const out = {}
  const c = CLOSURE[String(kv['Fecho'] || '').toLowerCase()]
  if (c) out.closure_type = c
  const m = MATERIAL[String(kv['Material exterior'] || '').toLowerCase()]
  if (m) out.material = m
  if (SOLE_RE.test(prose)) out.sole_type = 'Sola de borracha'
  return out
}


download()
const own = await sbAll('products?source=eq.esdemarca&is_active=eq.true&select=slug,source_ref,color,material,sole_type,closure_type&order=slug')
const alvo = new Map(own.filter((p) => empty(p.color)).map((p) => [String(p.source_ref), p]))
console.log(`Ténis visíveis da Esdemarca sem cor: ${alvo.size}`)
const visto = new Set()
for await (const p of products()) {
  const id = articleId(p.link, p.sku)
  if (!id || !alvo.has(id) || visto.has(id)) continue
  visto.add(id)
  const own1 = alvo.get(id)
  const d = String(p.description || '')
  const i = d.lastIndexOf('Ref.:')
  console.log('\n=== ' + own1.slug)
  console.log('categoria: ' + p.category + ' | título: ' + p.title)
  console.log('color_primary: ' + (p.color_primary || '(vazio)') + ' | color_secondary: ' + (p.color_secondary || '(vazio)'))
  console.log('Parjusto agora -> material: ' + (own1.material || '-') + ' | sola: ' + (own1.sole_type || '-') + ' | fecho: ' + (own1.closure_type || '-'))
  console.log('texto: ' + (i >= 0 ? d.slice(0, i) : d).replace(/\s+/g, ' ').slice(0, 700))
  console.log('campos finais: ' + (i >= 0 ? d.slice(i) : '(sem)').replace(/\s+/g, ' ').slice(0, 500))
}
console.log(`\nEncontrados no ficheiro: ${visto.size} de ${alvo.size}`)
