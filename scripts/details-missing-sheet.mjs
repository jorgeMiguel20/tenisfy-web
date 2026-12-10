// scripts/details-missing-sheet.mjs
//
// SÓ LEITURA: cria uma folha Excel (.xlsx) com os detalhes que faltam nos ténis
// visíveis do Parjusto, para o Jorge pesquisar e preencher. Não altera nada
// no site nem na base de dados.
//   Folha "Por modelo": uma linha por modelo (marca + género + modelo), com o
//     número de ténis (cores), o que falta e a ligação para os ver no Parjusto.
//   Folha "Por ténis": uma linha por ténis a que falta material ou fecho, com a
//     ligação direta ao ténis e colunas em branco para preencher.
// Colunas "a preencher" ficam vazias: só se preenchem com o que a marca ou a
// loja dizem de forma explícita (nada inventado).
// Variáveis: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OUT (caminho do ficheiro).
import ExcelJS from 'exceljs'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const OUT = process.env.OUT || 'out/detalhes-em-falta.xlsx'
if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Falta SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY'); process.exit(1) }
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const empty = (v) => v == null || String(v).trim() === ''
const SITE = 'https://www.parjusto.pt'

async function page(from) {
  const q = 'products?is_active=eq.true&select=slug,source,gender,model_name,color,material,sole_type,closure_type,brands(name)&order=id'
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${q}`, { headers: { ...H, Range: `${from}-${from + 999}` } })
    if (r.ok) return r.json()
    if (attempt < 4) { await sleep(2000 * attempt); continue }
    throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`)
  }
}
const rows = []
for (let from = 0; ; from += 1000) {
  const part = await page(from)
  rows.push(...part)
  if (part.length < 1000) break
}

const GENERIC = /^(sapatilhas( baixas)?|casual shoe|casual sport shoe|sneaker|sapatos?|cal[çc]ado|t[êe]nis)$/i
const genderLabel = { homem: 'Homem', mulher: 'Mulher', crianca: 'Criança', unissexo: 'Unissexo' }
const sim = (b) => (b ? 'falta' : '')

const models = new Map()
const perShoe = []
for (const p of rows) {
  const brand = p.brands?.name || '?'
  const model = String(p.model_name || '').trim()
  const noMat = empty(p.material), noSole = empty(p.sole_type), noClo = empty(p.closure_type)
  if (!noMat && !noSole && !noClo) continue
  const key = `${brand}|${p.gender}|${model.toLowerCase()}`
  const g = models.get(key) || { brand, gender: p.gender, model, n: 0, mat: 0, sole: 0, clo: 0, sources: new Set() }
  g.n++; if (noMat) g.mat++; if (noSole) g.sole++; if (noClo) g.clo++
  g.sources.add(p.source || 'curados')
  models.set(key, g)
  if (noMat || noClo) perShoe.push({ brand, model, gender: p.gender, color: p.color, source: p.source || 'curados', slug: p.slug, noMat, noClo, noSole })
}

const wb = new ExcelJS.Workbook()
wb.creator = 'Parjusto'
const head = (ws) => {
  ws.getRow(1).font = { bold: true }
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } }
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } }
}

// ---- Por modelo
const ws1 = wb.addWorksheet('Por modelo')
ws1.columns = [
  { header: 'Marca', key: 'brand', width: 20 }, { header: 'Modelo', key: 'model', width: 30 }, { header: 'Género', key: 'gender', width: 10 },
  { header: 'Nº de ténis (cores)', key: 'n', width: 12 }, { header: 'Sem material', key: 'mat', width: 11 }, { header: 'Sem sola', key: 'sole', width: 10 }, { header: 'Sem fecho', key: 'clo', width: 10 },
  { header: 'Nome de modelo?', key: 'named', width: 14 }, { header: 'Lojas', key: 'src', width: 22 }, { header: 'Ver no Parjusto', key: 'link', width: 16 },
  { header: 'Material (preencher)', key: 'fm', width: 22 }, { header: 'Sola (preencher)', key: 'fs', width: 22 }, { header: 'Fecho (preencher)', key: 'fc', width: 22 }, { header: 'Fonte (endereço da página)', key: 'font', width: 40 },
]
const list = [...models.values()].sort((a, b) => ((b.mat + b.clo) - (a.mat + a.clo)) || (b.n - a.n))
for (const g of list) {
  const q = encodeURIComponent(`${g.brand} ${g.model}`.trim())
  const r = ws1.addRow({
    brand: g.brand, model: g.model, gender: genderLabel[g.gender] || g.gender, n: g.n, mat: g.mat, sole: g.sole, clo: g.clo,
    named: GENERIC.test(g.model) ? 'não (genérico)' : 'sim', src: [...g.sources].join(', '), link: { text: 'Abrir', hyperlink: `${SITE}/catalogo?q=${q}` },
  })
  r.getCell('link').font = { color: { argb: 'FF2563EB' }, underline: true }
}
head(ws1)

// ---- Por ténis (só os que não têm material ou fecho)
const ws2 = wb.addWorksheet('Por ténis')
ws2.columns = [
  { header: 'Marca', key: 'brand', width: 20 }, { header: 'Modelo', key: 'model', width: 30 }, { header: 'Cor', key: 'color', width: 18 }, { header: 'Género', key: 'gender', width: 10 },
  { header: 'Loja', key: 'src', width: 14 }, { header: 'Falta material', key: 'mat', width: 12 }, { header: 'Falta fecho', key: 'clo', width: 11 }, { header: 'Falta sola', key: 'sole', width: 10 }, { header: 'Ténis no Parjusto', key: 'link', width: 18 },
  { header: 'Material (preencher)', key: 'fm', width: 22 }, { header: 'Fecho (preencher)', key: 'fc', width: 22 }, { header: 'Sola (preencher)', key: 'fs', width: 22 }, { header: 'Fonte (endereço da página)', key: 'font', width: 40 },
]
perShoe.sort((a, b) => a.brand.localeCompare(b.brand) || a.model.localeCompare(b.model) || String(a.color).localeCompare(String(b.color)))
for (const s of perShoe) {
  const r = ws2.addRow({ brand: s.brand, model: s.model, color: s.color || '', gender: genderLabel[s.gender] || s.gender, src: s.source, mat: sim(s.noMat), clo: sim(s.noClo), sole: sim(s.noSole), link: { text: 'Abrir', hyperlink: `${SITE}/produto/${s.slug}` } })
  r.getCell('link').font = { color: { argb: 'FF2563EB' }, underline: true }
}
head(ws2)

mkdirSync(dirname(OUT), { recursive: true })
await wb.xlsx.writeFile(OUT)
const named = list.filter((g) => !GENERIC.test(g.model))
console.log(`Ténis visíveis: ${rows.length}`)
console.log(`Modelos com algum detalhe em falta: ${list.length} (com nome de modelo: ${named.length}; genéricos: ${list.length - named.length})`)
console.log(`Ténis sem material ou sem fecho: ${perShoe.length}`)
console.log(`Ténis sem material: ${rows.filter((p) => empty(p.material)).length} | sem fecho: ${rows.filter((p) => empty(p.closure_type)).length} | sem sola: ${rows.filter((p) => empty(p.sole_type)).length}`)
console.log(`Ficheiro escrito: ${OUT}`)
