import { ItemLockMode, ItemStack, system, world } from '@minecraft/server'
import { CATALOG } from './blockProcessorCatalog.js'
import {
	BATCHES, BATCH_COUNT_OFFSET, CONTROL_PREFIX, SHAPES, SLOTS, TYPE_PAGE_SIZE,
	markerId, planBatch, planOutput, warningCount,
} from './blockProcessorCore.js'

const BLOCK = 'dorios_atelier:block_processor'
const CONTROL_TAG = 'dorios_atelier:processor_control'
const STOCK_TAG = 'dorios_atelier:processor_stock'
const materialSlots = [...SLOTS.inputs, ...SLOTS.stock]
const machines = new Map()
const indexed = new Map()
const families = new Map()
const prototypes = new Map()
const boot = Math.random().toString(36).slice(2)
let ticket = 0

for (const [id, [family, base, shape, units]] of Object.entries(CATALOG)) {
	const entry = { id, family, base, shape, units }
	indexed.set(id, entry)
	if (!families.has(family)) families.set(family, new Map())
	const types = families.get(family)
	if (!types.has(base)) types.set(base, new Map())
	const formats = types.get(base)
	if (!formats.has(shape)) formats.set(shape, entry)
}

function itemType(id) {
	if (!id) return undefined
	if (!prototypes.has(id)) {
		try { prototypes.set(id, new ItemStack(id)) }
		catch { prototypes.set(id, undefined) }
	}
	return prototypes.get(id)
}

const hasControlId = item => item?.typeId.startsWith(CONTROL_PREFIX)
const isControl = item => hasControlId(item) || clickToken(item) !== undefined
const containerOf = host => host.getComponent('minecraft:inventory')?.container
const machineKey = (dimension, { x, y, z }) => `${dimension.id}:${x},${y},${z}`
function clickToken(item) {
	const data = item?.getRawLore()[0]?.with
	if (Array.isArray(data) && data[0] === CONTROL_TAG && typeof data[1] === 'string') return data[1]
}

const isStock = item => item?.getRawLore()[0]?.with?.[0] === STOCK_TAG

function lockStock(item = new ItemStack(markerId('empty'))) {
	item.lockMode = ItemLockMode.slot
	if (!hasControlId(item)) item.setLore([{ text: '', with: [STOCK_TAG] }])
	return item
}

function unlockStock(item) {
	item.lockMode = ItemLockMode.none
	if (isStock(item)) item.setLore([])
	return item
}

function readStock(container, slot) {
	const item = container.getItem(slot)
	if (item && !isControl(item)) return unlockStock(item)
}

function choices(state, container) {
	const sources = []
	const warnings = new Set()
	for (const slot of SLOTS.inputs) {
		const item = container.getItem(slot)
		if (!item) continue
		const entry = indexed.get(item.typeId)
		const plain = itemType(entry?.id)
		if (!plain) warnings.add(`unsupported_${slot + 1}`)
		else if (!item.isStackableWith(plain)) warnings.add(`modified_${slot + 1}`)
		else if (sources.length && sources[0].entry.family !== entry.family) warnings.add(`mixed_${slot + 1}`)
		else sources.push({ entry, slot, count: item.amount })
	}
	const active = sources[0]?.entry
	const family = families.get(active?.family)
	const types = [...(family?.entries() ?? [])].filter(([, formats]) => [...formats.values()].some(entry => itemType(entry.id)))
	if (state.family !== active?.family) {
		state.family = active?.family
		state.base = active?.base
		state.shape = active?.shape
		const selected = types.findIndex(([base]) => base === active?.base)
		state.page = Math.floor(Math.max(0, selected) / TYPE_PAGE_SIZE)
	}
	const page = types.slice(state.page * TYPE_PAGE_SIZE, (state.page + 1) * TYPE_PAGE_SIZE)
	const formats = family?.get(state.base)
	return { sources, warnings, types, page, formats, target: formats?.get(state.shape) }
}

