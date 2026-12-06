// scripts/details-copy.mjs
//
// Completa os "detalhes do produto" (material, sola, fecho, ajuste) de ténis
// visíveis copiando-os de ténis IDÊNTICOS que já os têm: mesma marca, mesmo
// género e mesmo nome de modelo (de qualquer loja, visíveis ou escondidos).
// Regras (nada é inventado):
//   - só preenche campos VAZIOS; nunca altera um valor que já existe;
//   - só copia quando TODOS os ténis idênticos que têm o campo dizem o mesmo
//     (se discordarem, não se copia);
//   - sola, fecho e ajuste: basta 1 ténis idêntico; material: pelo menos 2
//     ténis idênticos a dizerem o mesmo (o material muda mais de cor para cor).
// Modo DRY (por omissão): só conta e mostra uma amostra, não grava nada.
// Modo APPLY=true: grava.
// Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, APPLY.
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const APPLY = process.env.APPLY === 'true'
if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Falta SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY'); process.exit(1) }
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

const FIELDS = ['material', 'sole_type', 'closure_type', 'fit']
const MIN_DONORS = { material: 2, sole_type: 1, closure_type: 1, fit: 1 }
const empty = (v) => v == null || String(v).trim() === ''
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

// Todos os ténis (visíveis e escondidos): os escondidos também servem de fonte.
const all = []
for (let from = 0; ; from += 1000) {
  const rows = await sb(`products?select=id,slug,source,is_active,brand_id,gender,model_name,color,${FIELDS.join(',')}&order=id`, { range: `${from}-${from + 999}` })
  all.push(...rows)
  if (rows.length < 1000) break
}
console.log(`Ténis lidos: ${all.length} (visíveis: ${all.filter((p) => p.is_active).length})`)

const groups = new Map()
for (const p of all) {
  if (!p.brand_id || empty(p.model_name)) continue
  const key = `${p.brand_id}|${norm(p.gender)}|${norm(p.model_name)}`
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(p)
}

const plan = [] // { id, slug, source, field, value, donors }
for (const members of groups.values()) {
  if (members.length < 2) continue
  for (const f of FIELDS) {
    const donors = members.filter((m) => !empty(m[f]))
    if (donors.length < MIN_DONORS[f]) continue
    const values = new Map() // valor normalizado -> { texto, n }
    for (const d of donors) {
      const k = norm(d[f])
      const e = values.get(k) || { text: String(d[f]).trim(), n: 0 }
      e.n++
      values.set(k, e)
    }
    if (values.size !== 1) continue // discordam: não se copia
    const { text } = [...values.values()][0]
    for (const t of members) {
      if (t.is_active && empty(t[f])) plan.push({ id: t.id, slug: t.slug, source: t.source || '(curados)', field: f, value: text, donors: donors.length })
    }
  }
}

const count = {}
const productsTouched = new Set()
for (const x of plan) {
  count[x.source] ||= Object.fromEntries(FIELDS.map((f) => [f, 0]))
  count[x.source][x.field]++
  productsTouched.add(x.id)
}
console.log(`\nCampos que seriam preenchidos, por origem:`)
console.log(['origem'.padEnd(16), ...FIELDS.map((f) => f.padStart(13))].join(' '))
for (const [s, c] of Object.entries(count).sort()) console.log([s.padEnd(16), ...FIELDS.map((f) => String(c[f]).padStart(13))].join(' '))
console.log(`Total de campos: ${plan.length}, em ${productsTouched.size} ténis`)

console.log('\nAmostra (até 6 por campo):')
for (const f of FIELDS) {
  const sample = plan.filter((x) => x.field === f)
  const step = Math.max(1, Math.floor(sample.length / 6))
  for (let i = 0; i < sample.length && i < step * 6; i += step) {
    const x = sample[i]
    console.log(`  ${f.padEnd(13)} ${x.slug}  ->  "${x.value}"  (${x.donors} idêntico(s) concordam)`)
  }
}

if (APPLY) {
  // agrupa por campo+valor para gravar em lotes
  const byFV = new Map()
  for (const x of plan) {
    const k = `${x.field}\u0000${x.value}`
    if (!byFV.has(k)) byFV.set(k, { field: x.field, value: x.value, ids: [] })
    byFV.get(k).ids.push(x.id)
  }
  let done = 0
  for (const { field, value, ids } of byFV.values()) {
    for (let i = 0; i < ids.length; i += 150) {
      const chunk = ids.slice(i, i + 150)
      // só grava se o campo ainda estiver vazio (nunca sobrepõe)
      await sb(`products?id=in.(${chunk.map((id) => `"${id}"`).join(',')})&${field}=is.null`, { method: 'PATCH', body: { [field]: value }, prefer: 'return=minimal' })
      done += chunk.length
    }
  }
  console.log(`\nGravado: ${done} campos.`)
} else {
  console.log('\n(Simulação: nada foi gravado.)')
}
