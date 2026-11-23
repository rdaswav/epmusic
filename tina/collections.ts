import type { Collection } from 'tinacms';

// A-01 placeholder: the full schema is task A-02.
const settings: Collection = {
  name: 'settings',
  label: 'Site settings',
  path: 'content/settings',
  format: 'json',
  ui: { global: true, allowedActions: { create: false, delete: false } },
  fields: [{ type: 'string', name: 'siteName', label: 'Site name', required: true }],
};

export const collections: Collection[] = [settings];
