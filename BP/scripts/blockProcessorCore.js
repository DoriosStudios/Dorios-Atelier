export const BATCHES = [1, 4, 8, 16, 32, 64, 128, 256]
// The native stack count can be blank for a single item.
export const BATCH_COUNT_OFFSET = 2
export const SHAPES = ['block', 'stairs', 'slab', 'wall', 'vertical_slab', 'fence', 'pane', 'carpet']
export const CONTAINER_NAME = 'block.dorios_atelier:block_processor.name'
export const CONTROL_PREFIX = 'dorios_atelier:processor_control_'
export const WARNINGS = ['insert_block', 'same', 'materials', 'batch', 'outputs',
	...['unsupported', 'modified', 'mixed'].flatMap(reason => [1, 2, 3, 4].map(slot => `${reason}_${slot}`)),
]
export const warningCount = reason => WARNINGS.indexOf(reason) + 2
export const warningKey = reason => `ui.dorios_atelier.block_processor.warning.${reason}`
export const TYPE_GRID = { columns: 5, rows: 4 }
export const SHAPE_GRID = { columns: 3, rows: 4 }
export const SLOTS = {
	inputs: [0, 1, 2, 3],
	types: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23],
	shapes: [24, 25, 26, 27, 28, 29, 30, 31],
	outputs: [32, 33, 34, 35],
	batch: 36, back: 37, next: 38, preview: 39, notice: 40,
	stock: [41, 42, 43, 44], previewAmount: 45, total: 46,
}
export const TYPE_PAGE_SIZE = SLOTS.types.length
export const markerId = name => CONTROL_PREFIX + name

// The catalogue measures blocks in twenty-fourths so thin formats can retain the vanilla material yield.
export function planBatch(target, limit, sources) {
	if (limit < 1) return undefined
	const required = target.units * limit
	const ordered = sources.filter(source =>
		source.entry.family === target.family && source.entry.id !== target.id
	).sort((left, right) => right.entry.units - left.entry.units)
	const combinations = new Map([[0, []]])
	for (const source of ordered) {
		for (const [previous, plan] of [...combinations]) {
			const maximum = Math.min(source.count, Math.floor((required - previous) / source.entry.units))
			for (let take = maximum; take > 0; take--) {
				const total = previous + take * source.entry.units
				if (combinations.has(total)) continue
				const next = [...plan, { slot: source.slot, take }]
				if (total === required) return { quantity: limit, takes: next }
				combinations.set(total, next)
			}
		}
	}
	for (let quantity = limit - 1; quantity > 0; quantity--) {
		const takes = combinations.get(target.units * quantity)
		if (takes) return { quantity, takes }
	}
	return undefined
}

export function planOutput(before, takes, result, quantity) {
	const next = before.slice()
	let remaining = quantity
	for (const slot of SLOTS.stock) {
		const existing = next[slot]
		if (!existing?.isStackableWith(result)) continue
		const added = Math.min(remaining, existing.maxAmount - existing.amount)
		if (added === 0) continue
		next[slot] = existing.clone()
		next[slot].amount += added
		remaining -= added
	}
	for (const slot of SLOTS.stock) {
		if (!remaining || next[slot]) continue
		next[slot] = result.clone()
		next[slot].amount = Math.min(remaining, result.maxAmount)
		remaining -= next[slot].amount
	}
	if (remaining) return undefined
	for (const { slot, take } of takes) {
		const source = next[slot]
		if (!source || source.amount < take) return undefined
		if (source.amount === take) {
			next[slot] = undefined
		} else {
			next[slot] = source.clone()
			next[slot].amount -= take
		}
	}
	return next
}
