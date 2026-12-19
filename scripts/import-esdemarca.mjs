// scripts/import-esdemarca.mjs
//
// Importa os ténis da Esdemarca (Daisycon, campanha 22083, ficheiro "Fashion"
// para Portugal, ~64.700 linhas - uma por tamanho - de roupa, malas e sapatos;
// só ~10.500 linhas são ténis). Corre no GitHub Actions
// (.github/workflows/import-esdemarca.yml). O endereço do ficheiro (que já
// traz o identificador do Parjusto, 452914) está no "secret"
// ESDEMARCA_FEED_URL do repositório - nunca fica escrito aqui.
//
// Mesmas regras dos importadores da Esdemarca e da Direct-Volley:
// 1. Só entram ténis: categoria "Sapatos" cujo título diz Tênis / Sapatilhas /
//    Sneakers (a loja não separa os ténis dos outros sapatos). Ficam de fora
//    botas, botins, sandálias, chinelos, mocassins, preços abaixo de 10 € e
//    acima de 1.500 € e tamanhos que o Parjusto não aceita ("XS", "38 W",
//    "40.5 2E"). Só tamanhos europeus (16 a 59, com 1/2, 1/3, 2/3).
// 2. Um artigo = o número no fim do endereço da loja ("...-3354253.html").
//    Se já existe no Parjusto (pelo código de barras de algum tamanho), só
//    recebe a oferta desta loja. Ténis novos ficam ESCONDIDOS até a foto estar
//    tratada. O ficheiro não traz o nome do modelo (só um código interno), por
//    isso tira-se do título, e a cor e o texto vêm em português do Brasil
//    traduzido à máquina: passa-se para pt-PT. Nada é inventado: material,
//    fecho e sola só se o ficheiro os disser de forma explícita (detailsOf).
// 3. Tamanhos que deixaram de aparecer ficam "esgotados" (o ficheiro só traz
//    o que está em stock). Portes: 5,99 € em tudo.
// 4. Links de afiliado: AFFILIATE_LINKS "on" liga, "off" desliga, vazia não
//    mexe. NÃO se liga antes de o Jorge aprovar.
//
// Modos (variável MODE): dry, test (até LIMIT ténis novos escondidos), full
// (tudo; com ACTIVATE_NEW=true ficam visíveis os que têm foto tratada e
// stock), photos e review (folha de revisão em product-photos/_review/).
import { execFileSync } from 'node:child_process'
import { createReadStream, statSync } from 'node:fs'
import { processAndUploadBest, uploadPhoto } from './feed-photos.mjs'
import { slugify, translateColor, ean13 } from './import-directvolley.mjs'
import { sportCategory } from './sport-category.mjs'

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const FEED_URL = process.env.ESDEMARCA_FEED_URL
const MODE = process.env.MODE || 'test'
const LIMIT = Number(process.env.LIMIT || 50)
const ACTIVATE_NEW = process.env.ACTIVATE_NEW === 'true'
const PHOTO_LIMIT = Number(process.env.PHOTO_LIMIT || 4000)
// categorias da loja a importar (separadas por vírgulas); os ténis estão em "Sapatos"
const SHOP_CATEGORIES = new Set((process.env.SHOP_CATEGORIES || 'Sapatos').split(',').map((c) => c.trim().toLowerCase()).filter(Boolean))
const SOURCE = 'esdemarca'
const STORE_SLUG = 'esdemarca'
const WI = '452914' // identificador do Parjusto no Daisycon: se o ficheiro vier com outro, não se importa
const MIN_PRICE = 10 // abaixo disto num sapato é quase de certeza um erro do ficheiro
const MAX_PRICE = 1500 // acima disto também (há um "ténis" a 8.390 €)
const FEED_FILE = '/tmp/esdemarca-feed.dat'
// Link de afiliado do Daisycon (campanha Esdemarca 22083, site Parjusto);
// {url} é o endereço da loja, que o site codifica. (Confirmar que abre o
// produto certo antes de ligar.)
// {path} é o endereço do produto SEM "https://www.esdemarca.com/" (testado: com o
// endereço completo a ligação falha, a loja junta o seu próprio endereço antes).
const AFFILIATE_TEMPLATE = 'https://partners.esdemarca.com/c/?si=22083&li=1940139&wi=452914&ws=&dl={path}'
const SHIPPING_TEXT = '5,99€ de portes'
const SHIPPING_FEE = 5.99
// ficheiro sem estes valores mínimos está incompleto: não se marcam esgotados
const MIN_ROWS_FOR_SOLDOUT = 50000
// o título tem de dizer que é um ténis (a categoria "Sapatos" traz tudo)
const SNEAKER_TITLE = /t[eê]nis|sapatilh|sneaker|zapatilla|trainers?\b|running/i

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!['dry', 'test', 'full', 'photos', 'review'].includes(MODE)) { console.error(`Modo desconhecido: ${MODE}`); process.exit(1) }
  const need = [[MODE === 'dry' ? 'x' : SUPABASE_URL, 'SUPABASE_URL'], [MODE === 'dry' ? 'x' : SUPABASE_KEY, 'SUPABASE_SERVICE_ROLE_KEY'], [MODE === 'photos' || MODE === 'review' ? 'x' : FEED_URL, 'ESDEMARCA_FEED_URL']]
  for (const [v, n] of need) if (!v) { console.error(`Falta a variável ${n}`); process.exit(1) }
}

// ---------------------------------------------------------------- Supabase
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function sb(path, { method = 'GET', body, prefer, range } = {}) {
  const headers = { ...H }
  if (prefer) headers.Prefer = prefer
  if (range) headers.Range = range
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
    if (r.ok) {
      const text = await r.text()
      return text ? JSON.parse(text) : null
    }
    const err = await r.text()
    if (attempt < 3 && r.status >= 500) { await sleep(2000 * attempt); continue }
    throw new Error(`Supabase ${method} ${path.split('?')[0]}: HTTP ${r.status} ${err.slice(0, 300)}`)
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

// Lê só as linhas pedidas: "values" em pedaços de "size" para o filtro in.(...)
async function sbIn(table, column, values, select, size = 150) {
  const out = []
  for (let i = 0; i < values.length; i += size) {
    const chunk = values.slice(i, i + size)
    const list = chunk.map((v) => `"${String(v).replace(/"/g, '')}"`).join(',')
    out.push(...(await sb(`${table}?${column}=in.(${list})&select=${select}`)))
  }
  return out
}

async function sbInsertChunks(table, rows, { onConflict, ignore = false, returning = false, size = 500 } = {}) {
  const out = []
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size)
    const q = onConflict ? `?on_conflict=${onConflict}` : ''
    const prefer = [returning ? 'return=representation' : 'return=minimal', onConflict ? (ignore ? 'resolution=ignore-duplicates' : 'resolution=merge-duplicates') : null].filter(Boolean).join(',')
    const res = await sb(`${table}${q}`, { method: 'POST', body: chunk, prefer })
    if (returning && res) out.push(...res)
  }
  return out
}

