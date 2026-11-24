import { tinaField } from '@tinacms/astro/tina-field';

/**
 * `data-tina-field` value for click-to-edit, or undefined (attribute omitted) when the object
 * did not come from a Tina query (so no empty attributes are emitted).
 */
export const tf = (obj: unknown, prop?: string, index?: number): string | undefined => {
  if (!obj || typeof obj !== 'object') return undefined;
  return (tinaField as (o: unknown, p?: string, i?: number) => string)(obj, prop, index) || undefined;
};
