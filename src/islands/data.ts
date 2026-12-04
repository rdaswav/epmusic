/**
 * Island loaders. Every document an island shows is read with its own single-document query
 * wrapped in `requestWithMetadata`, so the editor can overlay unsaved edits onto it (a document
 * reached only through another document's reference, or through a *Connection list, cannot be
 * overlaid). Calls here never pass `priority: 'primary'`: the page's primary island is marked on
 * `<TinaIsland primary>`, and its first loaded document is the form the editor opens.
 */
import { requestWithMetadata } from '../lib/tina-request';
import client from '../../tina/__generated__/client';

export { listMusicals, listProducts, listReviews, listTeam, listPosts } from '../lib/data';

export const settingsDoc = async () =>
  (await requestWithMetadata(client.queries.settings({ relativePath: 'settings.json' }))).data.settings;
export const pageDoc = async (name: string) =>
  (await requestWithMetadata(client.queries.pages({ relativePath: `${name}.json` }))).data.pages as Record<string, any>;
export const musicalDoc = async (slug: string) =>
  (await requestWithMetadata(client.queries.musicals({ relativePath: `${slug}.md` }))).data.musicals as any;
export const productDoc = async (slug: string) =>
  (await requestWithMetadata(client.queries.products({ relativePath: `${slug}.md` }))).data.products as any;
export const teamDoc = async (filename: string) =>
  (await requestWithMetadata(client.queries.team({ relativePath: `${filename}.md` }))).data.team as any;
export const reviewDoc = async (filename: string) =>
  (await requestWithMetadata(client.queries.reviews({ relativePath: `${filename}.json` }))).data.reviews as any;
export const postDoc = async (slug: string) =>
  (await requestWithMetadata(client.queries.posts({ relativePath: `${slug}.md` }))).data.posts as any;
export const clientsDoc = async () =>
  (await requestWithMetadata(client.queries.clients({ relativePath: 'ourclients.json' }))).data.clients as Record<string, any>;

export type Settings = Awaited<ReturnType<typeof settingsDoc>>;

/** A musical card's two documents: the musical, and its package product (the only source of its price). */
export async function cardDocs(slug: string) {
  const musical = await musicalDoc(slug);
  const pkgName = musical?.package?._sys?.filename as string | undefined;
  const product = pkgName ? await productDoc(pkgName) : null;
  const choreoName = musical?.choreography?.product?._sys?.filename as string | undefined;
  const choreo = choreoName ? await productDoc(choreoName) : null;
  return { musical, product, choreo };
}