// ------------------------------------------------------------------ Regras
// Chinelos, sandálias, botas e mocassins: o Jorge não os quer (sandálias) ou
// não são ténis. Além da categoria da loja, vê-se o nome.
const NOT_WANTED_NAME = /chinelo|chinela|sand[áa]lia|sandal|claquette|\btongs?\b|flip.?flop|\bslides?\b|adilette|pantufa|slipper|havaiana|chancla|\bbotas?\b|botins?|botim|galocha|mocassim|mocassins|loafer|sabrinas?|bailarinas?|ballerinas?|mary.?janes?|\bsalto\b|tamancos?|\bsocas?\b/i
// artigos que passaram o filtro mas não são ténis: nunca ficam visíveis
// (pedido do Jorge, 2026-12-12: a sabrina Carmela 162562 não pode estar no site).
// Por código do artigo (source_ref) e não pelo endereço, porque o endereço muda
// quando a cor muda (carmela-162562-granate -> carmela-162562-granate-grena).
// 3365270 = Carmela 162562 preto, 3365274 = Carmela 162562 grená (mesmo modelo, fivela).
// + 76 artigos (2026-12-19, pedido do Jorge após a revisão visual): chinelos/pantufas UGG e Mou,
// sabrinas/mary-janes, botas/botins e sapatos casuais/mocassins duvidosos de marcas clássicas.
export const NEVER_SHOW_REFS = new Set([
  '3365270',
  '3365274',
  '3354294',
  '3339991',
  '3310573',
  '3274329',
  '3354297',
  '3388284',
  '3377749',
  '3344464',
  '3333158',
  '3341649',
  '3340712',
  '3340771',
  '3388344',
  '3344471',
  '3378323',
  '3340703',
  '3387983',
  '3344476',
  '3378260',
  '3346338',
  '3380057',
  '3310576',
  '3387982',
  '3344461',
  '3388128',
  '3344456',
  '3339982',
  '3389857',
  '3271706',
  '3333147',
  '3063847',
  '3182465',
  '3210068',
  '3210067',
  '3240771',
  '3300999',
  '3310575',
  '3300992',
  '3389276',
  '3360257',
  '3354293',
  '3104295',
  '3378083',
  '3240765',
  '3344437',
  '3360207',
  '3339983',
  '3274563',
  '3274332',
  '3290225',
  '3354318',
  '3274333',
  '3307214',
  '3344761',
  '3371460',
  '3377747',
  '3377664',
  '3387081',
  '3387984',
  '3344458',
  '3354291',
  '3300484',
  '3190201',
  '3388298',
  '3366194',
  '3360263',
  '3360208',
  '3346337',
  '3344469',
  '3360254',
  '3360264',
  '3366152',
  '3354292',
  '3354316',
  '3354289',
  '3371481',
])
const NOT_SHOE_NAME = /terapia|compress[ãa]o|caneleira/i

// Género do ficheiro (male / female / unisex). O ficheiro não tem crianças à
// parte: se todos os tamanhos do artigo são até 34, é calçado de criança.
export function mapGender(g, sizes = []) {
  const nums = sizes.map((s) => parseInt(s, 10)).filter(Number.isFinite)
  if (nums.length && Math.max(...nums) <= 34) return 'crianca'
  const v = String(g || '').trim().toLowerCase()
  if (v === 'male' || v === 'homem') return 'homem'
  if (v === 'female' || v === 'mulher') return 'mulher'
  return 'unissexo'
}

// Os ténis da Esdemarca entram em "lifestyle" (loja de moda; o ficheiro não
// separa corrida, trail, etc.), exceto os modelos de padel, ténis, voleibol,
// andebol e basquetebol identificados pelo nome (sport-category.mjs).
export function mapCategory(name) {
  return sportCategory(name) || 'lifestyle'
}

// Tamanho europeu aceite pelo Parjusto: 16 a 59, com " 1/2", " 1/3", " 2/3"
// ou ".5". "37 / 38" (tamanho duplo) e outros formatos ficam de fora.
export function normSize(s) {
  const t = String(s || '').trim().replace(/,/g, '.').replace(/\s+/g, ' ')
  const m = t.match(/^(\d{2})(?: (1\/2|1\/3|2\/3)|\.5)?$/)
  if (!m) return null
  const n = Number(m[1])
  return n >= 16 && n <= 59 ? t : null
}

// O ficheiro está em português do Brasil traduzido à máquina: "Cinza",
// "Marrom"... O Parjusto usa "Cinzento", "Castanho"...
const COLOR_FIX = [
  [/^cinza\b/i, 'Cinzento'], [/^marrom\b/i, 'Castanho'], [/^creme\b/i, 'Bege'], [/^prateado\b/i, 'Cinzento'],
  [/^dourado\b/i, 'Amarelo'], [/^rosa\b/i, 'Rosa'], [/^bord[ôo]\b/i, 'Vermelho'], [/^ros[ée]\b/i, 'Rosa'],
  [/^marinho\b/i, 'Azul marinho'], [/^natural\b/i, 'Bege'], [/^off.?white\b/i, 'Branco'], [/^(multi|vários|varios|colorid)\w*/i, 'Multicolor'],
  [/^(laranjado)\b/i, 'Laranja'], [/^(violeta|lil[aá]s)\b/i, 'Roxo'], [/^(azul-marinho)\b/i, 'Azul marinho'],
]
const BASE_COLORS = ['Preto', 'Branco', 'Cinzento', 'Azul', 'Vermelho', 'Verde', 'Amarelo', 'Laranja', 'Rosa', 'Roxo', 'Castanho', 'Bege', 'Multicolor']
export function parseColor(raw) {
  // "Azul, De couro" -> "Azul" (o resto é material)
  // "Azul, De couro" -> "Azul"; "De couro, Marrom" -> "Marrom" (o que começa por de/em/com é material)
  const c = String(raw || '').split(',').map((x) => x.trim()).find((x) => x && !/^(de|em|com)\s/i.test(x)) || ''
  if (!c) return { color: null, base: [] }
  let color = null
  for (const [re, pt] of COLOR_FIX) if (re.test(c)) { color = c.replace(re, pt); break }
  if (!color) color = translateColor(c)
  // "Azul marinho" -> a cor base é a primeira palavra
  const first = String(color || '').split(/[\s/-]+/)[0]
  const base = BASE_COLORS.find((b) => b.toLowerCase() === first.toLowerCase())
  return { color, base: base ? [base] : [] }
}

