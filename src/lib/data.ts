/**
 * The only way pages and components read content. Every loader goes through
 * Tina's generated client (content/ is the single source; see CLAUDE.md).
 * `requestWithMetadata` lets the visual editor map fields to the page.
 */
import { requestWithMetadata, localAssets } from './tina-request';
import client from '../../tina/__generated__/client';

const nodes = <T>(edges: ReadonlyArray<{ node?: T | null } | null> | null | undefined): T[] =>
  (edges ?? []).flatMap((e) => (e?.node ? [e.node] : []));
const byOrder = <T extends { order?: number | null }>(a: T, b: T) => (a.order ?? 999) - (b.order ?? 999);

// Single documents (with editor metadata)
export const getSettings = () => requestWithMetadata(client.queries.settings({ relativePath: 'settings.json' }));
export const getPage = (name: string) =>
  requestWithMetadata(client.queries.pages({ relativePath: `${name}.json` }), { priority: 'primary' });
export const getMusical = (slug: string) =>
  requestWithMetadata(client.queries.musicals({ relativePath: `${slug}.md` }), { priority: 'primary' });
export const getProduct = (slug: string) =>
  requestWithMetadata(client.queries.products({ relativePath: `${slug}.md` }), { priority: 'primary' });
export const getPost = (slug: string) =>
  requestWithMetadata(client.queries.posts({ relativePath: `${slug}.md` }), { priority: 'primary' });
export const getClients = () => requestWithMetadata(client.queries.clients({ relativePath: 'ourclients.json' }));

// Lists (sorted the way the editor orders them)
export async function listMusicals() {
  const r = await client.queries.musicalsConnection();
  return nodes(localAssets(r.data).musicalsConnection.edges).sort(byOrder);
}
export async function listProducts() {
  const r = await client.queries.productsConnection();
  return nodes(localAssets(r.data).productsConnection.edges).sort(byOrder);
}
export async function listReviews() {
  const r = await client.queries.reviewsConnection();
  return nodes(localAssets(r.data).reviewsConnection.edges).sort(byOrder);
}
export async function listTeam() {
  const r = await client.queries.teamConnection();
  return nodes(localAssets(r.data).teamConnection.edges).sort(byOrder);
}
export async function listPosts() {
  const r = await client.queries.postsConnection();
  return nodes(localAssets(r.data).postsConnection.edges).sort(
    (a, b) => new Date(b.date ?? 0).valueOf() - new Date(a.date ?? 0).valueOf(),
  );
}
export async function listPages() {
  const r = await client.queries.pagesConnection();
  return nodes(localAssets(r.data).pagesConnection.edges);
}

export type Settings = Awaited<ReturnType<typeof getSettings>>['data']['settings'];
export type Musical = Awaited<ReturnType<typeof listMusicals>>[number];
export type Product = Awaited<ReturnType<typeof listProducts>>[number];
export type Review = Awaited<ReturnType<typeof listReviews>>[number];
export type TeamMember = Awaited<ReturnType<typeof listTeam>>[number];
export type Post = Awaited<ReturnType<typeof listPosts>>[number];
