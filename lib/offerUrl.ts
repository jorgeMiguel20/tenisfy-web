// lib/offerUrl.ts
export type OfferWithAffiliateUrl = {
  affiliate_url: string
  affiliate_url_template: string | null
}

// Se a loja tiver um template de afiliado configurado (ver Divulgação de
// Afiliados), substitui {url} pelo link direto da oferta; caso contrário
// (hoje, para todas as lojas) usa o link direto tal como sempre foi.
// Algumas redes (ex.: Esdemarca) só aceitam o caminho do produto, sem o
// endereço do site: para essas o template usa {path} em vez de {url}.
export function buildOfferUrl(offer: OfferWithAffiliateUrl): string {
  if (!offer.affiliate_url_template) return offer.affiliate_url
  const path = offer.affiliate_url.replace(/^https?:\/\/[^/]+\//, '')
  return offer.affiliate_url_template
    .replace('{path}', encodeURIComponent(path))
    .replace('{url}', encodeURIComponent(offer.affiliate_url))
}