function shoutingToTitle(s) {
  return s === s.toUpperCase() && s.length > 4 ? s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s
}
function fixCaps(m) {
  if (!/[A-ZÀ-Ý]{4,}/.test(m)) return m
  return m.split(' ').map((w) => (/^[A-ZÀ-Ý]{4,}$/.test(w) ? w.charAt(0) + w.slice(1).toLowerCase() : w)).join(' ')
}

// Nome do modelo. O ficheiro não o traz (o campo "model" é um código interno
// sem sentido): tira-se do título, que é assim:
//   "Mizuno unisex. D1GA2451 Tênis Mxr branco (41), Plano, Cordão, Casual"
//   "Camper para homem. K100249-049 Peu Cami Leather Sneakers navy (41), Couro, ..."
// marca + género + ponto, código do fabricante, tipo (Tênis/Sapatilhas), nome
// do modelo, cor, "(tamanho)" e características. O código fica como
// article_code; do nome tiram-se o tipo e a cor.
const LEAD_NOISE = /^(chaussures?|baskets?|sneakers?|sapatilhas?|t[ée]nis|tênis|sapatos?|zapatillas?)$/i
const COLOR_WORDS = /^(branc\w*|pret\w*|azul|azuis|marinho|navy|marrom|marrons|castanh\w*|bege\w*|cinz\w*|verd\w*|vermelh\w*|rosa\w*|amarel\w*|laranja\w*|roxo\w*|dourad\w*|prat\w*|escur\w*|clar\w*|intens\w*|quebrado\w*|colorid\w*|multicolor\w*|multicor\w*|natural|off|white|black|grey|gray|blue|green|red|brown|beige|pink|cream|creme|bord[oô]|burgundy|oliva|khaki|caqui|nude|taupe|camel|ouro|sand|stone|ivory|marfim|\/|-|&|e|y|com|de|em)$/i
const TYPE_WORDS = /^(t[eê]nis|sapatilhas?|sneakers?|trainers?)$/i
const GENDER_CUT = /^.*?(?:unisex|para [^.()]{2,40})\.\s+(.*)$/i
const titleCaseIfAllLower = (s) => (s === s.toLowerCase() ? s.replace(/(^|[\s-])(\p{L})/gu, (m, x, y) => x + y.toUpperCase()) : s)
function titleParts(title) {
  let t = String(title || '').replace(/\s+/g, ' ').trim()
  const size = /^(.*?)\s*\([^()]*\)(?:\s*,.*)?$/.exec(t)
  if (size) t = size[1]
  const g = GENDER_CUT.exec(t)
  if (g) t = g[1]
  const words = t.split(' ').filter(Boolean)
  let code = ''
  if (words.length > 1 && /\d/.test(words[0]) && words[0].length >= 4) code = words.shift()
  return { code, rest: words.join(' ') }
}
export const articleCode = (title) => titleParts(title).code || null
// Cor a partir do título quando o campo "color_primary" não a tem ("... Sapatilhas castanhas Vigo (41)")
const COLOR_ONLY = /^(branc\w*|pret\w*|azul|azuis|marinho|navy|marrom|marrons|castanh\w*|bege\w*|cinz\w*|verd\w*|vermelh\w*|rosa\w*|amarel\w*|laranja\w*|roxo\w*|dourad\w*|prat\w*|natural|bord[oô]|creme|oliva|caqui)$/i
export function colorOf(p) {
  const direct = parseColor(p.color_primary)
  if (direct.color) return direct
  // o ficheiro traz a cor no fim da descrição ("..., Estilo: Casual, Cor: Grená")
  const tail = String(p.description || '')
  for (const m of tail.slice(Math.max(0, tail.lastIndexOf('Ref.:'))).matchAll(/(?:^|,\s*)Cor:\s*([^,]+)/g)) {
    const fromField = parseColor(m[1])
    if (fromField.color) return fromField
  }
  const w = titleParts(p.title).rest.split(' ').find((x) => COLOR_ONLY.test(x))
  return w ? parseColor(w.replace(/(a|as|os)$/i, 'o')) : direct
}
export function modelName(model, title, brandName, colorRaw) {
  const { code, rest } = titleParts(title)
  const colorWords = new Set(String(colorRaw || '').toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 2))
  const brandWords = new Set(String(brandName || '').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean))
  // tira o tipo ("Tênis", "Sapatilhas") em qualquer sítio e o material ("de couro", "em pele", "com painéis de camurça")
  const cleaned = rest.replace(/\b(?:com\s+pain[ée]is\s+)?(?:de|em|com)\s+(?:couro|pele|camur[çc]a|tecido|lona|malha|nobuck|borracha)\b/gi, ' ').replace(/\s+/g, ' ').trim()
  const words = cleaned.split(' ').filter((w) => w && !TYPE_WORDS.test(w))
  const isConn = (w) => /^(de|do|da|em|com|e|y|para|couro|pele|camur[çc]a|\/|-|&)$/i.test(w)
  const isColor = (w) => COLOR_WORDS.test(w) || colorWords.has(w.toLowerCase().replace(/[^\p{L}]/gu, ''))
  // conectores e cores no início (só se sobrar mais alguma coisa) e no fim
  while (words.length > 1 && (isConn(words[0]) || isColor(words[0]))) words.shift()
  while (words.length && (isConn(words[words.length - 1]) || isColor(words[words.length - 1]) || brandWords.has(words[words.length - 1].toLowerCase()))) words.pop()
  // palavras repetidas seguidas ("Steven Steven")
  const dedup = words.filter((w, i) => i === 0 || w.toLowerCase() !== words[i - 1].toLowerCase())
  let n = dedup.join(' ').replace(/^[-–\s]+|[-–\s]+$/g, '')
  if (n.length < 2) n = code || ''
  const parts = n.split(' ').filter(Boolean)
  while (parts.length > 1 && LEAD_NOISE.test(parts[0])) parts.shift()
  n = parts.join(' ')
  // tudo em maiúsculas: passa a Título, mas deixa como estão as palavras com números
  if (n === n.toUpperCase() && /[A-ZÀ-Ý]{3,}/.test(n)) n = n.split(' ').map((w) => (/\d/.test(w) ? w : w.toLowerCase().replace(/(^|-)(\p{L})/gu, (m, x, y) => x + y.toUpperCase()))).join(' ')
  n = fixCaps(titleCaseIfAllLower(n)).trim()
  n = n.replace(/\bWp\b/g, 'WP') // "Wp" (waterproof) escreve-se WP
  n = n.split(' ').map((w) => (/\d/.test(w) ? w : w.replace(/-(\p{Ll})/gu, (m, y) => '-' + y.toUpperCase()))).join(' ')
  n = n.split(' ').map((w, i) => (i > 0 && /^(de|do|da|em|com|e|para)$/i.test(w) ? w.toLowerCase() : w)).join(' ')
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : 'Sapatilhas'
}

