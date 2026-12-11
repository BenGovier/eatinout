import type { ShowcaseBrand } from "@/components/homepage/logo-showcase"

/**
 * Preview-only showcase roster: the six live merchants plus the fifteen planned brands from the asset manifest.
 * Planned brands carry `comingSoon` so the UI labels them and never implies a live offer or partnership.
 * Ordered so alternate entries feed the two rows and each row mixes live and planned brands.
 */
export const PREVIEW_BRAND_ROSTER: ShowcaseBrand[] = [
  { id: "harvester", name: "Harvester", logoUrl: "/images/brands/harvester.webp" },
  { id: "mcdonalds", name: "McDonald's", logoUrl: "/images/brands/mcdonalds.svg", comingSoon: true },
  { id: "kfc", name: "KFC", logoUrl: "/images/brands/kfc.svg", comingSoon: true },
  { id: "hungry-horse", name: "Hungry Horse", logoUrl: "/images/brands/hungry-horse.webp", tileColor: "#a91b17" },
  { id: "nandos", name: "Nando's", logoUrl: "/images/brands/nandos.svg", comingSoon: true },
  { id: "burger-king", name: "Burger King", logoUrl: "/images/brands/burger-king.svg", comingSoon: true },
  { id: "pizzaexpress", name: "PizzaExpress", logoUrl: "/images/brands/pizzaexpress.webp" },
  { id: "greggs", name: "Greggs", logoUrl: "/images/brands/greggs.svg", comingSoon: true },
  { id: "subway", name: "Subway", logoUrl: "/images/brands/subway.png", comingSoon: true },
  { id: "prezzo", name: "Prezzo", logoUrl: "/images/brands/prezzo.webp" },
  { id: "wagamama", name: "Wagamama", logoUrl: "/images/brands/wagamama.svg", comingSoon: true },
  { id: "dominos", name: "Domino's", logoUrl: "/images/brands/dominos.svg", comingSoon: true },
  { id: "toby-carvery", name: "Toby Carvery", logoUrl: "/images/brands/toby-carvery.webp" },
  { id: "costa-coffee", name: "Costa Coffee", logoUrl: "/images/brands/costa-coffee.png", comingSoon: true },
  { id: "pizza-hut", name: "Pizza Hut", logoUrl: "/images/brands/pizza-hut.svg", comingSoon: true },
  { id: "zizzi", name: "Zizzi", logoUrl: "/images/brands/zizzi.webp" },
  { id: "starbucks", name: "Starbucks", logoUrl: "/images/brands/starbucks.png", comingSoon: true },
  { id: "bella-italia", name: "Bella Italia", logoUrl: "/images/brands/bella-italia.png", comingSoon: true },
  { id: "caffe-nero", name: "Caff\u00e8 Nero", logoUrl: "/images/brands/caffe-nero.svg", comingSoon: true },
  { id: "frankie-and-bennys", name: "Frankie & Benny's", logoUrl: "/images/brands/frankie-and-bennys.png", comingSoon: true },
  { id: "pret-a-manger", name: "Pret A Manger", logoUrl: "/images/brands/pret-a-manger.svg", comingSoon: true },
]

/** Planned brand artwork is not yet approved for release, so Production shows only live catalogue brands. */
export function showsPreviewRoster() {
  return process.env.VERCEL_ENV !== "production"
}
