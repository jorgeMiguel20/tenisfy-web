// scripts/hide-store-offers.mjs
//
// Esconde do site as ofertas de UMA loja (por exemplo, quando o programa de
// afiliados fecha e deixamos de receber preços e stock atualizados):
//   1. marca como "sem stock" (in_stock = false) todas as ofertas dessa loja
//      que estavam em stock - nada é apagado, por isso é reversível (basta
//      voltar a importar a loja);
//   2. os ténis que ficam SEM nenhuma oferta em stock em lado nenhum passam a
//      escondidos (is_active = false). Ténis que ainda têm stock noutra loja
//      continuam visíveis, só sem a oferta desta loja. Ténis "curados" à mão
//      (sem origem de importação) nunca são escondidos por aqui: ficam só
//      listados no resumo.
//
// Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STORE_SLUG (ex.
// direct-volley) e APPLY ("true" para aplicar; qualquer outro valor = só
// contar, sem alterar nada).
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const STORE_SLUG = (process.env.STORE_SLUG || '').trim()
const APPLY = process.env.APPLY === 'true'
for (const [v, n] of [[SUPABASE_URL, 'SUPABASE_URL'], [SUPABASE_KEY, 'SUPABASE_SERVICE_ROLE_KEY'], [STORE_SLUG, 'STORE_SLUG']]) {
  if (!v) { console.error(`Falta a variável ${n}`); process.exit(1) }
}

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
    if (attempt < 4 && (r.status >= 500 || r.status === 429 || r.status === 408)) { await sleep(2000 * attempt); continue }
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

const inList = (values) => values.map((v) => `"${String(v).replace(/"/g, '')}"`).join(',')

const store = (await sb(`stores?slug=eq.${encodeURIComponent(STORE_SLUG)}&select=id,slug,name`))[0]
if (!store) { console.error(`Loja não encontrada: ${STORE_SLUG}`); process.exit(1) }
console.log(`Loja: ${store.name} (${store.slug}) - ${APPLY ? 'A APLICAR' : 'só a contar (nada é alterado)'}`)

// 1) Ofertas desta loja que estão em stock
const offers = await sbAll(`product_offers?store_id=eq.${store.id}&in_stock=eq.true&select=id,product_id&order=id`)
const productIds = [...new Set(offers.map((o) => o.product_id))]
console.log(`Ofertas em stock desta loja: ${offers.length}, em ${productIds.length} ténis`)

if (APPLY) {
  const SIZE = 200
  let done = 0
  for (let i = 0; i < offers.length; i += SIZE) {
    const ids = offers.slice(i, i + SIZE).map((o) => o.id)
    await sb(`product_offers?id=in.(${inList(ids)})`, { method: 'PATCH', body: { in_stock: false }, prefer: 'return=minimal' })
    done += ids.length
    if ((i / SIZE) % 25 === 0) console.log(`  ofertas escondidas: ${done}/${offers.length}`)
  }
  console.log(`Ofertas marcadas sem stock: ${done}`)
}

// 2) Que ténis ficam sem nenhuma oferta em stock (de qualquer loja)?
const withStock = new Set()
const PCHUNK = 50
for (let i = 0; i < productIds.length; i += PCHUNK) {
  const ids = productIds.slice(i, i + PCHUNK)
  const rows = await sbAll(`product_offers?product_id=in.(${inList(ids)})&in_stock=eq.true&discontinued_at=is.null&store_id=neq.${store.id}&select=product_id&order=id`)
  for (const r of rows) withStock.add(r.product_id)
}
const orphanIds = productIds.filter((id) => !withStock.has(id))
console.log(`Ténis que continuam com stock noutra loja: ${productIds.length - orphanIds.length}`)
console.log(`Ténis sem stock em mais nenhuma loja: ${orphanIds.length}`)

// Entre estes, só os que estão visíveis; os curados à mão ficam de fora.
const orphanProducts = []
for (let i = 0; i < orphanIds.length; i += 100) {
  const ids = orphanIds.slice(i, i + 100)
  orphanProducts.push(...(await sb(`products?id=in.(${inList(ids)})&select=id,slug,is_active,source`)))
}
const visible = orphanProducts.filter((p) => p.is_active)
const toHide = visible.filter((p) => p.source)
const curated = visible.filter((p) => !p.source)
console.log(`  destes, visíveis agora: ${visible.length} (a esconder: ${toHide.length}; curados à mão, não tocados: ${curated.length})`)
if (curated.length) console.log(`  curados (rever à mão): ${curated.map((p) => p.slug).join(', ')}`)

if (APPLY) {
  let hidden = 0
  for (let i = 0; i < toHide.length; i += 100) {
    const ids = toHide.slice(i, i + 100).map((p) => p.id)
    await sb(`products?id=in.(${inList(ids)})`, { method: 'PATCH', body: { is_active: false }, prefer: 'return=minimal' })
    hidden += ids.length
  }
  console.log(`Ténis escondidos: ${hidden}`)
}

console.log(JSON.stringify({
  loja: store.slug,
  aplicado: APPLY,
  ofertas_em_stock: offers.length,
  tenis_com_oferta: productIds.length,
  continuam_com_stock_noutra_loja: productIds.length - orphanIds.length,
  sem_stock_em_mais_lado_nenhum: orphanIds.length,
  visiveis_a_esconder: toHide.length,
  curados_nao_tocados: curated.length,
}))
