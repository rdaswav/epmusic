import type { Collection } from 'tinacms';
import { settings } from './settings';
import { products } from './products';
import { musicals } from './musicals';
import { team, reviews, clients, posts } from './people';
import { pages } from './pages';

export const collections: Collection[] = [pages, musicals, products, reviews, team, clients, posts, settings];