// Marcas: o ficheiro traz "Reebok Sport", "Reebok Classic"... que o Parjusto
// guarda como "Reebok".
const brandOf = (name) => slugify(String(name).replace(/\s+(sport|classic|classics)$/i, ''))
// Marcas que o ficheiro escreve com maiúsculas erradas.
const BRAND_LABEL_FIX = { 'fred perry': 'Fred Perry', 'voile blanche': 'Voile Blanche' }
const brandLabel = (name) => {
  if (BRAND_LABEL_FIX[String(name).trim().toLowerCase()]) return BRAND_LABEL_FIX[String(name).trim().toLowerCase()]
  const n = String(name).replace(/\s+(sport|classic|classics)$/i, '').trim()
  // "Pepe jeans" -> "Pepe Jeans", "New balance" -> "New Balance"
  return shoutingToTitle(n.replace(/(^|[\s-])(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase()))
}

// ---------------------------------------------------------- Ficheiro XML
// Descarrega para o disco (o servidor às vezes corta a ligação a meio: o
// curl repete) e lê aos bocados: são ~780 MB.
function downloadFeed() {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      execFileSync('curl', ['-sS', '-L', '--compressed', '--retry', '5', '--retry-all-errors', '--retry-delay', '3', '--connect-timeout', '30', '--max-time', '900', '-o', FEED_FILE, FEED_URL], { stdio: ['ignore', 'inherit', 'inherit'] })
      console.log(`Ficheiro descarregado: ${statSync(FEED_FILE).size} bytes`)
      return
    } catch (e) {
      console.log(`Tentativa ${attempt} falhou (código ${e.status})`)
    }
  }
  throw new Error('Não consegui descarregar o ficheiro da Esdemarca')
}

const unescapeXml = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const FIELD_RE = /<([a-zA-Z_0-9]+)(?:\/>|>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/\1>)/g

