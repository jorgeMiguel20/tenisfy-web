// components/Header.tsx
'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import CompareNavLink from './CompareNavLink'
import FavoritesNavLink from './FavoritesNavLink'
import AccountNavLink, { MobileAccountLink } from './AccountNavLink'
import HeaderSearchButton from './HeaderSearchButton'
import HeaderSearchBar from './HeaderSearchBar'
import { useSearchModalOpen } from '@/lib/searchModal'
import type { GenderGroupValue } from '@/lib/genderGroups'

const NAV_LINKS: { label: string; value: GenderGroupValue }[] = [
  { label: 'Homem', value: 'homem' },
  { label: 'Mulher', value: 'mulher' },
  { label: 'Crianças', value: 'crianca' },
]

// Menu "Desporto": cada linha abre o catálogo já filtrado por uma categoria
// (?categoria=..., lido pelo ProductGrid). "Todos os desportos"
// junta todas as categorias de desporto numa só lista.
// (Lista de 10 desportos pedida pelo Jorge em 2026-12-19: só nomes de desportos,
// como nos menus da Nike, adidas e Zalando - sem a palavra "sapatilhas".)
const SPORT_LINKS: { label: string; categoria: string }[] = [
  { label: 'Futebol', categoria: 'futebol' },
  { label: 'Corrida de estrada', categoria: 'running' },
  { label: 'Treino e ginásio', categoria: 'treino' },
  { label: 'Padel', categoria: 'padel' },
  { label: 'Voleibol', categoria: 'voleibol' },
  { label: 'Andebol', categoria: 'andebol' },
  { label: 'Basquetebol', categoria: 'basquetebol' },
  { label: 'Ténis', categoria: 'tenis' },
  { label: 'Caminhada e trail', categoria: 'caminhada,trail' },
  { label: 'Futsal e indoor', categoria: 'indoor' },
]
const SPORT_ALL_HREF =
  '/catalogo?categoria=running,trail,treino,futebol,caminhada,indoor,desporto,padel,tenis,voleibol,andebol,basquetebol'
const sportHref = (categoria: string) => `/catalogo?categoria=${categoria}`

// Links do menu no desktop (Marcas, Homem, Mulher, Crianças, Promoções).
// Ao passar o rato, o texto passa de cinzento a #17232B e aparece por baixo
// uma linha de 2px que "cresce" da esquerda para a direita (pedido do
// Jorge, com imagem de referência). Também aparece com o teclado (Tab),
// para quem navega sem rato.
const NAV_LINK_CLASS =
  'group relative inline-flex min-h-[44px] items-center whitespace-nowrap text-sm font-medium text-[#5C6770] transition-colors duration-200 hover:text-[#17232B] focus-visible:text-[#17232B]'

