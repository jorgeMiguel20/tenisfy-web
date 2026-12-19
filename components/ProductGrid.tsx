// components/ProductGrid.tsx
'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import ProductCard from './ProductCard'
import SortDropdown from './SortDropdown'
import FilterDrawer from './FilterDrawer'
import type { ProductWithPrice } from '@/lib/types'
import { GENDER_GROUPS, GENDER_GROUP_VALUES, type GenderGroupValue } from '@/lib/genderGroups'
import { useCompare } from '@/lib/compare'
import { compareSizes } from '@/lib/sizeSort'
import { COLOR_SWATCHES } from '@/lib/colors'
import {
  GENDER_LABELS,
  applyAttributeFilters,
  buildBrandOptions,
  buildColorOptions,
  capitalize,
  categoryLabel,
  priceBoundsFromProducts,
  toggleValue,
  type FilterOption,
} from '@/lib/productFilters'

// A pesquisa por foto deixou de estar aqui - passou para o modal unificado
// aberto pela lupa do cabeçalho (ver components/SearchModal.tsx), por isso
// este ficheiro já não precisa do estado/lógica de pesquisa por imagem.

type SortOrder = 'default' | 'price-asc' | 'price-desc' | 'newest'

// Quantos cartões se mostram de cada vez. O catálogo tem milhares de ténis:
// desenhar todos de uma vez deixava a página lenta, por isso aparecem 48 e,
// quando se chega perto do fim, aparecem automaticamente os 48 seguintes
// (sem botão "Ver mais" - pedido do Jorge). Os filtros, a contagem de
// produtos e a ordenação continuam a contar com o catálogo todo.
const GRID_PAGE_SIZE = 48

const SORT_OPTIONS: { value: SortOrder; label: string }[] = [
  { value: 'default', label: 'Relevância' },
  { value: 'newest', label: 'Mais recentes' },
  { value: 'price-asc', label: 'Preço menor' },
  { value: 'price-desc', label: 'Preço maior' },
]

// Rótulo dos grupos de filtros - o mesmo estilo de rótulo do resto do site
// (11px, maiúsculas, peso 500, espaçamento 0.08em, cinzento #5C6770).
const FILTER_LABEL = 'text-[11px] font-medium uppercase tracking-[0.08em] text-[#5C6770]'

// Separação entre grupos dentro do painel: uma linha de 1px por baixo de
// cada grupo (a última fica sem linha, encostada ao rodapé do painel).
const DRAWER_GROUP = 'border-b border-[#17232B]/10 py-5 last:border-b-0'

function sidebarItemClass(active: boolean) {
  return `flex min-h-[44px] items-center gap-2.5 px-3 rounded-none text-sm font-medium text-left transition-colors ${
    active ? 'bg-[#123F3A] text-white' : 'text-[#5C6770] hover:bg-[#F9FBFC] hover:text-[#17232B]'
  }`
}

export function FilterIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 4h18l-7 8v6l-4 2v-8L3 4z" />
    </svg>
  )
}

type DesktopGridCols = 3 | 4 | 5

// Ícone com N barras verticais, para representar visualmente cada opção do
// seletor de vista de grelha (3/4/5 colunas).
function GridColumnsIcon({ cols, className }: { cols: number; className?: string }) {
  const gap = 2.5
  const barWidth = (20 - gap * (cols - 1)) / cols
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none">
      {Array.from({ length: cols }).map((_, i) => (
        <rect
          key={i}
          x={i * (barWidth + gap)}
          y={3}
          width={barWidth}
          height={14}
          rx={1}
          fill="currentColor"
        />
      ))}
    </svg>
  )
}

// Seletor de vista de grelha (3/4/5 colunas) - só para desktop (a partir do
// breakpoint xl), tal como no site de referência do Jorge. No mobile/tablet
// a grelha mantém sempre 2/3 colunas responsivas, por isso este controlo
// nem aparece nesses tamanhos de ecrã.
function DesktopGridViewToggle({
  value,
  onChange,
}: {
  value: DesktopGridCols
  onChange: (value: DesktopGridCols) => void
}) {
  const options: DesktopGridCols[] = [3, 4, 5]
  return (
    <div className="hidden xl:flex items-center gap-1 border border-[#17232B]/10 rounded-none p-1">
      {options.map((cols) => (
        <button
          key={cols}
          type="button"
          onClick={() => onChange(cols)}
          aria-label={`Ver em grelha de ${cols} colunas`}
          aria-pressed={value === cols}
          className={`flex items-center justify-center h-7 w-7 rounded-none transition-colors ${
            value === cols ? 'bg-[#17232B] text-white' : 'text-[#5C6770] hover:text-[#17232B]'
          }`}
        >
          <GridColumnsIcon cols={cols} className="h-4 w-4" />
        </button>
      ))}
    </div>
  )
}

type PillOption = FilterOption

function Checkbox({ active }: { active: boolean }) {
  return (
    <span
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-none border ${
        active ? 'border-white' : 'border-[#17232B]/25'
      }`}
    >
      {active && (
        <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
        </svg>
      )}
    </span>
  )
}

// Indicador redondo (radio) para a secção "Ordenar por" dentro da gaveta de
// filtros no mobile - visualmente igual ao Checkbox acima, mas redondo para
// deixar claro que só se pode escolher uma opção de cada vez.
function RadioDot({ active }: { active: boolean }) {
  return (
    <span
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
        active ? 'border-white' : 'border-[#17232B]/25'
      }`}
    >
      {active && <span className="h-2 w-2 rounded-full bg-white" />}
    </span>
  )
}