function plan(state, container, selection) {
	const target = selection.target
	const output = itemType(target?.id)
	if (!output) return { reason: selection.warnings.size ? undefined : 'insert_block' }
	if (!selection.sources.some(source => source.entry.id !== target.id)) return { reason: 'same' }
	const before = []
	for (const slot of SLOTS.inputs) before[slot] = container.getItem(slot)
	for (const slot of SLOTS.stock) before[slot] = readStock(container, slot)
	let capacity = 0
	for (const slot of SLOTS.stock) {
		const stack = before[slot]
		if (!stack) capacity += output.maxAmount
		else if (stack.isStackableWith(output)) capacity += stack.maxAmount - stack.amount
	}
	if (!capacity) return { reason: 'outputs' }
	const requested = BATCHES[state.batch]
	const limit = Math.min(requested, capacity)
	const batch = planBatch(target, limit, selection.sources)
	if (!batch) {
		if (!planBatch(target, BATCHES[BATCHES.length - 1], selection.sources)) return { reason: 'materials' }
		return { reason: capacity < requested ? 'outputs' : 'batch' }
	}
	const { quantity, takes } = batch
	const after = planOutput(before, takes, output, quantity)
	return after ? { before, after, quantity } : { reason: 'materials' }
}

function commit(container, { before, after }) {
	const applied = []
	try {
		for (const slot of materialSlots) {
			if (before[slot] === after[slot]) continue
			const previous = container.getItem(slot)
			const item = SLOTS.stock.includes(slot) ? lockStock(after[slot]) : after[slot]
			container.setItem(slot, item)
			applied.push([slot, previous])
		}
	} catch (error) {
		for (const [slot, previous] of applied.reverse()) container.setItem(slot, previous)
		throw error
	}
}

function setControl(state, container, slot, id, value, count, name) {
	const item = container.getItem(slot)
	const currentToken = clickToken(item)
	// A foreign resource pack may have exposed this index as a normal slot.
	// Preserve any real item deposited there.
	if (item && !hasControlId(item) && currentToken === undefined) {
		state.controls.delete(slot)
		return
	}
	if (!id) {
		state.controls.delete(slot)
		const empty = markerId('empty')
		if (item?.typeId !== empty || item.lockMode !== ItemLockMode.slot) {
			container.setItem(slot, lockStock())
		}
		return
	}
	const previous = state.controls.get(slot)
	const retained = previous?.id === id && previous.value === value && previous.count === count
	if (retained && item?.typeId === id && item.amount === count && currentToken === previous.token) return

	const token = retained ? previous.token : `${state.key}|${slot}|${boot}-${++ticket}`
	const marker = new ItemStack(id, count)
	if (name) marker.nameTag = name
	if (id === markerId('batch')) {
		// The displayed quantity can exceed the stack size of the control item.
		const durability = marker.getComponent('minecraft:durability')
		durability.damage = durability.maxDurability - value
	}
	if (slot === SLOTS.previewAmount) lockStock(marker)
	// Bedrock rejects dynamic properties on stackable blocks. This raw text renders
	// an empty string and carries the ticket as an unused formatting argument.
	marker.setLore([{ text: '', with: [CONTROL_TAG, token] }])
	container.setItem(slot, marker)
	state.controls.set(slot, { id, value, count, token })
}

function setNotice(state, container, slot, reason) {
	if (!reason) {
		setControl(state, container, slot)
		return
	}
	state.controls.delete(slot)
	const id = markerId(`warning_${reason}`)
	const amount = warningCount(reason)
	const previous = container.getItem(slot)
	if (previous && !isControl(previous)) return
	if (previous?.typeId === id && previous.amount === amount && previous.lockMode === ItemLockMode.none) return
	container.setItem(slot, new ItemStack(id, amount))
}

function currentNotice(state, reasons) {
	const signature = reasons.join('|')
	if (state.noticeSignature !== signature) {
		state.noticeSignature = signature
		state.noticeStart = system.currentTick
	}
	if (reasons.length) return reasons[Math.floor((system.currentTick - state.noticeStart) / 60) % reasons.length]
}

