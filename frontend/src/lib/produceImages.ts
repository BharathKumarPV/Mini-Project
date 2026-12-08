import type { Product } from '../types';

const COMMODITY_IMAGES: Record<string, string> = {
  onion: '/images/produce/onion.jpg',
  tomato: '/images/produce/tomato.jpg',
  potato: '/images/produce/potato.jpg',
  wheat: '/images/produce/wheat.jpg',
  rice: '/images/produce/rice.jpg',
  maize: '/images/produce/wheat.jpg',
  grapes: '/images/produce/grapes.jpg',
  banana: '/images/produce/banana.jpg',
  mango: '/images/produce/mango.jpg',
  turmeric: '/images/produce/turmeric.jpg',
  coriander: '/images/produce/cardamom.jpg',
  cumin: '/images/produce/mustard.jpg',
  chana: '/images/produce/chana.jpg',
  tur_dal: '/images/produce/chana.jpg',
  mustard: '/images/produce/mustard.jpg',
  groundnut: '/images/produce/chana.jpg',
  brinjal: '/images/produce/brinjal.jpg',
  garlic: '/images/produce/garlic.jpg',
  cardamom: '/images/produce/cardamom.jpg',
};

const CATEGORY_FALLBACKS: Record<string, string> = {
  VEGETABLE: '/images/produce/onion.jpg',
  FRUIT: '/images/produce/banana.jpg',
  GRAIN: '/images/produce/wheat.jpg',
  PULSE: '/images/produce/chana.jpg',
  SPICE: '/images/produce/turmeric.jpg',
  OILSEED: '/images/produce/mustard.jpg',
  OTHER: '/images/produce/onion.jpg',
};

/**
 * Resolves a safe local produce image path (from uploaded product images if safe,
 * otherwise matched by commodity name or category).
 */
export function getProduceImageUrl(product: Pick<Product, 'title' | 'images' | 'commodity'>): string {
  if (product.images) {
    try {
      const parsed = JSON.parse(product.images) as unknown;
      if (Array.isArray(parsed) && typeof parsed[0] === 'string' && /^(\/|https:\/\/)/.test(parsed[0])) {
        return parsed[0];
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  const comm = (product.commodity?.name ?? '').trim().toLowerCase().replace(/\s+/g, '_');
  if (comm && COMMODITY_IMAGES[comm]) return COMMODITY_IMAGES[comm];

  const titleLower = (product.title ?? '').toLowerCase();
  for (const [key, src] of Object.entries(COMMODITY_IMAGES)) {
    if (titleLower.includes(key.replace(/_/g, ' '))) return src;
  }

  const cat = (product.commodity?.category ?? 'OTHER').toUpperCase();
  return CATEGORY_FALLBACKS[cat] ?? '/images/produce/onion.jpg';
}
