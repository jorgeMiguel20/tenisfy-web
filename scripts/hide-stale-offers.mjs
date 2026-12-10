// scripts/hide-stale-offers.mjs
//
// Regra do Jorge: só fica no site o que temos a certeza de que o preço está certo.
// Uma oferta cujo preço não é confirmado há mais de DAYS dias (last_checked_at)
// passa a "sem stock" (in_stock = false). Os ténis que ficam SEM nenhuma oferta
// em stock passam a escondidos (is_active = false), exceto os "curados à mão"
// (sem origem de importação), que só são listados para rever à mão.
// Nada é apagado; se a loja voltar a confirmar o preço (feed ou verificação
// diária), a oferta e o ténis voltam sozinhos.
// Modo DRY (por omissão): só conta e lista. APPLY=true: grava.
// INCLUDE_CURATED=true: aplica a mesma regra também aos ténis curados à mão.
// Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DAYS (7), APPLY, INCLUDE_CURATED.
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const APPLY = process.env.APPLY === 'true'
const DAYS = Number(process.env.DAYS || 7)
const INCLUDE_CURATED = process.env.INCLUDE_CURATED === 'true'
if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Falta SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY'); process.exit(1) }
if (!(DAYS >= 1)) { console.error('DAYS inválido'); process.exit(1) }
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function sb(path, { method = 'GET', body, prefer } = {}) {
  const headers = { ...H }
  if (prefer) headers.Prefer = prefer
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
    if (r.ok) { const t = await r.text(); return t ? JSON.parse(t) : null }
    if (attempt < 4 && (r.status >= 500 || r.status === 429 || r.status === 408)) { await sleep(2000 * attempt); continue }
    throw new Error(`Supabase ${method} ${path.split('?')[0]}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`)
  }
}
const inList = (v) => v.map((x) => `"${String(x).replace(/"/g, '')}"`).join(',')

const stores = new Map((await sb('stores?select=id,slug')).map((s) => [s.id, s.slug]))
const cutoff = Date.now() - DAYS * 86400000
console.log(`${APPLY ? 'A APLICAR' : 'SIMULAÇÃO (nada é alterado)'} - ofertas sem confirmação há mais de ${DAYS} dias`)

// Todas as ofertas em stock de ténis visíveis (paginação por id UUID)
const offers = []
let lastId = '00000000-0000-0000-0000-000000000000'
for (;;) {
  const rows = await sb(`product_offers?id=gt.${lastId}&in_stock=eq.true&discontinued_at=is.null&products.is_active=eq.true&select=id,product_id,store_id,last_checked_at,products!inner(slug,source,is_active)&order=id&limit=1000`)
  if (!rows.length) break
  offers.push(...rows)
  lastId = rows[rows.length - 1].id
  if (rows.length < 1000) break
}
const isStale = (o) => !o.last_checked_at || new Date(o.last_checked_at).getTime() < cutoff
const byProduct = new Map()
for (const o of offers) {
  const p = byProduct.get(o.product_id) || { slug: o.products.slug, source: o.products.source, offers: [] }
  p.offers.push(o)
  byProduct.set(o.product_id, p)
}

const staleOffers = []      // ofertas a pôr sem stock
const toHide = []           // ténis importados que ficam sem nenhuma oferta fresca
const curatedAffected = []  // ténis curados com ofertas velhas (não tocados)
const staleByStore = {}
for (const [id, p] of byProduct) {
  const stale = p.offers.filter(isStale)
  if (!stale.length) continue
  const allStale = stale.length === p.offers.length
  if (!p.source) {
    curatedAffected.push({ slug: p.slug, velhas: stale.length, total: p.offers.length, todas: allStale })
    if (!INCLUDE_CURATED) continue
  }
  staleOffers.push(...stale)
  for (const o of stale) { const s = stores.get(o.store_id) || o.store_id; staleByStore[s] = (staleByStore[s] || 0) + 1 }
  if (allStale) toHide.push({ id, slug: p.slug, source: p.source || 'curado', loja: stores.get(p.offers[0].store_id) })
}

console.log(`\nOfertas em stock de ténis visíveis: ${offers.length}, em ${byProduct.size} ténis`)
console.log(`Ofertas velhas (a pôr sem stock, ténis importados): ${staleOffers.length}`)
for (const [s, n] of Object.entries(staleByStore).sort((a, b) => b[1] - a[1])) console.log(`  ${s.padEnd(18)} ${n}`)
const hideBy = {}
for (const p of toHide) hideBy[p.source] = (hideBy[p.source] || 0) + 1
console.log(`\nTénis importados que ficam SEM nenhuma oferta fresca (a esconder): ${toHide.length}`)
for (const [s, n] of Object.entries(hideBy).sort((a, b) => b[1] - a[1])) console.log(`  origem ${s.padEnd(14)} ${n}`)
console.log(`  exemplos: ${toHide.slice(0, 15).map((p) => p.slug).join(', ')}`)
console.log(`\nTénis curados à mão com ofertas velhas (${INCLUDE_CURATED ? 'INCLUÍDOS' : 'NÃO tocados, rever à mão'}): ${curatedAffected.length}`)
for (const c of curatedAffected) console.log(`  ${c.slug}: ${c.velhas} de ${c.total} ofertas velhas${c.todas ? ' (TODAS velhas)' : ''}`)

const hiddenCurated = toHide.filter((p) => p.source === 'curado')
if (hiddenCurated.length) console.log(`\nCurados escondidos (repor à mão quando o preço for confirmado): ${hiddenCurated.map((p) => p.slug).join(', ')}`)

if (APPLY) {
  for (let i = 0; i < staleOffers.length; i += 150) {
    const ids = staleOffers.slice(i, i + 150).map((o) => o.id)
    await sb(`product_offers?id=in.(${inList(ids)})`, { method: 'PATCH', body: { in_stock: false }, prefer: 'return=minimal' })
  }
  for (let i = 0; i < toHide.length; i += 150) {
    const ids = toHide.slice(i, i + 150).map((p) => p.id)
    await sb(`products?id=in.(${inList(ids)})`, { method: 'PATCH', body: { is_active: false }, prefer: 'return=minimal' })
  }
  console.log(`\nGravado: ${staleOffers.length} ofertas sem stock; ${toHide.length} ténis escondidos.`)
} else {
  console.log('\n(Simulação: nada foi gravado.)')
}