function updateControls(state, container) {
	const current = choices(state, container)
	const write = (slot, id, value, count, name) => setControl(state, container, slot, id, value, count, name)
	for (const [index, slot] of SLOTS.types.entries()) {
		const [base, formats] = current.page[index] ?? []
		const icon = itemType(base) ?? [...(formats?.values() ?? [])].map(entry => itemType(entry.id)).find(Boolean)
		write(slot, icon?.typeId, base, base === state.base && icon?.maxAmount > 1 ? 2 : 1)
	}
	for (const [index, slot] of SLOTS.shapes.entries()) {
		const shape = SHAPES[index]
		const item = itemType(current.formats?.get(shape)?.id)
		write(slot, item?.typeId, shape, state.shape === shape && item?.maxAmount > 1 ? 2 : 1)
	}
	write(SLOTS.batch, markerId('batch_selector'), BATCHES[state.batch], BATCH_COUNT_OFFSET + state.batch)
	write(SLOTS.back, state.page > 0 && markerId('back'), 'back', 1, '‹')
	write(SLOTS.next, (state.page + 1) * TYPE_PAGE_SIZE < current.types.length && markerId('next'), 'next', 1, '›')

	for (const [index, slot] of SLOTS.outputs.entries()) {
		const stock = SLOTS.stock[index]
		const result = readStock(container, stock)
		if (!container.getItem(stock)) container.setItem(stock, lockStock())
		write(slot, result?.typeId, stock, result?.amount)
	}
	const ready = plan(state, container, current)
	const target = current.target
	const reason = currentNotice(state, [ready.reason, ...current.warnings].filter(Boolean))
	if (ready.quantity) {
		write(SLOTS.preview, target.id, target.id, 1)
		write(SLOTS.previewAmount, markerId('batch'), ready.quantity, 1)
	} else {
		write(SLOTS.previewAmount)
		write(SLOTS.preview)
	}
	setNotice(state, container, SLOTS.notice, reason)
}

function track(block) {
	const { dimension, location } = block
	const key = machineKey(dimension, location)
	let state = machines.get(key)
	if (!state) {
		state = { key, dimension, location, controls: new Map(), batch: 0, page: 0, viewers: new Set() }
		machines.set(key, state)
	}
	return state
}

function liveContainer(state) {
	const { dimension, location } = state
	if (!dimension.isChunkLoaded(location)) return
	const block = dimension.getBlock(location)
	if (block?.typeId === BLOCK) return containerOf(block)
}

function tick(state) {
	const container = liveContainer(state)
	if (!container) machines.delete(state.key)
	else if (state.viewers.size) updateControls(state, container)
}

function withdraw(container, slot, playerInventory) {
	const result = readStock(container, slot)
	if (!result) return
	container.setItem(slot, lockStock())
	let remainder
	try { remainder = playerInventory.addItem(result) }
	catch (error) { container.setItem(slot, lockStock(result)); throw error }
	if (remainder) container.setItem(slot, lockStock(remainder))
}

function activateControl(state, slot, token, player) {
	const control = state.controls.get(slot)
	if (control?.token !== token) return
	const container = liveContainer(state)
	if (!container) return
	if (slot === SLOTS.batch) {
		if (system.currentTick - (state.lastBatchTick ?? -Infinity) < 8) return
		state.lastBatchTick = system.currentTick
	}
	// Prevent a held click on a count-two marker from dispatching the same command twice.
	state.controls.delete(slot)

	const current = choices(state, container)
	const typeIndex = SLOTS.types.indexOf(slot)
	const shapeIndex = SLOTS.shapes.indexOf(slot)
	if (SLOTS.outputs.includes(slot)) {
		if (player?.isValid && state.viewers.has(player.id)) {
			const inventory = containerOf(player)
			if (inventory) withdraw(container, control.value, inventory)
		}
	} else if (typeIndex !== -1) {
		const choice = current.page[typeIndex]
		if (choice?.[0] === control.value) {
			state.base = choice[0]
			if (!itemType(choice[1].get(state.shape)?.id)) {
				state.shape = [...choice[1].values()].find(entry => itemType(entry.id))?.shape
			}
		}
	} else if (shapeIndex !== -1) {
		const shape = SHAPES[shapeIndex]
		if (shape === control.value && itemType(current.formats?.get(shape)?.id)) state.shape = shape
	} else if (slot === SLOTS.batch) {
		state.batch = (state.batch + 1) % BATCHES.length
	} else if (slot === SLOTS.back && state.page > 0) {
		state.page--
	} else if (slot === SLOTS.next && (state.page + 1) * TYPE_PAGE_SIZE < current.types.length) {
		state.page++
	} else if (slot === SLOTS.preview && current.target?.id === control.value) {
		const output = plan(state, container, current)
		if (output.quantity) {
			commit(container, output)
			state.dimension.playSound('block.stonecutter.use', state.location)
		}
	}
	if (typeIndex !== -1 || shapeIndex !== -1) {
		const selection = choices(state, container)
		while (plan(state, container, selection).reason === 'batch' && state.batch < BATCHES.length - 1) {
			state.batch++
		}
	}
	updateControls(state, container)
}

