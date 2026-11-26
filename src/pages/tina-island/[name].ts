// On-demand island refresh route for the visual editor (Worker only; every page itself is prerendered).
// Accepts only the editor's POST with the Tina preview content type; the helper rejects anything else.
import { experimental_createIslandRoute } from '@tinacms/astro/experimental';
import { registry } from '../../islands/registry';

export const prerender = false;
export const ALL = experimental_createIslandRoute(registry);
