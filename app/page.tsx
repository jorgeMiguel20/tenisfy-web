// app/page.tsx
import HomeHero from '@/components/HomeHero'
import HomeMarquee from '@/components/HomeMarquee'
import DiferencaPrecos from '@/components/DiferencaPrecos'
import CompararPreview from '@/components/CompararPreview'
import PesquisaPorFoto from '@/components/PesquisaPorFoto'
import ComoFunciona from '@/components/ComoFunciona'
import MaiorPoupancaAgora from '@/components/MaiorPoupancaAgora'
import PriceAlertBanner from '@/components/PriceAlertBanner'
import { getProductsWithPrice } from '@/lib/getProductsWithPrice'
import { SITE_URL } from '@/lib/siteUrl'
import type { Metadata } from 'next'

// Título e descrição vêm do layout; aqui só o endereço oficial.
export const metadata: Metadata = {
  alternates: { canonical: '/' },
}

// Dados estruturados da homepage para o Google: quem é o site
// (Organization) e a pesquisa interna (WebSite + SearchAction - permite ao
// Google mostrar uma caixa de pesquisa do Parjusto nos resultados). A
// pesquisa usa /catalogo?q=, que o catálogo já lê.
const HOME_JSON_LD = [
  {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'Parjusto',
    url: SITE_URL,
    logo: `${SITE_URL}/icon`,
    // Perfis oficiais do Parjusto nas redes sociais - ajudam o Google a
    // perceber que "Parjusto" é uma marca (e que estes perfis são dela).
    sameAs: ['https://www.instagram.com/parjusto.oficial/', 'https://www.tiktok.com/@parjusto.oficial'],
  },
  {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Parjusto',
    url: SITE_URL,
    inLanguage: 'pt-PT',
    potentialAction: {
      '@type': 'SearchAction',
      target: `${SITE_URL}/catalogo?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  },
]

function pickRandom<T>(items: T[], count: number): T[] {
  const shuffled = [...items].sort(() => Math.random() - 0.5)
  return shuffled.slice(0, count)
}

// Dentro de um grupo já filtrado por género, tenta escolher os 2 produtos da
// mesma categoria (ex.: dois de running, ou dois lifestyle) para a
// comparação ficar mais realista - sem isso, um ténis de running e um
// lifestyle acabam com quase todas as specs diferentes, o que tira sentido
// ao destaque das diferenças. Quando não há par na mesma categoria (dado em
// falta ou catálogo pequeno), mantém o comportamento anterior: par
// aleatório entre todos os produtos do grupo.
function pickComparePair<T extends { category: string | null }>(group: T[]): T[] {
  const byCategory: Record<string, T[]> = {}
  for (const product of group) {
    if (!product.category) continue
    ;(byCategory[product.category] ??= []).push(product)
  }
  const categoriesWithPair = Object.values(byCategory).filter((list) => list.length >= 2)
  if (categoriesWithPair.length > 0) {
    return pickRandom(categoriesWithPair[Math.floor(Math.random() * categoriesWithPair.length)], 2)
  }
  return pickRandom(group, 2)
}

// Homepage era totalmente estática (dados presos ao snapshot do build) - com
// revalidate a Next.js volta a ir buscar dados novos à Supabase de X em X
// tempo (ISR), sem precisar de um build novo sempre que os preços mudam.
export const revalidate = 3600

// A primeira leitura à base de dados depois de um tempo parada pode passar o
// limite de 3 segundos (ela "acorda" devagar). Por isso tenta-se até 3 vezes,
// com uma pausa curta entre tentativas - a segunda costuma já ser rápida.
async function loadHomeProducts() {
  let result = await getProductsWithPrice({ onlyCurated: true })
  for (let attempt = 1; attempt < 3 && result.error; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 2000 * attempt))
    result = await getProductsWithPrice({ onlyCurated: true })
  }
  return result
}

export default async function Home() {
  // onlyCurated: a homepage mostra só os ténis escolhidos à mão - os ténis
  // importados automaticamente das lojas afiliadas ficam no catálogo, para
  // a homepage ficar exatamente como estava (só muda com aprovação do Jorge).
  const { products: productsWithPrice, error } = await loadHomeProducts()

  // Se mesmo assim falhar, NÃO se mostra uma página de erro: lança-se o erro.
  // Assim a Next.js (ISR) mantém a última homepage boa e tenta outra vez no
  // próximo pedido, em vez de guardar a mensagem de erro durante 1 hora (foi
  // o que aconteceu a 24/12/2026). Num build novo, falhar o build também é
  // melhor do que publicar uma homepage com erro - o site anterior continua
  // no ar.
  if (error) {
    throw new Error(`Homepage: erro ao carregar produtos (${error})`)
  }

  // As 4 maiores descidas de preço reais (>=2 pontos de histórico e >=1€ de
  // diferença - ver lib/priceDrop.ts) viram o destaque "Maior poupança
  // agora". Nunca ténis de criança neste destaque - fica sempre reservado a
  // pares de adulto (pedido do Jorge). A grelha completa (com todas as
  // descidas, sem limite nem exclusão de género) vive em /catalogo.
  const topDeals = productsWithPrice
    .filter((p) => p.priceDrop && p.gender !== 'crianca')
    .sort((a, b) => b.priceDrop!.amount - a.priceDrop!.amount)
    .slice(0, 4)

  // 2 produtos reais para a prévia do "Comparar" (nunca dados de exemplo
  // inventados) - com foto e preço. Nunca compara calçado de criança com
  // adulto (pedido do Jorge): os 2 vêm sempre do mesmo grupo - mesma regra
  // já aplicada ao destaque "Maior poupança agora" acima. Dentro do grupo,
  // pickComparePair tenta um par da mesma categoria (ver função acima).
  const compareCandidates = productsWithPrice.filter((p) => p.image_url && p.lowest_price != null)
  const compareGroups = [
    compareCandidates.filter((p) => p.gender !== 'crianca'),
    compareCandidates.filter((p) => p.gender === 'crianca'),
  ].filter((group) => group.length >= 2)
  const compareProducts = compareGroups.length > 0
    ? pickComparePair(compareGroups[Math.floor(Math.random() * compareGroups.length)])
    : []

  // Secção "A diferença que ninguém te mostra" (DiferencaPrecos) - pedido do
  // Jorge (ronda mais recente): deixou de ser um produto escolhido
  // automaticamente (maior poupança do catálogo) e passou a ser SEMPRE o
  // Vans Old Skool - "os vans tem sempre disponível em várias lojas". Preço,
  // lojas e poupança continuam 100% reais e ao vivo (vêm da mesma
  // getProductsWithPrice() de sempre) - só o PRODUTO deixou de ser
  // dinâmico. Se este produto alguma vez ficar com menos de 2 lojas em
  // stock, o componente já sabe não mostrar nada (return null), nunca
  // inventa dados.
  const vansShowcaseProduct =
    productsWithPrice.find((p) => p.slug === 'vans-old-skool-unisex') ?? null

  // Quando não há descidas de preço nos últimos 14 dias, a secção de
  // poupança mostra os ténis mais baratos do que na loja oficial da marca
  // (há sempre alguns) - para a homepage ter sempre ténis com preço à vista.
  // Pares de adulto primeiro; o ténis da secção "A diferença que ninguém te
  // mostra" fica de fora para não aparecer duas vezes.
  const belowOfficialDeals =
    topDeals.length > 0
      ? []
      : productsWithPrice
          .filter((p) => p.savings && p.lowest_price != null && p.id !== vansShowcaseProduct?.id)
          .sort((a, b) => {
            const adultFirst = Number(b.gender !== 'crianca') - Number(a.gender !== 'crianca')
            if (adultFirst !== 0) return adultFirst
            return b.savings!.amount / b.savings!.officialPrice - a.savings!.amount / a.savings!.officialPrice
          })
          .slice(0, 4)

  // Produto para a seccao de alertas de preco: evita repetir o que ja
  // aparece no "Como funciona" ou no "Maior poupanca agora", para a
  // homepage nao mostrar sempre o mesmo tenis em varios sitios (reparado
  // pelo Jorge). So cai para topDeals[0]/vansShowcaseProduct se mesmo assim
  // nao sobrar nenhum candidato diferente.
  const usedProductIds = new Set(
    [vansShowcaseProduct?.id, ...topDeals.map((p) => p.id), ...belowOfficialDeals.map((p) => p.id)].filter(
      (id): id is string => Boolean(id)
    )
  )
  // Exemplo da secção de alertas de preço: fixo no Nike Air Force 1 '07
  // (pedido do Jorge), com a foto real desse modelo enviada por ele - para
  // não repetir o Vans Old Skool que já aparece na secção "A diferença que
  // ninguém te mostra". Preço sempre o real, da base de dados. Se esse
  // produto deixar de ter preço, volta à escolha automática de antes (e aí
  // usa a foto de catálogo do produto escolhido, nunca a foto do AF1).
  const ALERT_EXAMPLE_SLUG = 'nike-air-force-1'
  const alertExample =
    productsWithPrice.find((p) => p.slug === ALERT_EXAMPLE_SLUG && p.lowest_price != null) ?? null
  const alertProduct =
    alertExample ??
    productsWithPrice
      .filter((p) => p.priceDrop && p.gender !== 'crianca' && !usedProductIds.has(p.id))
      .sort((a, b) => b.priceDrop!.amount - a.priceDrop!.amount)[0] ??
    topDeals[0] ??
    vansShowcaseProduct ??
    null

  // Faixa de marcas reais para o HomeMarquee - so marcas que existem mesmo
  // no catalogo carregado agora (nunca uma lista generica inventada).
  const marqueeBrands = Array.from(
    new Map(
      productsWithPrice
        .filter((p) => p.brands?.name && p.brands?.slug)
        .map((p) => [p.brands.slug, { name: p.brands.name, slug: p.brands.slug }])
    ).values()
  ).sort((a, b) => a.name.localeCompare(b.name))

  return (
    <main className="max-w-7xl mx-auto px-6 pb-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(HOME_JSON_LD) }}
      />
      <HomeHero />

      {/* Foto lifestyle fixa (skate) escolhida pelo Claude a pedido do Jorge
          entre 5 fotos reais que ele enviou - nunca as fotos de catálogo do
          produto (pedido explícito do Jorge, "não quero que utilizes as
          fotos dos cards"), para elevar a qualidade visual da homepage. */}
      <DiferencaPrecos
        product={vansShowcaseProduct}
        heroImageSrc="/marketing/diferenca-precos-vans.jpg"
        heroImageSrcMobile="/marketing/diferenca-precos-vans-mobile.jpg"
      />

      <MaiorPoupancaAgora products={topDeals} belowOfficial={belowOfficialDeals} />

      <HomeMarquee brands={marqueeBrands} />


      <div className="pt-2">
        <CompararPreview products={compareProducts} />
        <PesquisaPorFoto />
        <ComoFunciona />
        {/* Produto real usado como exemplo na nova seccao de alertas de preco
            (pedido do Jorge, saiu do Hero) - a mesma prioridade do "Como
            funciona": preferir quem tem descida de preco recente, com o
            showcase do "Como funciona" como recurso se nao houver nenhum. */}
        <PriceAlertBanner
          product={alertProduct}
          lifestyleImage={
            alertExample
              ? {
                  src: '/marketing/alerta-af1-1600.jpg',
                  srcSet: '/marketing/alerta-af1-800.jpg 800w, /marketing/alerta-af1-1600.jpg 1600w',
                }
              : null
          }
        />
      </div>
    </main>
  )
}
