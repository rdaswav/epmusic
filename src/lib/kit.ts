// Kit (ConvertKit) mailing-list signup (C-09). A plain HTML form post to Kit's public form endpoint: no Kit script,
// works without JavaScript. Kit's current form-action URL is app.kit.com; verified with a real signup in C-11.
export const KIT_SUBSCRIBE_BASE = 'https://app.kit.com/forms';

export interface KitFormAttrs {
  /** True while settings.mailingList.kitFormId is empty (until H1-04): the form is inert and posts nowhere. */
  pending: boolean;
  action?: string;
  method: 'post';
  /** The email field's name in Kit's form. */
  emailField: 'email_address';
}

export function kitFormAttrs(kitFormId: string | null | undefined): KitFormAttrs {
  const id = (kitFormId ?? '').trim();
  // Only digits/letters/dashes: the id lands in a URL path.
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) return { pending: true, method: 'post', emailField: 'email_address' };
  return { pending: false, action: `${KIT_SUBSCRIBE_BASE}/${id}/subscriptions`, method: 'post', emailField: 'email_address' };
}
