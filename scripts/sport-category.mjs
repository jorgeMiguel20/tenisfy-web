// scripts/sport-category.mjs
//
// Regras partilhadas pelos importadores para colocar os ténis de desportos
// de pavilhão e de raquete nas categorias do menu "Desporto" do site:
// padel, tenis, voleibol, andebol e basquetebol.
//
// Só entram modelos de desempenho claramente identificados (por nome). Os
// ténis de moda com nomes parecidos (Veja Volley, Nike Tennis Classic,
// adidas Handball Spezial, Grand Tennis, etc.) ficam de fora de propósito e
// continuam em "lifestyle". Devolve null quando não for nenhum destes desportos.
const SEP = '[\\s-]*'

const RULES = [
  ['padel', /\bpadel\b/],
  ['basquetebol', new RegExp(`\\bdame${SEP}x\\b|harden${SEP}volume`)],
  ['voleibol', new RegExp(`crazyflight|gel${SEP}rocket`)],
  ['andebol', /counterblast/],
  ['tenis', new RegExp(
    [
      'barricade', 'avacourt', 'avaflash', 'courtjam',
      `game${SEP}court`, `gel${SEP}resolution`, `gel${SEP}challenger`,
      `solution${SEP}speed`, `zoom${SEP}vapor`, `vapor${SEP}lite`,
      `tennis${SEP}point`, `ag${SEP}lt${SEP}ultra`,
    ].join('|'),
  )],
]

export function sportCategory(text) {
  const t = String(text || '').toLowerCase()
  for (const [category, re] of RULES) if (re.test(t)) return category
  return null
}
