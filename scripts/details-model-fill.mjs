// scripts/details-model-fill.mjs
//
// Preenche o FECHO de modelos inteiros (marca + género + modelo) com um valor
// confirmado numa página oficial da marca. Só preenche campos VAZIOS de ténis
// visíveis; nunca altera um valor que já exista. Por segurança, ignora o
// modelo se algum ténis dele já tiver um fecho de outro tipo (ex.: atacadores
// vs. velcro). Modo DRY (por omissão): só mostra o que faria. APPLY=true: grava.
// A lista abaixo só leva modelos confirmados (fonte = página oficial vista).
// Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, APPLY.
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const APPLY = process.env.APPLY === 'true'
if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Falta SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY'); process.exit(1) }
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const empty = (v) => v == null || String(v).trim() === ''

// Modelos confirmados em páginas oficiais (nada inventado).
const MODELS = [
  { brand: 'Vans', gender: 'crianca', model: 'Old Skool V', closure: 'Fecho de velcro', klass: 'velcro',
    source: 'vans.com Old Skool V: "triple hook-and-loop closures" (cor Black / True White)' },
  { brand: 'Vans', gender: 'homem', model: 'Old Skool', closure: 'Atacadores', klass: 'laces',
    source: 'vans.com Old Skool (adulto), 3 cores lidas: "Lace-up closure"' },
]
const CLASS = (v) => (/velcro|aderente|hook|tira/i.test(v) ? 'velcro' : /atacador|cord[aã]o|lace/i.test(v) ? 'laces' : /slip|el[aá]stic|sem atacadores/i.test(v) ? 'slip' : /correr|z[ií]p/i.test(v) ? 'zip' : 'other')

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

let totalFill = 0
for (const m of MODELS) {
  const q = `products?is_active=eq.true&gender=eq.${m.gender}&model_name=ilike.${encodeURIComponent(m.model)}&brands.name=eq.${encodeURIComponent(m.brand)}&select=id,slug,source,color,closure_type,brands!inner(name)&order=id`
  const rows = []
  for (let from = 0; ; from += 1000) {
    const part = await sb(q, { range: `${from}-${from + 999}` })
    rows.push(...part)
    if (part.length < 1000) break
  }
  const existing = {}
  for (const p of rows) if (!empty(p.closure_type)) existing[p.closure_type] = (existing[p.closure_type] || 0) + 1
  const classes = new Set(Object.keys(existing).map(CLASS))
  const targets = rows.filter((p) => empty(p.closure_type))
  console.log(`\n${m.brand} | ${m.gender} | ${m.model}  ->  "${m.closure}"`)
  console.log(`  Fonte: ${m.source}`)
  console.log(`  Ténis visíveis do modelo: ${rows.length}; já com fecho: ${rows.length - targets.length}; sem fecho: ${targets.length}`)
  console.log(`  Fechos que já existem neste modelo: ${Object.entries(existing).map(([v, n]) => `${v} (${n})`).join(' | ') || '(nenhum)'}`)
  const conflict = [...classes].filter((c) => c !== m.klass)
  if (conflict.length) { console.log(`  IGNORADO: já existem fechos de outro tipo (${conflict.join(', ')}) neste modelo; não se grava.`); continue }
  console.log(`  Ténis a preencher (até 8 exemplos): ${targets.slice(0, 8).map((p) => `${p.slug} [${p.source || 'curados'}]`).join(', ')}`)
  totalFill += targets.length
  if (APPLY && targets.length) {
    const ids = targets.map((p) => p.id)
    for (let i = 0; i < ids.length; i += 150) {
      const chunk = ids.slice(i, i + 150)
      await sb(`products?id=in.(${chunk.map((id) => `"${id}"`).join(',')})&or=(closure_type.is.null,closure_type.eq.)`, { method: 'PATCH', body: { closure_type: m.closure }, prefer: 'return=minimal' })
    }
    console.log(`  Gravado: ${targets.length} ténis.`)
  }
}
console.log(APPLY ? `\nTotal gravado: ${totalFill} ténis.` : `\n(Simulação: nada foi gravado. Ténis que seriam preenchidos: ${totalFill}.)`)
