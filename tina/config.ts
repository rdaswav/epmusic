import { defineConfig } from 'tinacms';
import { collections } from './collections/index';

// Branch the editor commits to: Cloudflare Workers Builds sets WORKERS_CI_BRANCH.
const branch =
  process.env.GITHUB_BRANCH ||
  process.env.WORKERS_CI_BRANCH ||
  process.env.CF_PAGES_BRANCH ||
  'main';

export default defineConfig({
  branch,
  clientId: process.env.PUBLIC_TINA_CLIENT_ID,
  token: process.env.TINA_TOKEN,
  build: { outputFolder: 'admin', publicFolder: 'public' },
  // Repo-based media: uploads are committed under public/uploads.
  media: { tina: { mediaRoot: 'uploads', publicFolder: 'public' } },
  schema: { collections },
});
