/**
 * Island registry for the on-demand /tina-island/<name> route: each loader (./loaders.ts) paired with the
 * component the page renders for it. Imported by the route only, never by a prerendered page (it pulls in every
 * region's CSS).
 */
import type { IslandRegistry } from '@tinacms/astro/experimental';
import { defs } from './loaders';
import SiteHeaderIsland from './SiteHeaderIsland.astro';
import SiteFooterIsland from './SiteFooterIsland.astro';
import TrustBarIsland from './TrustBarIsland.astro';
import HomeHero from './HomeHero.astro';
import HomeMusicals from './HomeMusicals.astro';
import HomeAbout from './HomeAbout.astro';
import HomeGallery from './HomeGallery.astro';
import HomeContact from './HomeContact.astro';
import ListingHead from './ListingHead.astro';
import ListingNote from './ListingNote.astro';
import MusicalCardIsland from './MusicalCardIsland.astro';
import ShopPage from './ShopPage.astro';
import ShowPage from './ShowPage.astro';
import ProductPage from './ProductPage.astro';
import PostPage from './PostPage.astro';
import BlogPage from './BlogPage.astro';
import ReviewsPage from './ReviewsPage.astro';
import TeamPage from './TeamPage.astro';
import ClientsPage from './ClientsPage.astro';
import WorkshopsPage from './WorkshopsPage.astro';
import VideosPage from './VideosPage.astro';
import ContactPage from './ContactPage.astro';
import SimplePage from './SimplePage.astro';
import LegalPage from './LegalPage.astro';
import ThankYouPage from './ThankYouPage.astro';
import NotFoundPage from './NotFoundPage.astro';
import InvoicePage from './InvoicePage.astro';
import CartPage from './CartPage.astro';
import CheckoutPage from './CheckoutPage.astro';
import ReportPage from './ReportPage.astro';
import ManagePage from './ManagePage.astro';

const components: Record<keyof typeof defs, any> = {
  'site-header': SiteHeaderIsland,
  'site-footer': SiteFooterIsland,
  'trust-bar': TrustBarIsland,
  'home-hero': HomeHero,
  'home-musicals': HomeMusicals,
  'home-about': HomeAbout,
  'home-gallery': HomeGallery,
  'home-contact': HomeContact,
  'listing-head': ListingHead,
  'musical-card': MusicalCardIsland,
  'listing-note': ListingNote,
  shop: ShopPage,
  product: ProductPage,
  show: ShowPage,
  reviews: ReviewsPage,
  team: TeamPage,
  clients: ClientsPage,
  workshops: WorkshopsPage,
  videos: VideosPage,
  contact: ContactPage,
  simple: SimplePage,
  legal: LegalPage,
  blog: BlogPage,
  post: PostPage,
  'thank-you': ThankYouPage,
  'not-found': NotFoundPage,
  'invoice-request': InvoicePage,
  cart: CartPage,
  checkout: CheckoutPage,
  report: ReportPage,
  manage: ManagePage,
};

export const registry: IslandRegistry = Object.fromEntries(
  Object.entries(defs).map(([name, def]) => [
    name,
    {
      fetch: (_request: Request, params: URLSearchParams) => def.load(Object.fromEntries(params)),
      component: components[name as keyof typeof defs],
      wrapper: def.wrapper,
      propsFromData: (data: unknown) => data as Record<string, unknown>,
    },
  ]),
);
