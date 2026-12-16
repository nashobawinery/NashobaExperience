/** Staff B2B and production work lives on the CellarTraks site. */
export const CELLARTRAKS_ORIGIN = "https://cellartraks.com";

export const CELLARTRAKS_LINKS = {
  home: `${CELLARTRAKS_ORIGIN}/dashboard`,
  b2b: `${CELLARTRAKS_ORIGIN}/sales/orders`,
  products: `${CELLARTRAKS_ORIGIN}/settings/products`,
  licenseTax: `${CELLARTRAKS_ORIGIN}/settings/license-tax`,
  integrations: `${CELLARTRAKS_ORIGIN}/settings/integrations`,
  beveragesSold: `${CELLARTRAKS_ORIGIN}/reports/beverages-sold`,
} as const;

export function cellartraksHrefForModule(moduleKey: string): string | null {
  if (moduleKey === "cellartraks") return CELLARTRAKS_LINKS.home;
  if (moduleKey === "b2b") return CELLARTRAKS_LINKS.b2b;
  return null;
}
