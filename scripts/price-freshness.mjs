// scripts/price-freshness.mjs
//
// SÓ LEITURA. Mede há quanto tempo foi confirmado o preço (last_checked_at)
// das ofertas em stock dos ténis visíveis no site, por loja, e quantos ténis
// visíveis só têm ofertas "velhas". Não altera nada.
// Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Falta SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY'); process.exit(1) }
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function sb(path) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: H })
    if (r.ok) return r.json()
    if (attempt < 4 && (r.status >= 500 || r.status === 429 || r.status === 408)) { await sleep(2000 * attempt); continue }
    throw new Error(`Supabase GET ${path.split('?')[0]}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`)
  }
}

const stores = new Map((await sb('stores?select=id,slug,name')).map((s) => [s.id, s.slug]))
const now = Date.now()
const DAY = 86400000
const BUCKETS = [['<=1d', 1], ['1-3d', 3], ['3-7d', 7], ['7-14d', 14], ['>14d', Infinity]]
const bucketOf = (ts) => {
  if (!ts) return '>14d'
  const d = (now - new Date(ts).getTime()) / DAY
  return BUCKETS.find(([, max]) => d <= max)[0]
}

// Ofertas em stock de ténis visíveis (paginação por id, mais estável que offset)
const perStore = {}
const perProduct = new Map() // product_id -> { newest: ms, bestStore }
let lastId = '00000000-0000-0000-0000-000000000000', total = 0
for (;;) {
  const rows = await sb(`product_offers?id=gt.${lastId}&in_stock=eq.true&discontinued_at=is.null&products.is_active=eq.true&select=id,product_id,store_id,last_checked_at,products!inner(is_active)&order=id&limit=1000`)
  if (!rows.length) break
  for (const o of rows) {
    const slug = stores.get(o.store_id) || String(o.store_id)
    const b = bucketOf(o.last_checked_at)
    perStore[slug] ??= Object.fromEntries(BUCKETS.map(([k]) => [k, 0]))
    perStore[slug][b]++
    const t = o.last_checked_at ? new Date(o.last_checked_at).getTime() : 0
    const cur = perProduct.get(o.product_id)
    if (!cur || t > cur.newest) perProduct.set(o.product_id, { newest: t, store: slug })
  }
  total += rows.length
  lastId = rows[rows.length - 1].id
  if (rows.length < 1000) break
}

console.log(`Ofertas em stock de ténis visíveis: ${total}; ténis visíveis com alguma oferta em stock: ${perProduct.size}\n`)
console.log('Idade da última confirmação do preço, por loja (nº de ofertas = tamanhos):')
console.log(['loja'.padEnd(16), ...BUCKETS.map(([k]) => k.padStart(8))].join(''))
for (const [slug, c] of Object.entries(perStore).sort((a, b) => Object.values(b[1]).reduce((x, y) => x + y) - Object.values(a[1]).reduce((x, y) => x + y))) {
  console.log([slug.padEnd(16), ...BUCKETS.map(([k]) => String(c[k]).padStart(8))].join(''))
}

// Ténis cuja oferta mais recente já é velha
const prodBuckets = Object.fromEntries(BUCKETS.map(([k]) => [k, 0]))
const oldByStore = {}
for (const [, v] of perProduct) {
  const b = bucketOf(v.newest ? new Date(v.newest).toISOString() : null)
  prodBuckets[b]++
  if (b === '7-14d' || b === '>14d') oldByStore[v.store] = (oldByStore[v.store] || 0) + 1
}
console.log('\nTénis visíveis, pela oferta MAIS RECENTE que têm em stock:')
for (const [k] of BUCKETS) console.log(`  ${k.padEnd(6)} ${prodBuckets[k]}`)
console.log('\nTénis cuja melhor (mais recente) confirmação tem mais de 7 dias, por loja dessa oferta:')
for (const [s, n] of Object.entries(oldByStore).sort((a, b) => b[1] - a[1])) console.log(`  ${s.padEnd(16)} ${n}`)
console.log('\n(Só leitura: nada foi alterado.)')
