// Typed loader for the generated price catalogue (scripts/build-catalogue.mjs).
// Server code must take prices ONLY from here, never from request input.
import catalogue from '../generated/catalogue.json';

export type ProductKind = 'package' | 'choreography' | 'licence' | 'perusal';

export interface PerusalScript {
  musical: string;
  musicalTitle: string;
  /** File name under products/<sku>/ (validated with normaliseFileKey at build time). */
  file: string;
}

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
  /**
   * Perusal products only (C-14): which musicals can be bought and the file under
   * products/<sku>/ that is delivered for each. `musical` is the musical's content slug.
   */
  perusalScripts?: PerusalScript[];
  /** Performing Rights Licence conditions, verbatim from the product (empty when none). */
  conditions?: string[];
  /**
   * Choreography products only (C-19): the YouTube playlist the buyer is sent. PAID CONTENT: it goes in the buyer,
   * resend and owner emails and nowhere else (never a page; the catalogue is Worker-only). Validated at build time.
   */
  playlistUrl?: string;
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
    /** Optional: months a perusal credit code stays valid. Absent: no expiry. */
    perusalCreditMonths?: number;
    validityMonths: number;
    /** Image path (e.g. /uploads/signature.png); empty or absent: a signature line. */
    signature?: string;
    /** Obsolete since C-15 (the conditions now always carry the licence's own performance count); kept so old settings still load. Ignored. */
    fillInsertNumber?: boolean;
  };
  business: { legalName: string; abn: string; gstRegistered: boolean; /** Bank transfer details printed on invoice-request invoices (C-08). Empty: omitted. */ bankDetails?: string };
  /** settings.contact.email: reply-to and owner-notification fallback (C-06). */
  contactEmail?: string;
  /** settings.emails: optional editor overrides for the order-email wording (C-06). */
  emails?: Partial<Record<string, string | null>>;
  /** settings.contactEmail: optional `subject` template for the contact-form notification, with {subject} {name} {school} (C-09). */
  contactForm?: { subject?: string | null };
  /** settings.invoiceRequest: optional wording, `daysUntilDue` and `autoSend` for the invoice-request flow (C-08). */
  invoiceRequest?: Partial<Record<string, string | number | boolean | null>>;
  /** settings.checkoutForm: optional wording overrides for the buy page questions (C-17). Defaults: src/lib/checkout-form.ts. */
  checkoutForm?: Partial<Record<string, string | null>>;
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
