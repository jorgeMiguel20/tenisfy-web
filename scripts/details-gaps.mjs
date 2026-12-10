// scripts/details-gaps.mjs
//
// SÓ LEITURA: lista os modelos (marca + género + modelo) com mais ténis
// VISÍVEIS ainda sem material, sola ou fecho, para sabermos onde vale mais a
// pena procurar os detalhes nas páginas oficiais das marcas. Não altera nada.
// Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Falta SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY'); process.exit(1) }
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const empty = (v) => v == null || String(v).trim() === ''

async function page(q, from) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${q}`, { headers: { ...H, Range: `${from}-${from + 999}` } })
    if (r.ok) return r.json()
    if (attempt < 4) { await sleep(2000 * attempt); continue }
    throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`)
  }
}

const rows = []
for (let from = 0; ; from += 1000) {
  const part = await page('products?is_active=eq.true&select=slug,source,gender,model_name,material,sole_type,closure_type,fit,brands(name)&order=id', from)
  rows.push(...part)
  if (part.length < 1000) break
}
const miss = (p) => ['material', 'sole_type', 'closure_type'].filter((f) => empty(p[f]))
const groups = new Map()
let totalMissing = 0
const bySource = {}
for (const p of rows) {
  const m = miss(p)
  if (!m.length) continue
  totalMissing++
  const s = p.source || '(curados)'
  bySource[s] = (bySource[s] || 0) + 1
  const brand = p.brands?.name || '?'
  const key = `${brand}|${p.gender}|${String(p.model_name || '').trim().toLowerCase()}`
  const g = groups.get(key) || { brand, gender: p.gender, model: p.model_name, n: 0, sources: {}, slugs: [], mat: 0, sole: 0, clo: 0 }
  g.n++
  if (m.includes('material')) g.mat++
  if (m.includes('sole_type')) g.sole++
  if (m.includes('closure_type')) g.clo++
  g.sources[s] = (g.sources[s] || 0) + 1
  if (g.slugs.length < 2) g.slugs.push(p.slug)
  groups.set(key, g)
}
console.log(`Ténis visíveis: ${rows.length}; com pelo menos 1 de material/sola/fecho em falta: ${totalMissing}`)
console.log('Por origem: ' + Object.entries(bySource).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(' | '))
const list = [...groups.values()].sort((a, b) => b.n - a.n)
console.log(`Modelos (marca+género+modelo) diferentes com falta: ${list.length}`)
let acc = 0
const cum = [10, 25, 50, 100, 200, 400].map((k) => { const s = list.slice(0, k).reduce((t, g) => t + g.n, 0); return `top ${k}: ${s}` })
console.log('Ténis cobertos pelos modelos mais frequentes -> ' + cum.join(' | '))
const brands = {}
for (const g of list) brands[g.brand] = (brands[g.brand] || 0) + g.n
console.log('\nPor marca (ténis com falta): ' + Object.entries(brands).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([b, n]) => `${b} ${n}`).join(' | '))
console.log('\nTOP 60 MODELOS (ténis com falta | marca | género | modelo | origens | exemplo):')
for (const g of list.slice(0, 60)) acc += g.n, console.log(`${String(g.n).padStart(4)} | ${g.brand} | ${g.gender} | ${g.model} | ${Object.entries(g.sources).map(([s, n]) => `${s}:${n}`).join(',')} | ${g.slugs[0]}`)

// Lista completa em formato simples (para a folha de trabalho do Jorge): os 500
// modelos com mais ténis em falta.
console.log('\nLISTA (n | falta material | falta sola | falta fecho | marca | género | modelo | exemplo):')
for (const g of list.slice(0, 500)) console.log(`L|${g.n}|${g.mat}|${g.sole}|${g.clo}|${g.brand}|${g.gender}|${g.model}|${g.slugs[0]}`)
