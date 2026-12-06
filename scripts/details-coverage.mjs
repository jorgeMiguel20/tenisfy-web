// scripts/details-coverage.mjs
//
// Só leitura: conta, por loja de origem, quantos ténis VISÍVEIS têm cada
// "detalhe do produto" preenchido (material, sola, fecho, ajuste, código do
// artigo, peso, drop) e quantos não têm nenhum. Não altera nada.
// Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Falta SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY'); process.exit(1) }
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function page(from) {
  const q = 'products?is_active=eq.true&select=id,source,category,material,sole_type,closure_type,fit,article_code,weight,drop_height&order=id'
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${q}`, { headers: { ...H, Range: `${from}-${from + 999}` } })
    if (r.ok) return r.json()
    if (attempt < 4) { await sleep(2000 * attempt); continue }
    throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`)
  }
}

const FIELDS = ['material', 'sole_type', 'closure_type', 'fit', 'article_code', 'weight', 'drop_height']
const empty = (v) => v == null || String(v).trim() === ''
const by = {}
for (let from = 0; ; from += 1000) {
  const rows = await page(from)
  for (const p of rows) {
    const s = p.source || '(curados à mão)'
    const g = (by[s] ||= { n: 0, none3: 0, none5: 0, ...Object.fromEntries(FIELDS.map((f) => [f, 0])) })
    g.n++
    for (const f of FIELDS) if (!empty(p[f])) g[f]++
    // "sem nada" nos 3 detalhes que a comparação mais usa
    if (['material', 'sole_type', 'closure_type'].every((f) => empty(p[f]))) g.none3++
    if (['material', 'sole_type', 'closure_type', 'fit', 'article_code'].every((f) => empty(p[f]))) g.none5++
  }
  if (rows.length < 1000) break
}

const pad = (v, n) => String(v).padStart(n)
console.log('Ténis visíveis por origem; colunas = quantos têm o detalhe preenchido')
console.log(['origem'.padEnd(20), pad('ténis', 7), ...FIELDS.map((f) => pad(f.slice(0, 9), 10)), pad('sem 3 det.', 11), pad('sem 5 det.', 11)].join(' '))
let total = 0
for (const [s, g] of Object.entries(by).sort((a, b) => b[1].n - a[1].n)) {
  total += g.n
  console.log([s.padEnd(20), pad(g.n, 7), ...FIELDS.map((f) => pad(g[f], 10)), pad(g.none3, 11), pad(g.none5, 11)].join(' '))
}
console.log('TOTAL', total)