const playerSource = source => source?.entity?.typeId === 'minecraft:player' ? source.entity.id : undefined

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
	blockComponentRegistry.registerCustomComponent(BLOCK, {
		onPlace({ block }) {
			machines.delete(machineKey(block.dimension, block.location))
			const container = containerOf(block)
			if (container) updateControls(track(block), container)
		},
	})
})
world.afterEvents.playerBreakBlock.subscribe(({ block, brokenBlockPermutation, dimension }) => {
	if (brokenBlockPermutation.type.id === BLOCK) machines.delete(machineKey(dimension, block.location))
})
world.afterEvents.blockContainerOpened.subscribe(({ block, openSource }) => {
	if (block.typeId !== BLOCK) return
	const player = playerSource(openSource)
	if (!player) return
	safely(() => {
		const state = track(block)
		state.viewers.add(player)
		const container = containerOf(block)
		if (container) updateControls(state, container)
	})
})
world.afterEvents.blockContainerClosed.subscribe(({ block, closeSource }) => {
	const player = playerSource(closeSource)
	if (player) machines.get(machineKey(block.dimension, block.location))?.viewers.delete(player)
})
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
	for (const state of machines.values()) state.viewers.delete(playerId)
})

world.afterEvents.entitySpawn.subscribe(({ entity: drop }) => {
	if (!drop.isValid || drop.typeId !== 'minecraft:item') return
	const item = drop.getComponent('minecraft:item')?.itemStack
	const stock = isStock(item)
	if (!stock && !isControl(item)) return
	const token = clickToken(item)
	const dimensionId = drop.dimension.id
	const location = drop.location
	// Let other packs finish reading the spawn event before removing a drop.
	system.run(() => safely(() => {
		if (stock) {
			if (!drop.isValid) return
			// The native break spills the inventory with its slot locks still attached.
			const replacement = drop.dimension.spawnItem(unlockStock(item), drop.location)
			try { drop.remove() }
			catch (error) { if (replacement.isValid) replacement.remove(); throw error }
			return
		}
		if (drop.isValid) drop.remove()
		if (typeof token !== 'string') return
		const [key, index] = token.split('|')
		const slot = Number(index)
		if (SLOTS.outputs.includes(slot)) return
		const state = machines.get(key)
		if (!state?.viewers.size || state.dimension.id !== dimensionId) return
		const { x, y, z } = state.location
		if ((x + 0.5 - location.x) ** 2 + (y + 0.5 - location.y) ** 2 + (z + 0.5 - location.z) ** 2 > 100) return
		activateControl(state, slot, token)
	}))
})
// The player drop event identifies who clicked the read-only output cell.
world.afterEvents.entityItemDrop.subscribe(({ entity: player, items }) => {
	if (!player?.isValid || player.typeId !== 'minecraft:player') return
	for (let dropIndex = 0; dropIndex < (items?.length ?? 0); dropIndex++) {
		const drop = items[dropIndex]
		if (!drop?.isValid) continue
		const token = clickToken(drop.getComponent('minecraft:item')?.itemStack)
		if (!token) continue
		const [key, index] = token.split('|')
		const state = machines.get(key)
		const slot = Number(index)
		if (state?.viewers.has(player.id) && SLOTS.outputs.includes(slot)) {
			system.run(() => safely(() => activateControl(state, slot, token, player)))
		}
	}
})
world.afterEvents.playerInventoryItemChange.subscribe(({ player, slot, itemStack }) => {
	if (!isControl(itemStack) || !player.isValid) return
	const inventory = containerOf(player)
	if (inventory && isControl(inventory.getItem(slot))) inventory.setItem(slot, undefined)
})

function safely(operation) {
	try { operation() }
	catch (error) { console.warn(`[DA block-processor] ${error}`) }
}
system.runInterval(() => {
	for (const state of machines.values()) safely(() => tick(state))
}, 5)