// Grupo de filtro de seleção múltipla (Marca, Género, Categoria, Tamanho, Cor).
// Quando collapsible=true começa fechado (ou aberto, com defaultOpen) e é
// preciso clicar no título para ver/esconder as opções; mostra ao lado do
// título quantas opções estão escolhidas.
//
// variant:
// - "list" (Marca, Género, Categoria): uma linha por opção, com quadrado e
//   sem rectângulo à volta. Com initialVisible, só se veem as primeiras N
//   (mais as escolhidas) e um "Mostrar mais" abre a lista toda.
// - "sizes" (Tamanho): grelha de caixas, 4 por linha, como na Nike e na
//   BSTN - pedido do Jorge; a lista de uma coluna obrigava a descer muito.
// - "colors" (Cor): caixas de 2 por linha, com a amostra da cor.
export function SidebarFilterGroup({
  label,
  options,
  selected,
  onToggle,
  collapsible = false,
  defaultOpen = false,
  initialVisible,
  variant = 'list',
}: {
  label: string
  options: PillOption[]
  selected: string[]
  onToggle: (value: string) => void
  collapsible?: boolean
  defaultOpen?: boolean
  initialVisible?: number
  variant?: 'list' | 'sizes' | 'colors'
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [expanded, setExpanded] = useState(false)

  if (options.length === 0) return null

  const showOptions = !collapsible || open
  // "2 selecionados" ao lado do título, para se ver o que está escolhido
  // sem ter de abrir o grupo.
  const selectedCount = options.filter((o) => selected.includes(o.value)).length

  const limited = variant === 'list' && initialVisible !== undefined && options.length > initialVisible
  const listOptions =
    limited && !expanded
      ? options.filter((o, index) => index < initialVisible! || selected.includes(o.value))
      : options

  return (
    <div className={collapsible ? 'border-b border-[#17232B]/10 py-4' : DRAWER_GROUP}>
      {collapsible ? (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className={`flex w-full items-center justify-between ${showOptions ? 'mb-3' : ''}`}
        >
          <span className="flex items-baseline gap-2">
            <span className={FILTER_LABEL}>{label}</span>
            {selectedCount > 0 && (
              <span className="text-[11px] font-medium tracking-[0.08em] text-[#123F3A]">
                {selectedCount} selecionado{selectedCount > 1 ? 's' : ''}
              </span>
            )}
          </span>
          <svg
            className={`h-3.5 w-3.5 text-[#5C6770] transition-transform ${open ? 'rotate-180' : ''}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      ) : (
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <p className={FILTER_LABEL}>{label}</p>
          {selectedCount > 0 && (
            <span className="text-[11px] font-medium tracking-[0.08em] text-[#123F3A]">
              {selectedCount} selecionado{selectedCount > 1 ? 's' : ''}
            </span>
          )}
        </div>
      )}

      {showOptions && variant === 'sizes' && (
        <div className="grid grid-cols-4 gap-2">
          {options.map((option) => {
            const active = selected.includes(option.value)
            return (
              <button
                key={option.value}
                type="button"
                role="checkbox"
                aria-checked={active}
                aria-label={`Tamanho ${option.display}`}
                onClick={() => onToggle(option.value)}
                className={`flex min-h-[44px] items-center justify-center rounded-none border px-1 text-sm tabular-nums transition-colors ${
                  active
                    ? 'border-[#123F3A] bg-[#123F3A] font-semibold text-white'
                    : 'border-[#17232B]/15 text-[#17232B] hover:border-[#17232B]'
                }`}
              >
                {option.display}
              </button>
            )
          })}
        </div>
      )}

      {showOptions && variant === 'colors' && (
        <div className="grid grid-cols-2 gap-2">
          {options.map((option) => {
            const active = selected.includes(option.value)
            const swatch = COLOR_SWATCHES[option.value]
            return (
              <button
                key={option.value}
                type="button"
                role="checkbox"
                aria-checked={active}
                onClick={() => onToggle(option.value)}
                className={`flex min-h-[44px] items-center gap-2.5 rounded-none border px-3 text-left text-sm transition-colors ${
                  active
                    ? 'border-[#123F3A] bg-[#123F3A] font-semibold text-white'
                    : 'border-[#17232B]/15 text-[#17232B] hover:border-[#17232B]'
                }`}
              >
                {swatch && (
                  <span
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 rounded-full border ${
                      active ? 'border-white/60' : 'border-[#17232B]/15'
                    }`}
                    style={{ background: swatch }}
                  />
                )}
                <span>{option.display}</span>
                {option.count !== undefined && (
                  <span className={`text-xs tabular-nums ${active ? 'text-white/70' : 'text-[#8A949C]'}`}>
                    ({option.count})
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {showOptions && variant === 'list' && (
        <>
          {/* -mx-3: as linhas têm px-3 (para o fundo verde da opção ativa não
              encostar ao texto), e assim o quadrado fica alinhado com o título.
              Com a lista toda aberta (muitas marcas), ganha scroll próprio. */}
          <div
            className={`-mx-3 flex flex-col gap-0.5 ${
              limited && expanded ? 'max-h-[360px] overflow-y-auto overscroll-contain' : ''
            }`}
          >
            {listOptions.map((option) => {
              const active = selected.includes(option.value)
              return (
                <button
                  key={option.value}
                  type="button"
                  role="checkbox"
                  aria-checked={active}
                  onClick={() => onToggle(option.value)}
                  className={sidebarItemClass(active)}
                >
                  <Checkbox active={active} />
                  <span>{option.display}</span>
                  {option.count !== undefined && (
                    <span className={`text-xs font-normal tabular-nums ${active ? 'text-white/70' : 'text-[#8A949C]'}`}>
                      ({option.count})
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          {limited && (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="mt-3 inline-flex min-h-[36px] items-center gap-2 font-mono text-sm text-[#17232B] underline underline-offset-4"
            >
              {expanded ? 'Mostrar menos' : 'Mostrar mais'}
              <span
                aria-hidden="true"
                className="flex h-5 w-5 items-center justify-center rounded-full border border-[#17232B] text-[15px] leading-none no-underline"
              >
                {expanded ? '−' : '+'}
              </span>
            </button>
          )}
        </>
      )}
    </div>
  )
}

// Slider de intervalo com duas pegas (dois <input type="range"> sobrepostos,
// truque comum para simular um "dual range" nativo) + dois campos numéricos
// sincronizados. Os campos guardam texto próprio (minText/maxText) em vez de
// refletirem `value` diretamente, para o utilizador poder apagar o campo e
// escrever um novo número sem ser interrompido a cada tecla; o valor só é
// aplicado (commit) ao sair do campo ou premir Enter.
function PriceRangeSlider({
  min,
  max,
  value,
  onChange,
  idPrefix,
}: {
  min: number
  max: number
  value: [number, number]
  onChange: (value: [number, number]) => void
  idPrefix: string
}) {
  const [minText, setMinText] = useState(String(value[0]))
  const [maxText, setMaxText] = useState(String(value[1]))
  const [syncedValue, setSyncedValue] = useState(value)

  if (syncedValue[0] !== value[0] || syncedValue[1] !== value[1]) {
    setSyncedValue(value)
    setMinText(String(value[0]))
    setMaxText(String(value[1]))
  }

  function commitMin(raw: string) {
    const parsed = Math.round(Number(raw))
    if (Number.isNaN(parsed)) {
      setMinText(String(value[0]))
      return
    }
    const clamped = Math.min(Math.max(parsed, min), value[1])
    setMinText(String(clamped))
    onChange([clamped, value[1]])
  }

  function commitMax(raw: string) {
    const parsed = Math.round(Number(raw))
    if (Number.isNaN(parsed)) {
      setMaxText(String(value[1]))
      return
    }
    const clamped = Math.max(Math.min(parsed, max), value[0])
    setMaxText(String(clamped))
    onChange([value[0], clamped])
  }

  const range = Math.max(max - min, 1)
  const leftPct = ((value[0] - min) / range) * 100
  const rightPct = ((value[1] - min) / range) * 100
  const minThumbOnTop = value[0] > min + (max - min) / 2

  return (
    <div>
      <div className="flex items-center gap-2 mb-4">
        <div className="relative flex-1">
          <label htmlFor={`${idPrefix}-price-min`} className="sr-only">
            Preço mínimo
          </label>
          <input
            id={`${idPrefix}-price-min`}
            type="number"
            inputMode="numeric"
            min={min}
            max={value[1]}
            value={minText}
            onChange={(e) => setMinText(e.target.value)}
            onBlur={(e) => commitMin(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            className="min-h-[44px] w-full rounded-none border border-[#17232B]/20 pl-3 pr-6 text-base tabular-nums text-[#17232B] focus:border-[#123F3A] focus:outline-none focus:ring-1 focus:ring-[#123F3A] sm:text-sm"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[#5C6770]">
            €
          </span>
        </div>
        <span className="text-[#5C6770] text-sm shrink-0">–</span>
        <div className="relative flex-1">
          <label htmlFor={`${idPrefix}-price-max`} className="sr-only">
            Preço máximo
          </label>
          <input
            id={`${idPrefix}-price-max`}
            type="number"
            inputMode="numeric"
            min={value[0]}
            max={max}
            value={maxText}
            onChange={(e) => setMaxText(e.target.value)}
            onBlur={(e) => commitMax(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            className="min-h-[44px] w-full rounded-none border border-[#17232B]/20 pl-3 pr-6 text-base tabular-nums text-[#17232B] focus:border-[#123F3A] focus:outline-none focus:ring-1 focus:ring-[#123F3A] sm:text-sm"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[#5C6770]">
            €
          </span>
        </div>
      </div>

      <div className="relative h-7">
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1 rounded-none bg-[#17232B]/10" />
        <div
          className="absolute top-1/2 -translate-y-1/2 h-1 rounded-none bg-[#123F3A]"
          style={{ left: `${leftPct}%`, width: `${Math.max(rightPct - leftPct, 0)}%` }}
        />
        <input
          type="range"
          className="price-range-input"
          min={min}
          max={max}
          value={value[0]}
          onChange={(e) => {
            const next = Math.min(Number(e.target.value), value[1])
            onChange([next, value[1]])
          }}
          aria-label="Preço mínimo"
          style={{ zIndex: minThumbOnTop ? 5 : 3 }}
        />
        <input
          type="range"
          className="price-range-input"
          min={min}
          max={max}
          value={value[1]}
          onChange={(e) => {
            const next = Math.max(Number(e.target.value), value[0])
            onChange([value[0], next])
          }}
          aria-label="Preço máximo"
          style={{ zIndex: minThumbOnTop ? 3 : 5 }}
        />
      </div>
    </div>
  )
}

// Mesma "casca" colapsável do SidebarFilterGroup, mas para o slider de preço
// em vez de uma lista de checkboxes. Some se não houver variação de preço
// (0 ou 1 produtos no conjunto atual) já que não haveria nada para filtrar.
export function PriceFilterGroup({
  label,
  min,
  max,
  value,
  onChange,
  collapsible = false,
  idPrefix,
}: {
  label: string
  min: number
  max: number
  value: [number, number]
  onChange: (value: [number, number]) => void
  collapsible?: boolean
  idPrefix: string
}) {
  const [open, setOpen] = useState(false)

  if (min >= max) return null

  const showOptions = !collapsible || open

  return (
    <div className={collapsible ? 'border-b border-[#17232B]/10 py-4' : DRAWER_GROUP}>
      {collapsible ? (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className={`flex w-full items-center justify-between ${showOptions ? 'mb-3' : ''}`}
        >
          <p className={FILTER_LABEL}>{label}</p>
          <svg
            className={`h-3.5 w-3.5 text-[#5C6770] transition-transform ${open ? 'rotate-180' : ''}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      ) : (
        <p className={`${FILTER_LABEL} mb-3`}>{label}</p>
      )}

      {showOptions && (
        <PriceRangeSlider min={min} max={max} value={value} onChange={onChange} idPrefix={idPrefix} />
      )}
    </div>
  )
}

export default function ProductGrid({
  products: initialProducts,
  moreUrl,
  totalCount,
  belowSearch,
  heading,
  hideBrandFilter = false,
}: {
  products: ProductWithPrice[]
  // Carregamento em duas fases (só o catálogo): "products" traz só os
  // primeiros ténis, para a página abrir logo; "moreUrl" é o endereço de
  // onde chega o catálogo completo, em segundo plano, logo a seguir. Sem
  // "moreUrl", "products" já é o catálogo todo (marcas, etc.).
  moreUrl?: string
  // Nº total de ténis, mostrado enquanto o resto ainda está a chegar.
  totalCount?: number
  belowSearch?: React.ReactNode
  // Título próprio no topo (usado nas páginas de marca: nome da marca e
  // total de ténis). Sem isto aparece "Catálogo" ou "Resultados para…".
  heading?: React.ReactNode
  // Esconde o filtro "Marca" (nas páginas de marca a marca já está escolhida).
  hideBrandFilter?: boolean
}) {
  const searchParams = useSearchParams()

  // Catálogo completo, a chegar em segundo plano (ver "moreUrl" acima). Se
  // falhar, tenta mais 2 vezes; se falhar sempre, a grelha fica com os
  // ténis que já tem (nunca fica uma página vazia).
  const [fullList, setFullList] = useState<ProductWithPrice[] | null>(null)
  const [fullListFailed, setFullListFailed] = useState(false)
  useEffect(() => {
    if (!moreUrl) return
    let cancelled = false
    async function load(attempt: number) {
      try {
        // A lista vem em pacotes (moreUrl/1, moreUrl/2, ... moreUrl/10); os
        // pacotes para lá do fim do catálogo vêm vazios, o que é normal.
        // 10 pacotes de 3 500 = até 35 000 ténis (tem de ser igual a
        // CATALOG_GRID_MAX_PARTS em lib/catalogGridList.ts).
        const parts = await Promise.all(
          Array.from({ length: 10 }, (_, i) => i + 1).map(async (n) => {
            const res = await fetch(`${moreUrl}/${n}`)
            if (!res.ok) throw new Error(`HTTP ${res.status} (pacote ${n})`)
            const part = (await res.json()) as ProductWithPrice[]
            if (!Array.isArray(part)) throw new Error(`pacote ${n} inválido`)
            return part
          })
        )
        const list = parts.flat()
        if (list.length === 0) throw new Error('lista vazia')
        if (!cancelled) setFullList(list)
      } catch {
        if (cancelled) return
        if (attempt < 3) setTimeout(() => load(attempt + 1), 3000 * attempt)
        else setFullListFailed(true)
      }
    }
    load(1)
    return () => {
      cancelled = true
    }
  }, [moreUrl])
  const products = fullList ?? initialProducts
  // true enquanto o resto do catálogo ainda não chegou.
  const loadingFull = Boolean(moreUrl) && fullList === null && !fullListFailed

  const [selectedBrands, setSelectedBrands] = useState<string[]>([])
  const [selectedGenders, setSelectedGenders] = useState<string[]>([])
  const [selectedCategories, setSelectedCategories] = useState<string[]>([])
  const [selectedSizes, setSelectedSizes] = useState<string[]>([])
  const [selectedColors, setSelectedColors] = useState<string[]>([])
  const [sortOrder, setSortOrder] = useState<SortOrder>('default')

  // null = ainda não foi ajustado manualmente, "segue" sempre os limites
  // (mín/máx) calculados a partir dos produtos que sobram dos outros
  // filtros. Ao ajustar manualmente passa a guardar o intervalo escolhido.
  const [selectedPriceRange, setSelectedPriceRange] = useState<[number, number] | null>(null)

  // Estado "rascunho" do painel deslizante (drawer): só é aplicado à grelha
  // quando se clica em "Aplicar filtros". Fechar sem aplicar descarta as alterações.
  const [draftBrands, setDraftBrands] = useState<string[]>([])
  const [draftGenders, setDraftGenders] = useState<string[]>([])
  const [draftCategories, setDraftCategories] = useState<string[]>([])
  const [draftSizes, setDraftSizes] = useState<string[]>([])
  const [draftColors, setDraftColors] = useState<string[]>([])
  const [draftSortOrder, setDraftSortOrder] = useState<SortOrder>('default')
  const [draftPriceRange, setDraftPriceRange] = useState<[number, number] | null>(null)

  const [search, setSearch] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)

  // Nº de colunas da grelha no desktop (xl+): 3/4/5, escolhido pelo
  // utilizador no seletor de vista (DesktopGridViewToggle). 4 é o valor
  // por omissão, igual ao comportamento anterior (xl:grid-cols-4).
  const [desktopCols, setDesktopCols] = useState<DesktopGridCols>(4)

  // Seleção de comparação partilhada com o cabeçalho (lib/compare.ts,
  // localStorage): tanto a barra flutuante abaixo como o link "Comparar" no
  // cabeçalho leem a mesma fonte, para nunca desincronizarem.
  const { compareSlugs, toggleCompare: toggleCompareSlug, setCompare, clearCompare } = useCompare()
  const [compareLimitWarning, setCompareLimitWarning] = useState(false)

  // Sincroniza selectedGenders com o parâmetro ?genero= da URL (links do
  // header, ex: "Homem" -> ?genero=homem). O grupo já inclui Unissexo por
  // regra centralizada em lib/genderGroups.ts. Ajustado durante o render
  // (não num useEffect), que é o padrão recomendado pelo React para reagir
  // a um valor externo que muda.
  const genderParam = searchParams.get('genero')
  const [syncedGenderParam, setSyncedGenderParam] = useState<string | null>(null)
  if (genderParam !== syncedGenderParam) {
    setSyncedGenderParam(genderParam)
    if (genderParam && GENDER_GROUP_VALUES.includes(genderParam as GenderGroupValue)) {
      setSelectedGenders([genderParam])
    }
  }

  // Sincroniza selectedCategories com o parâmetro ?categoria= da URL (links
  // do menu Desporto, ex: "Sapatilhas de corrida" -> ?categoria=running;
  // "Todos os sapatos desportivos" junta várias, separadas por vírgula).
  // Mesmo padrão de sincronização que ?genero= acima.
  const categoryParam = searchParams.get('categoria')
  const [syncedCategoryParam, setSyncedCategoryParam] = useState<string | null>(null)
  if (categoryParam !== syncedCategoryParam) {
    setSyncedCategoryParam(categoryParam)
    if (categoryParam) {
      const wanted = categoryParam
        .split(',')
        .map((c) => c.trim().toLowerCase())
        .filter((c) => /^[a-z-]+$/.test(c))
      if (wanted.length > 0) setSelectedCategories(wanted)
    }
  }

  // Sincroniza search com o parâmetro ?q= da URL: usado pela pesquisa do
  // hero da homepage (formulário GET simples, sem JS) e pelos chips de
  // sugestão - mesmo padrão de sincronização que ?genero= acima.
  const searchQueryParam = searchParams.get('q')
  const [syncedSearchParam, setSyncedSearchParam] = useState<string | null>(null)
  if (searchQueryParam !== syncedSearchParam) {
    setSyncedSearchParam(searchQueryParam)
    if (searchQueryParam) setSearch(searchQueryParam)
  }

  // Sincroniza compareSlugs com o parâmetro ?comparar= da URL: usado quando se
  // volta ao catálogo a partir de um placeholder "+ Adicionar produto" na
  // página /comparar, para não perder os produtos já selecionados.
  const compareParam = searchParams.get('comparar')
  const [syncedCompareParam, setSyncedCompareParam] = useState<string | null>(null)
  if (compareParam !== syncedCompareParam) {
    setSyncedCompareParam(compareParam)
    if (compareParam) {
      const slugs = compareParam.split(',').filter(Boolean).slice(0, 3)
      if (slugs.length > 0) setCompare(slugs)
    }
  }

  const sidebarPriceBounds = useMemo(
    () =>
      priceBoundsFromProducts(
        applyAttributeFilters(products, {
          brands: selectedBrands,
          genders: selectedGenders,
          categories: selectedCategories,
          sizes: selectedSizes,
          colors: selectedColors,
          search,
        })
      ),
    [products, selectedBrands, selectedGenders, selectedCategories, selectedSizes, selectedColors, search]
  )

  const drawerPriceBounds = useMemo(
    () =>
      priceBoundsFromProducts(
        applyAttributeFilters(products, {
          brands: draftBrands,
          genders: draftGenders,
          categories: draftCategories,
          sizes: draftSizes,
          colors: draftColors,
          search,
        })
      ),
    [products, draftBrands, draftGenders, draftCategories, draftSizes, draftColors, search]
  )

  // Sempre que os limites mudam (porque outro filtro - Marca, Género, etc. -
  // mudou o conjunto de produtos), o intervalo de preço escolhido volta a
  // seguir o intervalo completo. Isto só dispara quando os LIMITES mudam, não
  // quando o próprio slider é arrastado, por isso não interfere ao usar o
  // filtro de preço isoladamente. Ajustado durante o render, tal como a
  // sincronização de género/comparar acima.
  const [syncedSidebarBounds, setSyncedSidebarBounds] = useState(sidebarPriceBounds)
  if (
    syncedSidebarBounds.min !== sidebarPriceBounds.min ||
    syncedSidebarBounds.max !== sidebarPriceBounds.max
  ) {
    setSyncedSidebarBounds(sidebarPriceBounds)
    setSelectedPriceRange([sidebarPriceBounds.min, sidebarPriceBounds.max])
  }

  const [syncedDrawerBounds, setSyncedDrawerBounds] = useState(drawerPriceBounds)
  if (
    syncedDrawerBounds.min !== drawerPriceBounds.min ||
    syncedDrawerBounds.max !== drawerPriceBounds.max
  ) {
    setSyncedDrawerBounds(drawerPriceBounds)
    setDraftPriceRange([drawerPriceBounds.min, drawerPriceBounds.max])
  }

  const effectiveSelectedPriceRange = useMemo<[number, number]>(
    () => selectedPriceRange ?? [sidebarPriceBounds.min, sidebarPriceBounds.max],
    [selectedPriceRange, sidebarPriceBounds]
  )
  const effectiveDraftPriceRange = useMemo<[number, number]>(
    () => draftPriceRange ?? [drawerPriceBounds.min, drawerPriceBounds.max],
    [draftPriceRange, drawerPriceBounds]
  )

  // Nº de produtos que o painel vai mostrar se se carregar em "Aplicar"
  // (o botão passa a dizer "Ver 23 produtos", como na Nike) - calculado a
  // partir dos filtros ainda por aplicar (rascunho), com o mesmo filtro de
  // preço usado na grelha.
  const draftResultCount = useMemo(() => {
    if (!drawerOpen) return 0
    let result = applyAttributeFilters(products, {
      brands: draftBrands,
      genders: draftGenders,
      categories: draftCategories,
      sizes: draftSizes,
      colors: draftColors,
      search,
    })
    const [draftMin, draftMax] = effectiveDraftPriceRange
    if (draftMin > drawerPriceBounds.min || draftMax < drawerPriceBounds.max) {
      result = result.filter(
        (p) => p.lowest_price !== null && p.lowest_price >= draftMin && p.lowest_price <= draftMax
      )
    }
    return result.length
  }, [
    drawerOpen,
    products,
    draftBrands,
    draftGenders,
    draftCategories,
    draftSizes,
    draftColors,
    search,
    effectiveDraftPriceRange,
    drawerPriceBounds,
  ])

  const isPriceFilterActive =
    effectiveSelectedPriceRange[0] > sidebarPriceBounds.min ||
    effectiveSelectedPriceRange[1] < sidebarPriceBounds.max

  function toggleCompare(product: ProductWithPrice) {
    const ok = toggleCompareSlug(product.slug)
    setCompareLimitWarning(!ok)
  }

  const genderOptions = useMemo(() => {
    return GENDER_GROUP_VALUES.filter((value) =>
      products.some((p) => p.gender && GENDER_GROUPS[value].includes(p.gender))
    ).map((value) => ({ value, display: GENDER_LABELS[value] }))
  }, [products])

  const categoryOptions = useMemo(() => {
    const unique = Array.from(new Set(products.map((p) => p.category).filter(Boolean))) as string[]
    return unique.sort().map((c) => ({ value: c, display: categoryLabel(c) }))
  }, [products])

  const sizeOptions = useMemo(() => {
    const unique = Array.from(new Set(products.flatMap((p) => p.sizes)))
    return unique.sort(compareSizes).map((s) => ({ value: s, display: s }))
  }, [products])

  // Marcas (A–Z) e cores do painel, cada uma com o nº de ténis que sobram dos
  // outros filtros ainda por aplicar. Só se calcula com o painel aberto.
  const drawerFacets = useMemo(() => {
    if (!drawerOpen) return { brandOptions: [] as FilterOption[], colorOptions: [] as FilterOption[] }
    const filters = {
      brands: draftBrands,
      genders: draftGenders,
      categories: draftCategories,
      sizes: draftSizes,
      colors: draftColors,
      search,
    }
    return {
      brandOptions: buildBrandOptions(products, filters),
      colorOptions: buildColorOptions(products, filters),
    }
  }, [drawerOpen, products, draftBrands, draftGenders, draftCategories, draftSizes, draftColors, search])

  const filteredProducts = useMemo(() => {
    let result = applyAttributeFilters(products, {
      brands: selectedBrands,
      genders: selectedGenders,
      categories: selectedCategories,
      sizes: selectedSizes,
      colors: selectedColors,
      search,
    })
    if (isPriceFilterActive) {
      const [priceMin, priceMax] = effectiveSelectedPriceRange
      result = result.filter(
        (p) => p.lowest_price !== null && p.lowest_price >= priceMin && p.lowest_price <= priceMax
      )
    }
    if (sortOrder === 'newest') {
      result = [...result].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      )
    } else if (sortOrder === 'price-asc' || sortOrder === 'price-desc') {
      result = [...result].sort((a, b) => {
        if (a.lowest_price === null) return 1
        if (b.lowest_price === null) return -1
        return sortOrder === 'price-asc'
          ? a.lowest_price - b.lowest_price
          : b.lowest_price - a.lowest_price
      })
    }
    return result
  }, [
    products,
    selectedBrands,
    selectedGenders,
    selectedCategories,
    selectedSizes,
    selectedColors,
    search,
    sortOrder,
    isPriceFilterActive,
    effectiveSelectedPriceRange,
  ])

  // Carregamento contínuo: quantos cartões estão desenhados. Volta aos
  // primeiros 48 sempre que o resultado muda (filtro, pesquisa, ordenação).
  const [visibleCount, setVisibleCount] = useState(GRID_PAGE_SIZE)
  // (Compara o que está escolhido, e não a lista em si: quando o resto do
  // catálogo chega em segundo plano a lista cresce, mas a grelha não deve
  // voltar ao início.)
  const resultKey = JSON.stringify([
    selectedBrands,
    selectedGenders,
    selectedCategories,
    selectedSizes,
    selectedColors,
    search,
    sortOrder,
    isPriceFilterActive ? effectiveSelectedPriceRange : null,
  ])
  const [visibleFor, setVisibleFor] = useState(resultKey)
  if (visibleFor !== resultKey) {
    setVisibleFor(resultKey)
    setVisibleCount(GRID_PAGE_SIZE)
  }
  const visibleProducts = filteredProducts.slice(0, visibleCount)
  const hasMore = visibleCount < filteredProducts.length

  // Marcador invisível no fim da grelha: quando fica a menos de ~1000px do
  // ecrã, juntam-se mais 48 cartões. O observador é recriado depois de cada
  // bloco - se o marcador continuar à vista (ecrã grande), carrega o
  // seguinte logo a seguir.
  const loadMoreRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = loadMoreRef.current
    if (!el || !hasMore) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((count) => count + GRID_PAGE_SIZE)
        }
      },
      { rootMargin: '0px 0px 1000px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasMore, visibleCount, filteredProducts])

  const activeChips = useMemo(() => {
    const chips: { key: string; label: string; onRemove: () => void; outlined?: boolean }[] = []

    // O que a pessoa pesquisou aparece como primeira etiqueta (contorno em
    // vez de fundo escuro, para se distinguir dos filtros) e pode ser tirado
    // com o ×.
    if (search.trim() !== '') {
      chips.push({ key: 'search', label: search.trim(), onRemove: clearSearch, outlined: true })
    }

    for (const brand of selectedBrands) {
      chips.push({
        key: `brand-${brand}`,
        label: brand,
        onRemove: () => setSelectedBrands((prev) => prev.filter((v) => v !== brand)),
      })
    }
    for (const gender of selectedGenders) {
      chips.push({
        key: `gender-${gender}`,
        label: GENDER_LABELS[gender as GenderGroupValue] ?? capitalize(gender),
        onRemove: () => setSelectedGenders((prev) => prev.filter((v) => v !== gender)),
      })
    }
    for (const category of selectedCategories) {
      chips.push({
        key: `category-${category}`,
        label: categoryLabel(category),
        onRemove: () => setSelectedCategories((prev) => prev.filter((v) => v !== category)),
      })
    }
    for (const size of selectedSizes) {
      chips.push({
        key: `size-${size}`,
        label: `Tamanho ${size}`,
        onRemove: () => setSelectedSizes((prev) => prev.filter((v) => v !== size)),
      })
    }
    for (const color of selectedColors) {
      chips.push({
        key: `color-${color}`,
        label: color,
        onRemove: () => setSelectedColors((prev) => prev.filter((v) => v !== color)),
      })
    }
    if (sortOrder !== 'default') {
      const sortLabel = SORT_OPTIONS.find((o) => o.value === sortOrder)?.label ?? ''
      chips.push({ key: 'sort', label: sortLabel, onRemove: () => setSortOrder('default') })
    }
    if (isPriceFilterActive) {
      const [priceMin, priceMax] = effectiveSelectedPriceRange
      chips.push({
        key: 'price',
        label: `${priceMin} € - ${priceMax} €`,
        onRemove: () => setSelectedPriceRange([sidebarPriceBounds.min, sidebarPriceBounds.max]),
      })
    }

    return chips
  }, [
    search,
    selectedBrands,
    selectedGenders,
    selectedCategories,
    selectedSizes,
    selectedColors,
    sortOrder,
    isPriceFilterActive,
    effectiveSelectedPriceRange,
    sidebarPriceBounds,
  ])

  const hasActiveFilters = activeChips.length > 0
  // Enquanto o resto do catálogo chega, com filtros/pesquisa ativos não se
  // mostram resultados incompletos: aparece "A carregar..." (dura segundos).
  const showLoadingPlaceholder = loadingFull && hasActiveFilters
  // Nº de ténis mostrado: o total do catálogo enquanto o resto chega (sem
  // filtros); null = ainda não se sabe (filtros ativos a carregar).
  const shownCount: number | null = loadingFull
    ? hasActiveFilters
      ? null
      : (totalCount ?? filteredProducts.length)
    : filteredProducts.length
  // O número em "Filtros (N)" só conta filtros a sério - a pesquisa tem a sua
  // própria etiqueta e o seu título.
  const filterCount = activeChips.filter((chip) => chip.key !== 'search').length

  function clearFilters() {
    clearSearch()
    setSelectedBrands([])
    setSelectedGenders([])
    setSelectedCategories([])
    setSelectedSizes([])
    setSelectedColors([])
    setSortOrder('default')
    setSelectedPriceRange(null)
  }

  // Tira a pesquisa: limpa o texto e também o ?q= do endereço, para que
  // recarregar a página não a traga de volta.
  function clearSearch() {
    setSearch('')
    // Lê o endereço no momento do clique (e não o que havia quando a
    // etiqueta foi criada), para nunca desfazer outras mudanças.
    const params = new URLSearchParams(window.location.search)
    if (params.has('q')) {
      params.delete('q')
      const rest = params.toString()
      // replaceState muda o endereço de imediato (o Next acompanha-o), sem ir
      // buscar de novo a página inteira do catálogo ao servidor.
      window.history.replaceState(null, '', rest ? `${window.location.pathname}?${rest}` : window.location.pathname)
    }
  }

  function openDrawer() {
    setDraftBrands(selectedBrands)
    setDraftGenders(selectedGenders)
    setDraftCategories(selectedCategories)
    setDraftSizes(selectedSizes)
    setDraftColors(selectedColors)
    setDraftSortOrder(sortOrder)
    setDraftPriceRange(selectedPriceRange)
    setDrawerOpen(true)
  }

  function applyDraftFilters() {
    setSelectedBrands(draftBrands)
    setSelectedGenders(draftGenders)
    setSelectedCategories(draftCategories)
    setSelectedSizes(draftSizes)
    setSelectedColors(draftColors)
    setSortOrder(draftSortOrder)
    setSelectedPriceRange(draftPriceRange)
    setDrawerOpen(false)
  }

  function clearDraftFilters() {
    setDraftBrands([])
    setDraftGenders([])
    setDraftCategories([])
    setDraftSizes([])
    setDraftColors([])
    setDraftSortOrder('default')
    setDraftPriceRange(null)
  }

  // Todos os grupos são recolhíveis (Marca abre aberto no painel). O modo
  // "drawer" opera sobre o estado rascunho (só aplica ao clicar em "Ver N produtos").
  function renderFilterGroups(mode: 'sidebar' | 'drawer') {
    const isSidebar = mode === 'sidebar'
    const brands = isSidebar ? selectedBrands : draftBrands
    const setBrands = isSidebar ? setSelectedBrands : setDraftBrands
    const genders = isSidebar ? selectedGenders : draftGenders
    const setGenders = isSidebar ? setSelectedGenders : setDraftGenders
    const categories = isSidebar ? selectedCategories : draftCategories
    const setCategories = isSidebar ? setSelectedCategories : setDraftCategories
    const sizes = isSidebar ? selectedSizes : draftSizes
    const setSizes = isSidebar ? setSelectedSizes : setDraftSizes
    const colors = isSidebar ? selectedColors : draftColors
    const setColors = isSidebar ? setSelectedColors : setDraftColors
    const priceRange = isSidebar ? effectiveSelectedPriceRange : effectiveDraftPriceRange
    const setPriceRange = isSidebar ? setSelectedPriceRange : setDraftPriceRange
    const priceBounds = isSidebar ? sidebarPriceBounds : drawerPriceBounds

    return (
      <>
        {/* "Ordenar por" só aparece aqui dentro da gaveta e só no mobile
            (sm:hidden) - pedido do Jorge: deixa de ser um separador próprio
            na barra e passa a viver dentro do painel de Filtros. No
            desktop mantém-se só no SortDropdown da barra, sem duplicar. */}
        {mode === 'drawer' && (
          <div className={`${DRAWER_GROUP} sm:hidden`}>
            <p className={`${FILTER_LABEL} mb-3`}>Ordenar por</p>
            <div className="-mx-3 flex flex-col gap-0.5">
              {SORT_OPTIONS.map((option) => {
                const active = draftSortOrder === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setDraftSortOrder(option.value)}
                    className={sidebarItemClass(active)}
                  >
                    <RadioDot active={active} />
                    <span>{option.label}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {!hideBrandFilter && (
          <SidebarFilterGroup
            label="Marca"
            options={drawerFacets.brandOptions}
            selected={brands}
            onToggle={(v) => setBrands((prev) => toggleValue(prev, v))}
            collapsible
            defaultOpen={!isSidebar}
            initialVisible={6}
          />
        )}
        <SidebarFilterGroup
          label="Género"
          options={genderOptions}
          selected={genders}
          onToggle={(v) => setGenders((prev) => toggleValue(prev, v))}
          collapsible
        />
        <SidebarFilterGroup
          label="Categoria"
          options={categoryOptions}
          selected={categories}
          onToggle={(v) => setCategories((prev) => toggleValue(prev, v))}
          collapsible
        />
        <SidebarFilterGroup
          label="Tamanho"
          options={sizeOptions}
          selected={sizes}
          onToggle={(v) => setSizes((prev) => toggleValue(prev, v))}
          collapsible
          variant="sizes"
        />
        <SidebarFilterGroup
          label="Cor"
          options={drawerFacets.colorOptions}
          selected={colors}
          onToggle={(v) => setColors((prev) => toggleValue(prev, v))}
          collapsible
          variant="colors"
        />
        <PriceFilterGroup
          label="Preço"
          min={priceBounds.min}
          max={priceBounds.max}
          value={priceRange}
          onChange={setPriceRange}
          collapsible
          idPrefix={mode}
        />
      </>
    )
  }

  function renderActiveChips() {
    return activeChips.map((chip) => (
      <button
        key={chip.key}
        type="button"
        onClick={chip.onRemove}
        aria-label={chip.outlined ? `Tirar a pesquisa ${chip.label}` : `Remover filtro ${chip.label}`}
        className={
          chip.outlined
            ? 'inline-flex max-w-full items-center gap-1.5 border border-[#17232B] bg-white text-[#17232B] text-sm font-medium pl-3 pr-2.5 py-1.5 rounded-none transition-colors hover:bg-[#F9FBFC]'
            : 'inline-flex items-center gap-1.5 bg-[#17232B] hover:bg-[#17232B]/85 text-white text-sm font-medium pl-3 pr-2.5 py-1.5 rounded-none transition-colors'
        }
      >
        <span className="truncate">{chip.label}</span>
        <span aria-hidden="true" className={chip.outlined ? 'text-[#5C6770]' : 'text-gray-300'}>×</span>
      </button>
    ))
  }

  return (
    <div>
      {/* A pesquisa por texto e por foto passaram para o modal unificado
          aberto pela lupa do cabeçalho (ver components/SearchModal.tsx) -
          já não há um atalho de pesquisa por foto aqui no meio da página. */}
      {/* Título da página: "Catálogo" normalmente; com uma pesquisa feita,
          passa a "Resultados para “...”" com o número de ténis encontrados
          (como na JD). É um h1 só - o mesmo markup do título de espera em
          app/catalogo/page.tsx, para a página não "saltar". */}
      {heading ? (
        heading
      ) : (
      <div className="px-6">
        {search.trim() !== '' ? (
          <>
            <p className={FILTER_LABEL}>Pesquisa</p>
            <h1 className="mt-2 break-words font-display text-[28px] font-bold leading-[1.1] tracking-[-0.02em] text-[#17232B] md:text-[44px]">
              Resultados para <span className="text-[#123F3A]">“{search.trim()}”</span>
            </h1>
            <p className="mb-8 mt-3 text-sm text-[#5C6770]">
              {shownCount === null
                ? 'A pesquisar...'
                : shownCount === 0
                  ? 'Nenhum ténis encontrado'
                  : `${shownCount} ténis encontrado${shownCount !== 1 ? 's' : ''}`}
            </p>
          </>
        ) : (
          <h1 className="mt-2 mb-8 font-display text-[32px] font-bold leading-[1.05] tracking-[-0.02em] text-[#17232B] md:text-[44px]">Catálogo</h1>
        )}
      </div>
      )}

      {belowSearch}

      {/* Barra de filtros única, para todos os tamanhos de ecrã - estilo
          Lacoste: nada de filtros abertos por defeito (a barra lateral
          antiga foi removida), só um botão "Filtros" que abre o painel
          (FilterDrawer), os chips do que já está ativo, e "Limpar tudo".
          Sticky para nunca desaparecer ao fazer scroll da grelha - fica
          logo abaixo do cabeçalho fixo do site. top-20 (80px) e não
          top-16 (64px): o cabeçalho (Header.tsx, também sticky) tem quase
          80px de altura real, não 64px - com top-16 esta barra ficava
          tapada por baixo do cabeçalho ao fazer scroll. */}
      <div className="sticky top-20 z-30 relative flex flex-wrap items-center gap-2 bg-white/95 backdrop-blur-sm py-3 px-6 border-b border-[#17232B]/10">
        <button
          type="button"
          onClick={openDrawer}
          className="inline-flex min-h-[44px] items-center gap-2 bg-[#17232B] text-white rounded-none px-4 text-sm font-medium hover:bg-[#17232B]/85 transition-colors shrink-0"
        >
          <FilterIcon className="h-4 w-4" />
          Filtros{filterCount > 0 ? ` (${filterCount})` : ''}
        </button>

        {/* Etiquetas dos filtros ativos + "Limpar tudo". No telemóvel/tablet
            (display: contents) ficam na mesma linha que o botão Filtros, como
            sempre. No desktop (xl) passam para uma segunda linha por baixo
            da barra: o seletor de colunas está centrado (position absolute)
            e, com muitos filtros (ex: menu Desporto, 7 etiquetas), as
            etiquetas chegavam ao meio e ficavam tapadas por ele. */}
        <div className="contents empty:hidden xl:flex xl:basis-full xl:flex-wrap xl:items-center xl:gap-2 xl:order-last">
          {renderActiveChips()}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-sm font-medium text-[#5C6770] hover:text-[#17232B] underline decoration-[#5C6770]/40 underline-offset-4 transition-colors shrink-0"
            >
              Limpar tudo
            </button>
          )}
        </div>

        {/* Seletor de vista de grelha (3/4/5 colunas) centrado ao meio da barra - pedido do Jorge. Usa position absolute (em vez de flex-1) para ficar sempre no centro exato da barra, independente da largura dos filtros ativos a esquerda ou do texto/dropdown a direita. */}
        <div className="hidden xl:block absolute left-1/2 top-[15px] -translate-x-1/2">
          <DesktopGridViewToggle value={desktopCols} onChange={setDesktopCols} />
        </div>

        <div className="ml-auto hidden sm:flex items-center gap-3 shrink-0">
          <p className="text-sm text-[#5C6770] hidden sm:block">
            {shownCount ?? '...'} produto{shownCount !== 1 ? 's' : ''}
          </p>
          <SortDropdown
            options={SORT_OPTIONS}
            selected={sortOrder}
            onSelect={(value) => setSortOrder(value as SortOrder)}
          />
        </div>
      </div>

      {/* H2 visualmente oculto (sr-only) - corrige a hierarquia de titulos
          desta pagina, que saltava de H1 "Catalogo" direto para H3 (nomes
          dos produtos) sem nenhum H2 a meio. So para leitores de ecra, sem
          alterar nada visualmente. */}
      <h2 className="sr-only">Produtos</h2>

      {showLoadingPlaceholder ? (
        <p className="py-16 text-center text-[#5C6770]" aria-busy="true">
          A carregar produtos...
        </p>
      ) : filteredProducts.length === 0 ? (
        <p className="py-16 text-center text-[#5C6770]">Nenhum produto encontrado.</p>
      ) : (
        // Linhas finas a separar os cards (em vez do espaço/gap anterior):
        // o próprio grid fica com um fundo cinzento-claro e gap de 1px
        // (gap-px) - como cada ProductCard já tem bg-white, esse 1px do
        // fundo do grid aparece como uma linha fina entre todos os cards,
        // tal como no site de referência do Jorge. xl:grid-cols-N muda
        // consoante o seletor de vista (DesktopGridViewToggle, só desktop);
        // no mobile/tablet mantém-se sempre 2/3 colunas.
        <div
          className={`grid grid-cols-2 border-l border-t border-[#17232B]/10 sm:grid-cols-3 ${
            desktopCols === 3 ? 'xl:grid-cols-3' : desktopCols === 5 ? 'xl:grid-cols-5' : 'xl:grid-cols-4'
          }`}
        >
          {visibleProducts.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              isSelected={compareSlugs.includes(product.slug)}
              onToggleCompare={toggleCompare}
              inGrid
            />
          ))}
        </div>
      )}

      {hasMore && !showLoadingPlaceholder && <div ref={loadMoreRef} aria-hidden="true" className="h-px w-full" />}

      {compareLimitWarning && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 bg-red-50 text-red-700 text-sm font-medium px-4 py-2 rounded-none border border-red-200">
          Só podes comparar até 3 produtos de cada vez.
        </div>
      )}

      {compareSlugs.length > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 bg-gray-900 text-white px-5 py-3 rounded-none">
          <span className="text-sm font-medium">
            {compareSlugs.length} produto{compareSlugs.length > 1 ? 's' : ''} selecionado{compareSlugs.length > 1 ? 's' : ''}
          </span>
          <Link
            href={`/comparar?produtos=${compareSlugs.join(',')}`}
            className="inline-flex min-h-[36px] items-center rounded-none bg-white px-4 text-sm font-semibold text-[#17232B] transition-colors hover:bg-[#E8F2EF]"
          >
            Comparar
          </Link>
          <button
            type="button"
            onClick={() => {
              clearCompare()
              setCompareLimitWarning(false)
            }}
            aria-label="Limpar seleção"
            className="text-gray-400 hover:text-white transition-colors text-lg leading-none"
          >
            ×
          </button>
        </div>
      )}

      <FilterDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        footer={
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={clearDraftFilters}
              className="flex-1 min-h-[44px] text-sm font-medium text-[#5C6770] underline decoration-[#5C6770]/40 underline-offset-4 hover:text-[#17232B] transition-colors"
            >
              Limpar filtros
            </button>
            <button
              type="button"
              onClick={applyDraftFilters}
              disabled={draftResultCount === 0}
              className="flex-1 min-h-[44px] bg-[#123F3A] hover:bg-[#0d2f2b] text-white text-sm font-semibold rounded-none transition-colors disabled:cursor-not-allowed disabled:bg-[#17232B]/20 disabled:text-[#17232B]/60"
            >
              {draftResultCount === 0
                ? 'Sem resultados'
                : `Ver ${draftResultCount} produto${draftResultCount !== 1 ? 's' : ''}`}
            </button>
          </div>
        }
      >
        {/* A ordenação já está sempre disponível no SortDropdown da barra de
            filtros (fora do drawer, em qualquer tamanho de ecrã agora), por
            isso deixou de estar duplicada aqui dentro. */}
        {renderFilterGroups('drawer')}
      </FilterDrawer>
    </div>
  )
}
