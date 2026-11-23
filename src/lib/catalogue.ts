// Typed loader for the generated price catalogue (scripts/build-catalogue.mjs).
// Server code must take prices ONLY from here, never from request input.
import catalogue from '../generated/catalogue.json';

export type ProductKind = 'package' | 'choreography' | 'licence' | 'perusal';

export interface CatalogueProduct {
  sku: string;
  name: string;
  kind: ProductKind;
  /** Integer cents. */
  unitAmount: number;
  musical: string | null;
  musicalTitle: string | null;
  available: boolean;
  files: string[];
}

export interface Catalogue {
  generatedAt: string;
  currency: 'aud';
  products: Record<string, CatalogueProduct>;
  licence: {
    performanceCount: boolean;
    maxPerformances: number;
    includedPerformances?: number;
    datesAndVenue: boolean;
    extraLicenceByNumber: boolean;
    perusalCredit: boolean;
    validityMonths: number;
  };
  business: { legalName: string; abn: string; gstRegistered: boolean };
}

const data = catalogue as unknown as Catalogue;

export function getCatalogue(): Catalogue {
  return data;
}

export function getProduct(sku: string): CatalogueProduct | undefined {
  return Object.hasOwn(data.products, sku) ? data.products[sku] : undefined;
}

export function listProducts(): CatalogueProduct[] {
  return Object.values(data.products);
}