function NavUnderline({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-0 bottom-2 h-[2px] origin-left bg-[#17232B] transition-transform duration-200 ease-out group-hover:scale-x-100 group-focus-visible:scale-x-100 ${
        active ? 'scale-x-100' : 'scale-x-0'
      }`}
    />
  )
}

// Secção onde a pessoa está, para o menu a marcar (pedido do Jorge, como
// na Nike): a linha por baixo fica sempre visível no link dessa secção,
// e não só ao passar o rato.
// - "/catalogo?genero=homem" (e mulher/crianca) -> esse género;
// - "/marcas" e "/marcas/<marca>" -> "marcas" (é para aí que "Marcas" leva);
// - "/catalogo" sem género -> "catalogo" ("Ver catálogo" no telemóvel);
// - "/promocoes" -> "promocoes";
// - qualquer outra página -> nenhuma secção marcada.
type ActiveSection = GenderGroupValue | 'marcas' | 'catalogo' | 'promocoes' | 'desporto' | null

function useActiveSection(): ActiveSection {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  if (pathname === '/promocoes') return 'promocoes'
  if (pathname === '/marcas' || pathname.startsWith('/marcas/')) return 'marcas'
  if (pathname !== '/catalogo') return null
  const genero = searchParams.get('genero')
  // "/catalogo?categoria=..." (menu Desporto) -> "desporto".
  if (!genero && searchParams.get('categoria')) return 'desporto'
  const match = NAV_LINKS.find((link) => link.value === genero)
  if (match) return match.value
  return genero ? null : 'catalogo'
}

function DesktopNav({ active }: { active: ActiveSection }) {
  const linkClass = (isActive: boolean) =>
    `${NAV_LINK_CLASS} ${isActive ? 'text-[#17232B]' : ''}`
  return (
    // No mobile, Homem/Mulher/Crianças/Marcas/Promoções vivem só dentro do
    // menu hamburger - aqui o nav fica escondido e só aparece no desktop.
    // prefetch=false nestes links: /catalogo é uma Server Component que não
    // lê ?genero=/?q= no próprio servidor (quem lê é o ProductGrid, no
    // cliente) - o Next.js estava a pré-carregar o mesmo payload várias
    // vezes, gastando dados à toa sem ganho real de velocidade.
    <nav className="hidden sm:flex items-center gap-6">
      <Link
        href="/marcas"
        aria-current={active === 'marcas' ? 'page' : undefined}
        className={linkClass(active === 'marcas')}
      >
        Marcas
        <NavUnderline active={active === 'marcas'} />
      </Link>
      {NAV_LINKS.map((link) => (
        <Link
          key={link.label}
          href={`/catalogo?genero=${link.value}`}
          prefetch={false}
          aria-current={active === link.value ? 'page' : undefined}
          className={linkClass(active === link.value)}
        >
          {link.label}
          <NavUnderline active={active === link.value} />
        </Link>
      ))}
      {/* Menu Desporto: abre ao passar o rato ou com o teclado (Tab). A
          caixa começa logo a seguir ao link (pt-6 em vez de margem) para
          o menu não fechar quando o rato desce até ela. */}
      <div className="group/desporto relative">
        <Link
          href={SPORT_ALL_HREF}
          prefetch={false}
          aria-haspopup="true"
          aria-current={active === 'desporto' ? 'page' : undefined}
          className={linkClass(active === 'desporto')}
        >
          Desporto
          <svg
            aria-hidden="true"
            width="10"
            height="10"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="ml-1 transition-transform duration-200 group-hover/desporto:rotate-180 group-focus-within/desporto:rotate-180"
          >
            <path d="M2 4.5l4 4 4-4" />
          </svg>
          <NavUnderline active={active === 'desporto'} />
        </Link>
        <div className="invisible absolute left-[-16px] top-full z-50 pt-6 opacity-0 transition-[opacity,visibility] duration-150 group-hover/desporto:visible group-hover/desporto:opacity-100 group-focus-within/desporto:visible group-focus-within/desporto:opacity-100">
          <div className="min-w-[270px] border border-[#17232B]/10 bg-white px-[22px] pb-4 pt-[18px] shadow-[0_14px_34px_rgba(23,35,43,0.14)]">
            <p className="mb-2.5 text-[15px] font-bold text-[#17232B]">Calçado desportivo</p>
            {SPORT_LINKS.map((link) => (
              <Link
                key={link.categoria}
                href={sportHref(link.categoria)}
                prefetch={false}
                className="block py-[7px] text-sm text-[#17232B] hover:text-[#123F3A] hover:underline"
              >
                {link.label}
              </Link>
            ))}
            <Link
              href={SPORT_ALL_HREF}
              prefetch={false}
              className="mt-2.5 block border-t border-[#17232B]/10 pt-3 text-sm font-medium text-[#17232B] underline hover:text-[#123F3A]"
            >
              Todos os desportos
            </Link>
          </div>
        </div>
      </div>
      {/* Página própria (antes era um salto para a secção "Maior poupança
          agora" da homepage - quando essa secção estava vazia, o link
          levava só ao topo da homepage e parecia não fazer nada). */}
      <Link
        href="/promocoes"
        aria-current={active === 'promocoes' ? 'page' : undefined}
        className={linkClass(active === 'promocoes')}
      >
        Promoções
        <NavUnderline active={active === 'promocoes'} />
      </Link>
    </nav>
  )
}

function DesktopNavWithActive() {
  return <DesktopNav active={useActiveSection()} />
}

// Menu do telemóvel (dentro do hamburger): a secção atual fica a verde e
// a meio-negrito.
function MobileNav({ active, onNavigate }: { active: ActiveSection; onNavigate: () => void }) {
  // "Desporto" abre uma lista por baixo (como no menu de referência); já
  // vem aberta quando a pessoa está numa categoria de desporto.
  const [sportOpen, setSportOpen] = useState(active === 'desporto')
  const linkClass = (isActive: boolean) =>
    `py-2.5 text-sm transition-colors hover:text-[#123F3A] ${
      isActive ? 'font-semibold text-[#123F3A]' : 'font-medium text-[#17232B]'
    }`
  return (
    <nav className="flex flex-col">
      {/* "Ver catálogo" - antes era um botão flutuante sobre a página
          (tapava conteúdo); o Jorge pediu para o mover para aqui, com o
          mesmo estilo simples dos restantes links. */}
      <Link
        href="/catalogo"
        prefetch={false}
        onClick={onNavigate}
        aria-current={active === 'catalogo' ? 'page' : undefined}
        className={linkClass(active === 'catalogo')}
      >
        Ver catálogo
      </Link>
      {NAV_LINKS.map((link) => (
        <Link
          key={link.label}
          href={`/catalogo?genero=${link.value}`}
          prefetch={false}
          onClick={onNavigate}
          aria-current={active === link.value ? 'page' : undefined}
          className={linkClass(active === link.value)}
        >
          {link.label}
        </Link>
      ))}
      <Link
        href="/marcas"
        onClick={onNavigate}
        aria-current={active === 'marcas' ? 'page' : undefined}
        className={linkClass(active === 'marcas')}
      >
        Marcas
      </Link>
      <button
        type="button"
        onClick={() => setSportOpen((v) => !v)}
        aria-expanded={sportOpen}
        className={`flex items-center justify-between text-left ${linkClass(active === 'desporto')}`}
      >
        Desporto
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`transition-transform duration-200 ${sportOpen ? 'rotate-180' : ''}`}
        >
          <path d="M2 4.5l4 4 4-4" />
        </svg>
      </button>
      {sportOpen && (
        <div className="mb-1 ml-0.5 flex flex-col border-l-2 border-[#17232B]/10 pl-3.5">
          <p className="mb-1 mt-1.5 text-[13px] font-bold text-[#17232B]">Calçado desportivo</p>
          {SPORT_LINKS.map((link) => (
            <Link
              key={link.categoria}
              href={sportHref(link.categoria)}
              prefetch={false}
              onClick={onNavigate}
              className="py-2.5 text-sm text-[#17232B] transition-colors hover:text-[#123F3A]"
            >
              {link.label}
            </Link>
          ))}
          <Link
            href={SPORT_ALL_HREF}
            prefetch={false}
            onClick={onNavigate}
            className="py-2.5 text-sm font-medium text-[#17232B] underline transition-colors hover:text-[#123F3A]"
          >
            Todos os desportos
          </Link>
        </div>
      )}
      <Link
        href="/promocoes"
        onClick={onNavigate}
        aria-current={active === 'promocoes' ? 'page' : undefined}
        className={linkClass(active === 'promocoes')}
      >
        Promoções
      </Link>
      {/* Conta (opcional, só para sincronizar favoritos e alertas entre
          dispositivos) - no telemóvel vive aqui em vez de ser mais um ícone
          na barra de cima, que já tem lupa, comparar e favoritos. */}
      <MobileAccountLink
        onNavigate={onNavigate}
        className={`mt-1 border-t border-[#17232B]/10 pt-3.5 ${linkClass(false)}`}
      />
    </nav>
  )
}

function MobileNavWithActive({ onNavigate }: { onNavigate: () => void }) {
  return <MobileNav active={useActiveSection()} onNavigate={onNavigate} />
}

export default function Header() {
  // Ao clicar na lupa (ou no ícone de câmara do Hero / botão "Experimenta a
  // Pesquisa por Foto"), o menu dá lugar a uma barra de pesquisa encaixada
  // no próprio cabeçalho - ver components/HeaderSearchBar.tsx - em vez de
  // abrir um modal ou painel flutuante por cima da página.
  const searchOpen = useSearchModalOpen()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  return (
    <header className="sticky top-0 z-50 border-b border-[#17232B]/10 bg-white">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 py-4 flex items-center gap-1.5 sm:gap-8">
        {/* No mobile o hamburger fica à esquerda e o "Parjusto" centrado -
            esta zona (flex-1) equilibra o espaço com a zona espelho da
            lupa/comparar/favorito à direita. No desktop desaparece
            (sm:hidden) e o layout volta ao normal em linha. */}
        <div className={`sm:hidden ${searchOpen ? '' : 'flex-1'}`}>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Abrir menu"
            aria-expanded={mobileMenuOpen}
            className="inline-flex items-center justify-center w-8 h-8 shrink-0 text-gray-700 hover:text-[#123F3A] transition-colors"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
        </div>
        {/* Link nativo (não o <Link> do Next.js) para garantir sempre
            uma recarga completa - reset total da pesquisa, filtros e
            género selecionado, mesmo se já estivermos na homepage. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="font-display text-xl sm:text-2xl font-bold tracking-tight text-gray-900 shrink-0">
          Parjusto
        </a>

        {searchOpen ? (
          <>
            <HeaderSearchBar />
            {/* Em ecrãs pequenos ficam escondidos para dar espaço à barra
                (mesmo padrão do "Marcas"/"Promoções" acima); em tablet/
                desktop sobra espaço de sobra e mantê-los visíveis evita o
                vazio à direita da barra. */}
            <div className="hidden sm:flex items-center gap-2 sm:gap-6 shrink-0">
              <CompareNavLink />
              <FavoritesNavLink />
              <AccountNavLink />
            </div>
          </>
        ) : (
          <>
            {/* Links do desktop com a secção atual marcada (ver DesktopNav
                mais acima). O Suspense é obrigatório no Next.js para ler
                o ?genero= do URL no cliente; enquanto isso não acontece,
                mostra o mesmo menu sem nenhuma secção marcada. */}
            <Suspense fallback={<DesktopNav active={null} />}>
              <DesktopNavWithActive />
            </Suspense>

            {/* Lupa + comparar + favorito: sempre visíveis (mobile e
                desktop). No mobile ganham flex-1 para equilibrar o espaço
                com a zona do hamburger à esquerda e assim centrar o
                "Parjusto"; no desktop voltam ao comportamento normal
                (empurrados para a direita com ml-auto). */}
            <div className="flex-1 flex items-center justify-end gap-2 sm:flex-none sm:ml-auto sm:gap-6">
              <HeaderSearchButton />
              <CompareNavLink />
              <FavoritesNavLink />
              <AccountNavLink />
            </div>
          </>
        )}
      </div>

      {mobileMenuOpen && (
        <div className="sm:hidden border-t border-gray-100 bg-white px-4 py-2">
          <Suspense fallback={<MobileNav active={null} onNavigate={() => setMobileMenuOpen(false)} />}>
            <MobileNavWithActive onNavigate={() => setMobileMenuOpen(false)} />
          </Suspense>
        </div>
      )}
    </header>
  )
}
