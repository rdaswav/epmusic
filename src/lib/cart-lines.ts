// A-26: draws the cart's lines into the list rendered by src/components/CartLines.astro (used by the cart page and by
// the order summary on the purchase form page). Browser only. All wording is read from the markup the server
// rendered (data attributes and the <template>), so no copy lives here.
import {
  extraPerformances, lineAmount, lineProblems, money,
  type CartDisplay, type CartLine,
} from './cart-client';

export interface LineMessages {
  duplicate: string; notAvailable: string; packagePerMusical: string; perusalWithPackage: string;
}

export interface RenderOptions {
  display: CartDisplay;
  editable: boolean;
  /** Messages the API sent for a line (items.<i>...), by line index, shown with the page's own checks. */
  serverErrors?: Record<number, string[]>;
  onRemove?: (index: number) => void;
  onPerformances?: (index: number, n: number) => void;
}

const fill = (s: string, vars: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m));

function problemText(code: string, musical: string, m: LineMessages): string {
  if (code === 'duplicate') return m.duplicate;
  if (code === 'package_per_musical') return fill(m.packagePerMusical, { musical });
  if (code === 'perusal_with_package') return fill(m.perusalWithPackage, { musical });
  return m.notAvailable;
}

/** The page's own checks (the rules the Worker applies), as messages by line index. */
export function pageErrors(list: HTMLElement, lines: CartLine[], display: CartDisplay): Record<number, string> {
  const m = JSON.parse(list.dataset.messages || '{}') as LineMessages;
  const out: Record<number, string> = {};
  for (const [i, p] of Object.entries(lineProblems(lines, display))) out[Number(i)] = problemText(p.code, p.musicalTitle, m);
  return out;
}

/** Replaces the list's lines with one per cart line. Returns the line elements. */
export function renderLines(list: HTMLElement, lines: CartLine[], o: RenderOptions): HTMLElement[] {
  const tpl = list.parentElement?.querySelector<HTMLTemplateElement>('template[data-zone="line-template"]');
  list.textContent = '';
  if (!tpl) return [];
  const own = pageErrors(list, lines, o.display);
  const removeLabel = list.dataset.removeLabel ?? '';
  const includedLabel = list.dataset.includedLabel ?? '';
  const out: HTMLElement[] = [];
  lines.forEach((line, i) => {
    const p = o.display.products[line.sku];
    const li = (tpl.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
    const f = (name: string) => li.querySelector<HTMLElement>(`[data-f="${name}"]`)!;
    li.dataset.sku = line.sku;
    if (line.musical) li.dataset.musical = line.musical;
    f('name').textContent = p?.name ?? line.sku;

    // Perusal: the chosen musical under the name (the same description Stripe's page shows).
    const detail = f('detail');
    const musicalTitle = line.musical ? p?.musicals?.[line.musical] ?? line.musical : '';
    if (musicalTitle) { detail.textContent = musicalTitle; detail.hidden = false; } else detail.remove();

    // Package: the number of performances (a choice on the cart page, a fact on the form page).
    const field = f('performances-field');
    const isPackage = p?.kind === 'package' && o.display.performanceCount;
    if (isPackage) {
      const n = Math.min(o.display.max, Math.max(o.display.included, line.performances ?? o.display.included));
      if (o.editable) {
        const select = field.querySelector<HTMLSelectElement>('select')!;
        const label = field.querySelector<HTMLLabelElement>('label')!;
        select.id = `cart-perf-${i}`;
        label.htmlFor = select.id;
        for (let k = o.display.included; k <= o.display.max; k++) {
          const opt = document.createElement('option');
          opt.value = String(k);
          opt.textContent = k === o.display.included ? `${k} (${includedLabel})` : String(k);
          opt.selected = k === n;
          select.append(opt);
        }
        select.addEventListener('change', () => o.onPerformances?.(i, Number(select.value)));
      } else {
        field.querySelector('[data-f="performances-value"]')!.textContent = String(n);
      }
      const extra = extraPerformances(line, o.display);
      const hint = f('extra');
      if (extra > 0 && o.display.extraPrice !== null && hint.dataset.suffix) {
        hint.textContent = `${money(o.display.extraPrice)} ${hint.dataset.suffix}`;
        hint.hidden = false;
      } else hint.remove();
    } else { field.remove(); f('extra').remove(); }

    f('amount').textContent = money(lineAmount(line, o.display));

    const remove = li.querySelector<HTMLButtonElement>('[data-f="remove"]');
    if (remove) {
      if (o.editable) {
        remove.setAttribute('aria-label', `${removeLabel} ${p?.name ?? line.sku}${musicalTitle ? ` (${musicalTitle})` : ''}`);
        remove.addEventListener('click', () => o.onRemove?.(i));
      } else remove.remove();
    }

    const messages = [own[i], ...(o.serverErrors?.[i] ?? [])].filter((x, k, a): x is string => !!x && a.indexOf(x) === k);
    const err = f('error');
    err.textContent = messages.join(' ');
    if (messages.length) li.dataset.invalid = '';
    out.push(li);
    list.append(li);
  });
  return out;
}
