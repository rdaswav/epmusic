// The ordered fulfilment steps the webhook runs after payment. Each task adds
// its step here, in this order:
//   C-05 licence PDF       (repeatable: builds the PDF into job.outputs)
//   C-06 links and emails  (side effect: recorded once sent)
//   C-07 perusal credit and amended licence (side effect)
// The interface is FulfilmentStep in ./fulfilment.ts.
import type { FulfilmentStep } from './fulfilment';

export const fulfilmentSteps: readonly FulfilmentStep[] = [];