function parseBlock(block) {
  // fotos: <images><image><size>large</size>...<location>URL</location></image>...
  const images = []
  const flat = block.replace(/<images>([\s\S]*?)<\/images>/, (m, inner) => {
    const re = /<image>([\s\S]*?)<\/image>/g
    let im
    while ((im = re.exec(inner)) !== null) {
      const size = /<size>(?:<!\[CDATA\[)?([^<\]]*)/.exec(im[1])?.[1]
      const loc = /<location>(?:<!\[CDATA\[)?([^<\]]*)/.exec(im[1])?.[1]
      if (loc && loc.startsWith('https://')) images.push({ size, url: loc.trim() })
    }
    return ''
  })
  const f = {}
  FIELD_RE.lastIndex = 0
  let m
  while ((m = FIELD_RE.exec(flat)) !== null) {
    if (f[m[1]] === undefined) f[m[1]] = m[2] !== undefined ? m[2] : unescapeXml(m[3] ?? '')
  }
  f.images = images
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
  for await (const chunk of createReadStream(FEED_FILE)) {
    rest += decoder.decode(chunk, { stream: true })
    yield* extract()
  }
  rest += decoder.decode()
  yield* extract()
}

// "https://partners.esdemarca.com/c/?...&dl=pt%2Fmizuno%2Ftnis-...-3354253.html%3Futm_content%3D..."
// -> endereço da loja (sem o "?utm_content", que é só de seguimento)
export function shopUrl(link) {
  try {
    const u = new URL(link)
    if (u.searchParams.get('wi') !== WI) return null
    const dl = u.searchParams.get('dl')
    if (!dl) return null
    const path = dl.split('?')[0]
    const url = path.startsWith('http') ? path : `https://www.esdemarca.com/${path.replace(/^\//, '')}`
    return new URL(url).hostname.endsWith('esdemarca.com') ? url : null
  } catch {
    return null
  }
}
// Detalhes explícitos do ficheiro (mesmas regras de scripts/details-esdemarca.mjs;
// nada é inventado): "Fecho:" e "Material exterior:" no fim da descrição e a
// frase "sola de borracha" no texto. "Fecho: Nenhum" e o ajuste não se usam.
const CLOSURE_MAP = { 'cordão': 'Atacadores', cordao: 'Atacadores', velcro: 'Fecho de velcro', 'zíper': 'Fecho de correr', ziper: 'Fecho de correr', fivela: 'Fivela' }
const MATERIAL_MAP = {
  'couro': 'Couro', 'sintético': 'Sintético', 'sintetico': 'Sintético', 'camurça': 'Camurça', 'camurca': 'Camurça', 'tecido': 'Têxtil', 'mesh': 'Malha',
  'serraje': 'Serraje', 'nubuck': 'Nubuck', 'charão': 'Verniz', 'charao': 'Verniz', 'poliéster reciclado': 'Poliéster reciclado',
  'nylon reciclado': 'Nylon reciclado', 'couro sintético': 'Couro sintético',
}
const SOLE_RUBBER = /\bsola\s+(?:exterior\s+)?de\s+borracha\b/i
export function detailsOf(p) {
  const d = String(p?.description || '')
  const i = d.lastIndexOf('Ref.:')
  const tail = i >= 0 ? d.slice(i) : ''
  const prose = i >= 0 ? d.slice(0, i) : d
  const kv = {}
  for (const part of tail.split(/,\s*(?=[A-ZÀ-Ý][^,:]{1,30}:)/)) { const j = part.indexOf(':'); if (j > 0) kv[part.slice(0, j).trim()] = part.slice(j + 1).trim() }
  return {
    closure_type: CLOSURE_MAP[String(kv['Fecho'] || '').toLowerCase()] || null,
    material: MATERIAL_MAP[String(kv['Material exterior'] || '').toLowerCase()] || null,
    sole_type: SOLE_RUBBER.test(prose) ? 'Sola de borracha' : null,
  }
}

export const articleId = (link, sku) => {
  let dl = ''
  try { dl = new URL(link).searchParams.get('dl') || '' } catch {}
  return /-(\d{6,9})\.html/.exec(dl)?.[1] || /^(\d{6,9})/.exec(sku || '')?.[1] || null
}

// ------------------------------------------------------------------ Revisão
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function reviewSheet() {
  const { default: sharp } = await import('sharp')
  const rows = await sb(`products?source=eq.${SOURCE}&is_active=eq.false&select=id,slug,model_name,color,category,gender,image_url,brands(name),product_offers(price,size,in_stock)&order=created_at.desc&limit=60`)
  const items = rows.map((p) => {
    const prices = (p.product_offers ?? []).map((o) => Number(o.price))
    return { ...p, from: prices.length ? Math.min(...prices) : null, sizes: (p.product_offers ?? []).length }
  })
  console.log(`Ténis escondidos da Esdemarca: ${items.length}`)
  for (const p of items) console.log(`REVISAO | ${p.slug} | ${p.brands?.name} | ${p.model_name} | ${p.color} | ${p.gender} | ${p.category} | desde ${p.from} € | ${p.sizes} tamanhos`)
  const COLS = 5, W = 260, IMG = 200, HH = 310
  const rowsN = Math.ceil(items.length / COLS)
  const layers = []
  for (let i = 0; i < items.length; i++) {
    const p = items[i]
    const x = (i % COLS) * W
    const y = Math.floor(i / COLS) * HH
    try {
      const res = await fetch(p.image_url)
      const img = await sharp(Buffer.from(await res.arrayBuffer())).resize(W - 8, IMG, { fit: 'contain', background: '#F9FAFB' }).flatten({ background: '#F9FAFB' }).png().toBuffer()
      layers.push({ input: img, left: x + 4, top: y + 4 })
    } catch (e) { console.log(`sem foto tratada: ${p.slug}`) }
    const lines = [
      [`${p.brands?.name ?? ''}`.slice(0, 30), 12, 400],
      [`${p.model_name}`.slice(0, 30), 15, 700],
      [`${p.color || ''} · ${p.gender}`.slice(0, 34), 12, 400],
      [`${p.category} · desde ${p.from} € · ${p.sizes} tam.`.slice(0, 38), 12, 400],
    ]
    const text = lines.map(([t, size, weight], k) => `<text x="10" y="${22 + k * 20}" font-family="DejaVu Sans, Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="#17232B">${esc(t)}</text>`).join('')
    layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${HH - IMG - 8}">${text}</svg>`), left: x, top: y + IMG + 8 })
  }
  const sheet = await sharp({ create: { width: COLS * W, height: Math.max(1, rowsN) * HH, channels: 3, background: '#FFFFFF' } }).composite(layers).webp({ quality: 82 }).toBuffer()
  const path = `_review/esdemarca-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.webp`
  console.log(`FOLHA ${await uploadPhoto({ supabaseUrl: SUPABASE_URL, key: SUPABASE_KEY, path, buffer: sheet })}`)
}

// -------------------------------------------------------------------- Main
async function main() {
  if (MODE === 'review') {
    try { await reviewSheet() } catch (e) { console.error(String(e?.stack || e)); process.exitCode = 1 }
    process.exit(process.exitCode || 0)
  }

  const t0 = Date.now()
  const now = new Date().toISOString()
  const report = {
    mode: MODE, limit: LIMIT, activateNew: ACTIVATE_NEW, shopCategories: [...SHOP_CATEGORIES],
    rows: 0, inScopeRows: 0, skippedName: 0, skippedNotSneaker: 0, skippedWrongSite: 0, skippedSize: 0, skippedPrice: 0, skippedNoPhoto: 0, skippedOutOfStock: 0,
    groups: 0, created: 0, createdOffers: 0, updatedOffers: 0, priceChanges: 0, markedOutOfStock: 0,
    matchedExisting: 0, matchedOwn: 0, offersOnExisting: 0, photosDone: 0, photosFailed: 0, namesFixed: 0, activated: 0, deactivated: 0,
    photoErrors: [], newBrands: [], categories: {}, genders: {}, brands: {}, matchedBySource: {}, colors: {}, materials: {},
    shipping: {}, expensive: [], badSizes: {}, created_slugs: [], errors: [],
  }
  const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n }

  try {
    // 1) Ler o ficheiro (aos bocados) e juntar as linhas por artigo
    if (MODE !== 'photos') {
      downloadFeed()
      const groups = new Map()
      for await (const p of products()) {
        report.rows++
        if (!SHOP_CATEGORIES.has(String(p.category || '').trim().toLowerCase())) continue
        report.inScopeRows++
        if (!SNEAKER_TITLE.test(p.title || '')) { report.skippedNotSneaker++; continue }
        if (p.in_stock !== 'true') { report.skippedOutOfStock++; continue }
        const url = shopUrl(p.link)
        if (!url) { report.skippedWrongSite++; continue }
        const id = articleId(p.link, p.sku)
        if (!id) continue
        if (NOT_WANTED_NAME.test(p.title || '')) { report.skippedName++; continue }
        const size = normSize(p.size)
        if (!size) { report.skippedSize++; inc(report.badSizes, String(p.size).slice(0, 12)); continue }
        const price = Number(p.price)
        if (!Number.isFinite(price) || price < MIN_PRICE) { report.skippedPrice++; continue }
        if (price > MAX_PRICE) { report.skippedPrice++; if (report.expensive.length < 15) report.expensive.push(`${p.brand} ${p.title} ${price}`); continue }
        const ship = Number(p.price_shipping)
        if (Number.isFinite(ship)) {
          const s = (report.shipping[ship] ||= { n: 0, min: Infinity, max: 0 })
          s.n++; s.min = Math.min(s.min, price); s.max = Math.max(s.max, price)
        }
        let g = groups.get(id)
        if (!g) { g = { id, first: p, rows: [] }; groups.set(id, g) }
        g.rows.push({ size, ean: ean13(p.ean), price: Math.round(price * 100) / 100, url })
      }
      console.log(`Ficheiro: ${report.rows} linhas, ${report.inScopeRows} nas categorias pedidas, ${groups.size} artigos (modelo+cor)`)
      for (const [k, v] of Object.entries(report.shipping)) console.log(`PORTES ${k} € | ${v.n} linhas | preços de ${v.min} a ${v.max} €`)

      // 2) Escolher o que fazer
      let createList = []
      const toCreateAll = []
      for (const g of groups.values()) {
        report.groups++
        const photos = [...g.first.images.filter((i) => i.size === 'large').map((i) => i.url), ...g.first.images.filter((i) => i.size !== 'large').map((i) => i.url)]
        toCreateAll.push({ g, photos, gender: mapGender(g.first.gender_target, g.rows.map((r) => r.size)), category: mapCategory(`${g.first.brand} ${g.first.model} ${g.first.title}`) })
      }

      if (MODE === 'dry') {
        const sample = toCreateAll.slice(0, 12)
        for (const c of sample) {
          const p = c.g.first
          const { color, base } = colorOf(p)
          console.log(`AMOSTRA | ${brandLabel(p.brand)} | ${modelName(p.model, p.title, p.brand, p.color_primary)} | ${color} (${base.join(',')}) | ${c.gender} | ${c.g.rows.length} tamanhos | ${c.photos.length} fotos | ${c.g.rows[0].url}`)
        }
        console.log(JSON.stringify({ ...report, created_slugs: undefined }, null, 1))
        return
      }

      // 3) A loja (criada na primeira vez)
      let store = (await sb(`stores?slug=eq.${STORE_SLUG}&select=id,slug,name`))[0]
      if (!store) {
        store = (await sb('stores', { method: 'POST', body: { slug: STORE_SLUG, name: 'Esdemarca', base_url: 'https://www.esdemarca.com', shipping_base_fee: SHIPPING_FEE }, prefer: 'return=representation' }))[0]
        console.log('Loja Esdemarca criada (portes 5,99 €)')
      }
      // Texto dos portes que o site mostra por baixo do nome da loja.
      await sb(`stores?id=eq.${store.id}`, { method: 'PATCH', body: { shipping_info: SHIPPING_TEXT }, prefer: 'return=minimal' })
      console.log(`Texto dos portes da Esdemarca: ${SHIPPING_TEXT}`)
      if (process.env.AFFILIATE_LINKS === 'on' || process.env.AFFILIATE_LINKS === 'off') {
        const template = process.env.AFFILIATE_LINKS === 'on' ? AFFILIATE_TEMPLATE : null
        await sb(`stores?id=eq.${store.id}`, { method: 'PATCH', body: { affiliate_url_template: template }, prefer: 'return=minimal' })
        console.log(`Links de afiliado da Esdemarca: ${template ? 'LIGADOS' : 'desligados'}`)
      }
      const brands = await sbAll('brands?select=id,slug,name')
      const brandBySlug = new Map(brands.map((b) => [b.slug, b]))

      // 4) Procurar o que já existe no Parjusto (só pelos códigos de barras deste ficheiro)
      const allEans = [...new Set([...groups.values()].flatMap((g) => g.rows.map((r) => r.ean).filter(Boolean)))]
      const gtinRows = await sbIn('product_gtins', 'ean', allEans, 'ean,product_id', 200)
      const productByEan = new Map(gtinRows.map((r) => [r.ean, r.product_id]))
      const ownProducts = await sbAll(`products?source=eq.${SOURCE}&select=id,slug,source_ref,material,is_active,model_name,color,brand_id`)
      const ownByRef = new Map(ownProducts.map((p) => [p.source_ref, p]))
      const matchedIds = [...new Set(gtinRows.map((r) => r.product_id))]
      const matchedProducts = await sbIn('products', 'id', matchedIds, 'id,source,is_active', 100)
      const productById = new Map(matchedProducts.map((p) => [p.id, p]))
      for (const p of ownProducts) productById.set(p.id, { id: p.id, source: SOURCE })
      const storeOffers = await sbAll(`product_offers?store_id=eq.${store.id}&select=id,product_id,size,price,in_stock`)
      console.log(`Parjusto: ${gtinRows.length} códigos de barras já conhecidos, ${ownProducts.length} ténis da Esdemarca, ${storeOffers.length} ofertas da loja`)

      const toCreate = []
      const hiddenFixes = []
      const offerUpserts = []
      const gtinUpserts = []
      const seenOfferKeys = new Set()
      for (const c of toCreateAll) {
        const g = c.g
        const own = ownByRef.get(g.id)
        let productId = own?.id
        // ténis da Esdemarca ainda ESCONDIDOS: corrige o nome e a cor se as regras mudaram
        if (own && !own.is_active) {
          const p = g.first
          const model = modelName(p.model, p.title, p.brand, p.color_primary)
          const { color, base } = colorOf(p)
          if (model !== own.model_name || (color || null) !== (own.color || null)) hiddenFixes.push({ own, p, model, color, base, gender: c.gender })
        }
        if (!productId) {
          const votes = new Map()
          for (const r of g.rows) if (r.ean && productByEan.has(r.ean)) votes.set(productByEan.get(r.ean), (votes.get(productByEan.get(r.ean)) || 0) + 1)
          productId = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
        }
        if (productId) {
          const prod = productById.get(productId)
          if (prod?.source === SOURCE) report.matchedOwn++
          else { report.matchedExisting++; inc(report.matchedBySource, prod?.source || 'manual') }
          if (MODE === 'test') continue
          for (const r of g.rows) {
            const key = `${productId}|${r.size}`
            if (seenOfferKeys.has(key)) continue
            seenOfferKeys.add(key)
            offerUpserts.push({ product_id: productId, store_id: store.id, size: r.size, price: r.price, currency: 'EUR', affiliate_url: r.url, in_stock: true, last_checked_at: now })
            if (r.ean && !productByEan.has(r.ean)) { gtinUpserts.push({ ean: r.ean, product_id: productId, size: r.size }); productByEan.set(r.ean, productId) }
          }
          continue
        }
        if (c.photos.length === 0) { report.skippedNoPhoto++; continue }
        toCreate.push(c)
      }

      // Modo teste: LIMIT ténis variados, alternando marca e género.
      createList = toCreate
      if (MODE === 'test') {
        const buckets = new Map()
        for (const c of toCreate) {
          const k = `${brandOf(c.g.first.brand)}|${c.gender}`
          if (!buckets.has(k)) buckets.set(k, [])
          buckets.get(k).push(c)
        }
        const lists = [...buckets.values()].sort((a, b) => b.length - a.length)
        createList = []
        for (let i = 0; createList.length < LIMIT && lists.some((l) => i < l.length); i++) {
          for (const l of lists) if (i < l.length && createList.length < LIMIT) createList.push(l[i])
        }
      }

      // 4b) Corrigir nomes dos ténis escondidos (o endereço também muda; ainda não está no site)
      for (const f of hiddenFixes) {
        const brand = brandBySlug.get(brandOf(f.p.brand))
        if (!brand) continue
        const base = slugify(`${brand.name} ${f.model} ${f.color || ''} ${f.gender === 'crianca' ? 'crianca' : ''}`).slice(0, 80).replace(/-+$/, '')
        let slug = base
        for (let n = 2; ; n++) {
          const clash = await sb(`products?slug=eq.${encodeURIComponent(slug)}&select=id`)
          if (!clash.length || clash[0].id === f.own.id) break
          slug = base + '-' + n
        }
        await sb(`products?id=eq.${f.own.id}`, { method: 'PATCH', body: { model_name: f.model, slug, color: f.color, base_colors: f.base, updated_at: now }, prefer: 'return=minimal' })
        report.namesFixed++
      }

      // 5) Marcas novas
      const newBrandRows = []
      for (const c of createList) {
        const bname = String(c.g.first.brand || '').trim()
        const slug = brandOf(bname)
        if (slug && !brandBySlug.has(slug) && !newBrandRows.some((b) => b.slug === slug)) newBrandRows.push({ slug, name: brandLabel(bname) })
      }
      if (newBrandRows.length) {
        await sbInsertChunks('brands', newBrandRows, { onConflict: 'slug', ignore: true })
        for (const b of await sbAll('brands?select=id,slug,name')) brandBySlug.set(b.slug, b)
        report.newBrands = newBrandRows.map((b) => b.name)
      }

      // 6) Criar os ténis novos (endereços sem repetir os que já existem)
      const candidates = createList.map((c) => {
        const p = c.g.first
        const brand = brandBySlug.get(brandOf(p.brand))
        const model = modelName(p.model, p.title, p.brand, p.color_primary)
        const { color, base } = colorOf(p)
        const slugBase = slugify(`${brand?.name ?? p.brand} ${model} ${color || ''} ${c.gender === 'crianca' ? 'crianca' : ''}`).slice(0, 80).replace(/-+$/, '')
        return { c, p, brand, model, color, base, slugBase }
      }).filter((x) => x.brand)
      const usedSlugs = new Set((await sbIn('products', 'slug', candidates.map((x) => x.slugBase), 'slug', 100)).map((r) => r.slug))
      const slugOf = new Map()
      for (const x of candidates) {
        let slug = x.slugBase
        for (let n = 2; usedSlugs.has(slug); n++) slug = x.slugBase + '-' + n
        usedSlugs.add(slug)
        slugOf.set(x, slug)
      }
      for (let round = 0; round < 20; round++) {
        const suffixed = [...slugOf.entries()].filter(([x, s]) => s !== x.slugBase)
        if (!suffixed.length) break
        const found = new Set((await sbIn('products', 'slug', suffixed.map(([, s]) => s), 'slug', 100)).map((r) => r.slug))
        const clash = suffixed.filter(([, s]) => found.has(s))
        if (!clash.length) break
        for (const [x] of clash) {
          let slug = x.slugBase
          for (let n = 2; usedSlugs.has(slug); n++) slug = x.slugBase + '-' + n
          usedSlugs.add(slug)
          slugOf.set(x, slug)
        }
      }
      const newProducts = []
      const pending = []
      for (const x of candidates) {
        const { c, p, brand, model, color, base } = x
        const det = detailsOf(p)
        const material = String(p.material_description || '').trim() || det.material || ''
        newProducts.push({
          brand_id: brand.id,
          model_name: model,
          slug: slugOf.get(x),
          category: c.category,
          gender: c.gender,
          image_url: c.photos[0],
          image_urls: c.photos.slice(1, 6),
          color,
          base_colors: base,
          // sempre escondido ao criar: só fica visível depois de a foto estar tratada
          is_active: false,
          article_code: articleCode(p.title),
          // só o que a loja diz de forma explícita (material, fecho e sola; ver detailsOf); nada é inventado
          material: material || null,
          closure_type: det.closure_type,
          sole_type: det.sole_type,
          source: SOURCE,
          source_ref: c.g.id,
          created_at: now,
          updated_at: now,
        })
        pending.push(c)
        inc(report.categories, c.category)
        inc(report.genders, c.gender)
        inc(report.brands, brand.name)
        inc(report.colors, color || '(sem cor)')
        if (material) inc(report.materials, material)
      }
      const created = await sbInsertChunks('products', newProducts, { returning: true, size: 200 })
      const createdByRef = new Map(created.map((p) => [p.source_ref, p]))
      report.created = created.length
      report.created_slugs = created.slice(0, 60).map((p) => p.slug)

      const newOffers = []
      const newGtins = []
      for (const c of pending) {
        const prod = createdByRef.get(c.g.id)
        if (!prod) continue
        const sizes = new Set()
        for (const r of c.g.rows) {
          if (r.ean && !productByEan.has(r.ean)) { newGtins.push({ ean: r.ean, product_id: prod.id, size: r.size }); productByEan.set(r.ean, prod.id) }
          if (sizes.has(r.size)) continue
          sizes.add(r.size)
          newOffers.push({ product_id: prod.id, store_id: store.id, size: r.size, price: r.price, currency: 'EUR', affiliate_url: r.url, in_stock: true, last_checked_at: now, created_at: now })
          seenOfferKeys.add(`${prod.id}|${r.size}`)
        }
      }
      await sbInsertChunks('product_gtins', newGtins, { onConflict: 'ean', ignore: true })
      const insertedOffers = await sbInsertChunks('product_offers', newOffers, { onConflict: 'product_id,store_id,size', ignore: true, returning: true })
      report.createdOffers = insertedOffers.length
      await sbInsertChunks('price_history', insertedOffers.map((o) => ({ product_offer_id: o.id, price: o.price, recorded_at: now })))

      // 7) Preço e stock (só no modo full): ofertas em ténis que já existem
      // e nos ténis desta loja já importados antes
      if (MODE === 'full') {
        await sbInsertChunks('product_gtins', gtinUpserts, { onConflict: 'ean', ignore: true })
        const existingByKey = new Map(storeOffers.map((o) => [`${o.product_id}|${o.size}`, o]))
        const changedPrice = offerUpserts.filter((u) => {
          const old = existingByKey.get(`${u.product_id}|${u.size}`)
          return !old || Number(old.price) !== u.price
        })
        const written = await sbInsertChunks('product_offers', offerUpserts, { onConflict: 'product_id,store_id,size', returning: true })
        report.updatedOffers = written.length
        report.offersOnExisting = offerUpserts.filter((u) => productById.get(u.product_id)?.source !== SOURCE).length
        const idByKey = new Map(written.map((o) => [`${o.product_id}|${o.size}`, o.id]))
        const history = changedPrice.map((u) => ({ product_offer_id: idByKey.get(`${u.product_id}|${u.size}`), price: u.price, recorded_at: now })).filter((h) => h.product_offer_id)
        await sbInsertChunks('price_history', history)
        report.priceChanges = history.length

        // tamanhos que já não estão no ficheiro -> esgotados (o ficheiro só
        // traz o que há em stock); só se o ficheiro veio completo
        if (report.rows >= MIN_ROWS_FOR_SOLDOUT) {
          const gone = storeOffers.filter((o) => o.in_stock && !seenOfferKeys.has(`${o.product_id}|${o.size}`)).map((o) => o.id)
          for (let i = 0; i < gone.length; i += 200) {
            await sb(`product_offers?id=in.(${gone.slice(i, i + 200).join(',')})`, { method: 'PATCH', body: { in_stock: false, last_checked_at: now }, prefer: 'return=minimal' })
          }
          report.markedOutOfStock = gone.length
        } else {
          console.log(`Ficheiro com só ${report.rows} linhas: não marco nada como esgotado`)
        }
      }
    }

    // 8) Fotos: tratar a foto principal dos ténis da Esdemarca que ainda têm a
    // foto original da loja.
    if (MODE !== 'test' || report.created > 0) {
      const todo = (await sbAll(`products?source=eq.${SOURCE}&image_url=not.like.*/product-photos/*&select=id,slug,image_url,image_urls&order=created_at.desc`)).slice(0, PHOTO_LIMIT)
      console.log(`Fotos por tratar: ${todo.length}`)
      let next = 0
      async function worker() {
        while (next < todo.length) {
          const p = todo[next++]
          try {
            const cands = [p.image_url, ...(p.image_urls ?? [])].filter((u, i, all) => u && all.indexOf(u) === i)
            const { url } = await processAndUploadBest({ supabaseUrl: SUPABASE_URL, key: SUPABASE_KEY, sourceUrls: cands, path: `esdemarca/${p.slug}.webp` })
            await sb(`products?id=eq.${p.id}`, { method: 'PATCH', body: { image_url: url, image_urls: cands.slice(0, 6), updated_at: new Date().toISOString() }, prefer: 'return=minimal' })
            report.photosDone++
          } catch (e) {
            report.photosFailed++
            if (report.photoErrors.length < 20) report.photoErrors.push(`${p.slug}: ${String(e?.message || e).slice(0, 120)}`)
          }
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker))
      console.log(`Fotos tratadas: ${report.photosDone}, falharam: ${report.photosFailed}`)
    }

    // 9) Visível / escondido: fica visível o ténis da Esdemarca com foto
    // tratada e pelo menos um tamanho em stock (em qualquer loja); fica
    // escondido o que ficou sem stock nenhum.
    if (ACTIVATE_NEW && MODE !== 'test') {
      const imported = await sbAll(`products?source=eq.${SOURCE}&select=id,slug,source_ref,is_active,category,model_name,image_url,product_offers(in_stock,discontinued_at)&order=id`)
      const toOn = []
      const toOff = []
      for (const p of imported) {
        const hasStock = (p.product_offers ?? []).some((o) => o.in_stock && !o.discontinued_at)
        const photoOk = String(p.image_url || '').includes('/product-photos/')
        // nunca visíveis: nomes que não são ténis e artigos que o Jorge mandou tirar
        const tirar = NEVER_SHOW_REFS.has(String(p.source_ref))
        if (!p.is_active && hasStock && photoOk && !tirar && !NOT_WANTED_NAME.test(p.model_name || '') && !NOT_SHOE_NAME.test(p.model_name || '')) toOn.push(p.id)
        if (p.is_active && (!hasStock || tirar)) toOff.push(p.id)
      }
      for (const [ids, value] of [[toOn, true], [toOff, false]]) {
        for (let i = 0; i < ids.length; i += 200) {
          await sb(`products?id=in.(${ids.slice(i, i + 200).join(',')})`, { method: 'PATCH', body: { is_active: value, updated_at: new Date().toISOString() }, prefer: 'return=minimal' })
        }
      }
      report.activated = toOn.length
      report.deactivated = toOff.length
      console.log(`Visíveis agora: +${toOn.length}, escondidos: ${toOff.length}`)
    }
  } catch (e) {
    report.errors.push(String(e?.stack || e).replaceAll(FEED_URL || '###', '***').slice(0, 2000))
    console.error(String(e?.stack || e).replaceAll(FEED_URL || '###', '***'))
  }

  report.seconds = Math.round((Date.now() - t0) / 1000)
  console.log(JSON.stringify({ ...report, created_slugs: undefined }, null, 1))
  if (MODE !== 'dry') {
    try {
      await sb('import_runs', { method: 'POST', body: { source: SOURCE, mode: MODE, started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(), report }, prefer: 'return=minimal' })
    } catch (e) { console.error('Não consegui guardar o resumo:', e) }
  }
  if (report.errors.length) process.exitCode = 1
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
