/** Host half: register the read-only DeepSeek price projection. */

import { usagePriceProjection } from './projection.js'

export const inject = ['sessionProjections']

export async function apply(ctx) {
  await ctx.sessionProjections.register(usagePriceProjection)
}
