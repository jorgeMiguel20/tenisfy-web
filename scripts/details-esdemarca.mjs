// scripts/details-esdemarca.mjs
//
// Completa fecho, material e sola dos ténis da Esdemarca com o que o ficheiro
// da loja diz de forma EXPLÍCITA (nada é inventado):
//   - Fecho (campo "Fecho:" no fim da descrição): Cordão -> Atacadores,
//     Velcro -> Fecho de velcro, Zíper -> Fecho de correr, Fivela -> Fivela.
//     "Nenhum" não se usa (não diz se é slip-on ou outra coisa).
//   - Material (campo "Material exterior:"): Couro, Sintético, Camurça... ;
//     Tecido -> Têxtil, Mesh -> Malha, Charão -> Verniz. Valores que não
//     reconhece, não usa.
//   - Sola: só quando o texto diz claramente "sola de borracha" (ou "sola
//     exterior de borracha") -> "Sola de borracha".
//   - Ajuste: não se preenche (as frases são só publicidade).
// Só preenche campos VAZIOS dos ténis com source=esdemarca (liga-se pelo
// número do artigo, source_ref). Nunca altera um valor que já existe.
// Modo DRY (por omissão): só conta e mostra amostra. Modo APPLY=true: grava.
// Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ESDEMARCA_FEED_URL, APPLY.
import { execFileSync } from 'node:child_process'
import { createReadStream, statSync } from 'node:fs'

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const FEED_URL = process.env.ESDEMARCA_FEED_URL
const APPLY = process.env.APPLY === 'true'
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
const feed = new Map() // número do artigo -> detalhes
let n = 0
for await (const p of products()) {
  if (!SHOP_CATEGORIES.has(String(p.category || '').trim().toLowerCase())) continue
  if (!SNEAKER_TITLE.test(p.title || '') || NOT_WANTED.test(p.title || '')) continue
  const id = articleId(p.link, p.sku)
  if (!id || feed.has(id)) continue
  n++
  feed.set(id, details(p))
}
console.log(`Ténis no ficheiro: ${n}; com algum detalhe explícito: ${[...feed.values()].filter((x) => Object.keys(x).length).length}`)

const own = await sbAll('products?source=eq.esdemarca&select=id,slug,source_ref,is_active,material,sole_type,closure_type&order=id')
console.log(`Ténis da Esdemarca no Parjusto: ${own.length} (visíveis: ${own.filter((p) => p.is_active).length})`)

// referência: textos que já existem no Parjusto (para manter o mesmo estilo)
const ref = await sbAll('products?is_active=eq.true&select=closure_type,sole_type&order=id')
const top = (field) => { const o = {}; for (const r of ref) if (!empty(r[field])) inc(o, r[field]); return Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([v, c]) => `${v} (${c})`).join(' | ') }
console.log('\nFecho já existente no Parjusto: ' + top('closure_type'))
console.log('Sola já existente no Parjusto: ' + top('sole_type'))

const plan = []
let matched = 0
for (const p of own) {
  const d = feed.get(String(p.source_ref))
  if (!d) continue
  matched++
  for (const f of ['closure_type', 'material', 'sole_type']) if (d[f] && empty(p[f])) plan.push({ id: p.id, slug: p.slug, field: f, value: d[f] })
}
console.log(`\nLigados ao ficheiro: ${matched} de ${own.length}`)
const byField = {}
const byValue = {}
for (const x of plan) { inc(byField, x.field); inc(byValue, `${x.field} = ${x.value}`) }
console.log(`Campos que seriam preenchidos: ${plan.length} em ${new Set(plan.map((x) => x.id)).size} ténis`)
for (const [f, c] of Object.entries(byField)) console.log(`  ${f}: ${c}`)
console.log('Por valor: ' + Object.entries(byValue).sort((a, b) => b[1] - a[1]).map(([v, c]) => `${v} (${c})`).join(' | '))
console.log('\nAmostra:')
for (const f of ['closure_type', 'material', 'sole_type']) {
  const s = plan.filter((x) => x.field === f)
  const step = Math.max(1, Math.floor(s.length / 8))
  for (let i = 0; i < s.length && i < step * 8; i += step) console.log(`  ${f.padEnd(13)} ${s[i].slug} -> "${s[i].value}"`)
}

if (APPLY) {
  const groups = new Map()
  for (const x of plan) {
    const k = `${x.field}\u0000${x.value}`
    if (!groups.has(k)) groups.set(k, { field: x.field, value: x.value, ids: [] })
    groups.get(k).ids.push(x.id)
  }
  let done = 0
  for (const { field, value, ids } of groups.values()) {
    for (let i = 0; i < ids.length; i += 150) {
      const chunk = ids.slice(i, i + 150)
      await sb(`products?id=in.(${chunk.map((id) => `"${id}"`).join(',')})&${field}=is.null`, { method: 'PATCH', body: { [field]: value }, prefer: 'return=minimal' })
      done += chunk.length
    }
  }
  console.log(`\nGravado: ${done} campos.`)
} else {
  console.log('\n(Simulação: nada foi gravado.)')
}
