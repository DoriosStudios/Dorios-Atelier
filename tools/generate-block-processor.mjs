import path from 'node:path'
import { readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { MinecraftBlockTypes } from '@minecraft/vanilla-data'
import { parse, printParseErrorCode } from 'jsonc-parser'
import { buildVariantMatrix, loadVariantPolicy } from './lib/variant-matrix.mjs'
import { PROJECT_ROOT, writeJson } from './lib/project-index.mjs'
import { BATCHES, CONTROL_PREFIX, SHAPES, WARNINGS, markerId, warningKey } from '../BP/scripts/blockProcessorCore.js'
import { blockContainerPatch, processorUi } from './lib/block-processor-ui.mjs'

const read = async file => {
	const errors = []
	const value = parse(await readFile(file, 'utf8'), errors, { allowTrailingComma: true })
	if (errors.length) throw new Error(`${file}: ${printParseErrorCode(errors[0].error)}`)
	return value
}
const [policy, itemTextures] = await Promise.all([
	loadVariantPolicy(),
	read(path.join(PROJECT_ROOT, 'RP/textures/item_texture.json')),
])
const { rows, project } = await buildVariantMatrix(policy)
const slug = id => id.split(':')[1]
// Calcite IDs verified against the Bedrock 26.70 item registry.
const vanillaIds = [...Object.values(MinecraftBlockTypes),
  'minecraft:calcite_slab', 'minecraft:calcite_stairs', 'minecraft:calcite_wall', 'minecraft:calcite_pillar',
  'minecraft:polished_calcite', 'minecraft:polished_calcite_slab', 'minecraft:polished_calcite_stairs', 'minecraft:polished_calcite_wall',
  'minecraft:polished_calcite_bricks', 'minecraft:polished_calcite_brick_slab', 'minecraft:polished_calcite_brick_stairs', 'minecraft:polished_calcite_brick_wall',
]
const customDefinitions = new Map(project.blocks.map(entry => [entry.identifier, entry]))
const ids = new Set([...vanillaIds, ...customDefinitions.keys()])
const colors = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']
const woods = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'bamboo', 'crimson', 'warped']
const roots = [
	'red_sandstone', 'sandstone', 'prismarine', 'blackstone', 'deepslate', 'netherrack', 'nether_brick', 'end_stone',
	'stone', 'calcite', 'dripstone', 'granite', 'diorite', 'andesite', 'basalt', 'tuff', 'obsidian', 'quartz', 'purpur',
	...woods, 'mud', 'brick', 'dirt', 'terracotta',
].sort((left, right) => right.length - left.length)
const belongs = (name, root) => `_${name}_`.includes(`_${root}_`)
const recognized = name => !/(^|_)(ore|infested|double|button|pressure_plate|wall_sign|torch|leaves|sapling|fence_gate|door|trapdoor|stairs|slab|wall|fence|pane)(_|$)/.test(name)
const safe = name => recognized(name) && !/(_ore$|_sign$|_hanging_sign$|_shelf$|^reinforced_|^mossy_|^crimson_nylium$|^warped_nylium$)/.test(name)
const familyOf = name => {
	if (name === 'bricks' || name === 'brick_block') return 'brick'
	if (name === 'end_bricks') return 'end_stone'
	if (name.endsWith('nether_bricks')) return 'nether_brick'
	if (['cobblestone', 'smooth_stone', 'stone', 'stone_bricks', 'chiseled_stone_bricks', 'cracked_stone_bricks', 'mossy_stone_bricks', 'mossy_cobblestone'].includes(name)) return 'stone'
	if (name === 'glass' || name === 'tinted_glass') return name
	const glass = colors.find(color => name === `${color}_stained_glass`)
	if (glass) return `glass:${glass}`
	if (name.includes('copper') && /^(waxed_)?((exposed|weathered|oxidized)_)?(cut_|chiseled_)?copper(_block)?$/.test(name)) {
		if (!/(^|_)(cut|chiseled)_/.test(name)) return undefined
		return `copper:${name.startsWith('waxed_') ? 'waxed:' : ''}${name.match(/exposed|weathered|oxidized/)?.[0] ?? 'normal'}`
	}
	if (name.endsWith('_concrete')) return `concrete:${name.slice(0, -9)}`
	if (name.endsWith('_wool')) return `wool:${name.slice(0, -5)}`
	const root = roots.find(candidate => belongs(name, candidate))
	if (woods.includes(root)) {
		if (/(^|_)(planks|mosaic)$/.test(name)) return `wood:${root}`
		if (/(^|_)(log|wood|hyphae|stem|block)$/.test(name)) return `trunk:${root}`
		return undefined
	}
	if (root === 'netherrack') return name.includes('hardened') ? 'hardened_netherrack' : 'netherrack'
	return root
}

const entries = new Map()
function add(id, base, shape) {
	if (!ids.has(id) || entries.has(id)) return
	const name = slug(base)
	const family = familyOf(name) ?? base
	let units = 24
	if (shape === 'slab' || shape === 'vertical_slab') units = 12
	if (shape === 'pane') units = 9
	if (shape === 'carpet') units = 16
	if (id === 'minecraft:nether_brick_fence') units = 18
	entries.set(id, [family, base, shape, units])
}

for (const row of rows) {
	if (!row.sourceExists) continue
	add(row.source, row.source, 'block')
	for (const shape of SHAPES.slice(1)) {
		const variant = row.variants[shape]
		if (!variant) continue
		if (variant.current.present) add(variant.current.identifier, row.source, shape)
		for (const native of variant.vanilla) add(native, row.source, shape)
	}
}
for (const id of ids) {
	const name = slug(id)
	if (safe(name) && familyOf(name)) add(id, id, 'block')
}
for (const id of ids) {
	if (entries.has(id)) continue
	const name = slug(id)
	const shape = SHAPES.slice(1).sort((a, b) => b.length - a.length).find(value => name.endsWith(`_${value}`))
	if (!shape || name.includes('_double_')) continue
	const stem = name.slice(0, -shape.length - 1)
	const alias = { end_brick: 'end_bricks', end_stone_brick: 'end_bricks', stone_brick: 'stone_bricks', brick: 'brick_block', nether_brick: 'nether_bricks', purpur: 'purpur_block',
		quartz: 'quartz_block', deepslate_tile: 'deepslate_tiles', deepslate_brick: 'deepslate_bricks',
		bamboo_mosaic: 'bamboo_mosaic' }[stem]
	const namespace = id.split(':')[0]
	const bases = [shape === 'carpet' ? `${stem}_wool` : undefined, alias, stem, `${stem}_planks`, `${stem}s`].filter(Boolean)
		.flatMap(value => [`${namespace}:${value}`, `minecraft:${value}`])
	const base = bases.find(candidate => entries.get(candidate)?.[2] === 'block')
	if (base) add(id, base, shape)
}
// The legacy rough shapes keep their placed-block IDs but need their own UI type
// now that vanilla has calcite stairs and slabs. This is a grouping key only.
for (const id of ['dorios_atelier:calcite_stairs', 'dorios_atelier:calcite_slab', 'dorios_atelier:calcite_vertical_slab']) {
	if (entries.has(id)) entries.get(id)[1] = 'dorios_atelier:calcite'
}
const familyCounts = new Map()
for (const [family] of entries.values()) familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1)
const catalog = Object.fromEntries([...entries].filter(([, [family]]) => familyCounts.get(family) > 1))
const markerDefinitions = new Map()
const icon = name => `textures/ui/atelier_processor/${name}`
markerDefinitions.set(markerId('batch'), icon('batch'))
markerDefinitions.set(markerId('batch_selector'), icon('batch'))
markerDefinitions.set(markerId('empty'), icon('transparent'))
markerDefinitions.set(markerId('back'), 'textures/ui/arrow_l_default')
markerDefinitions.set(markerId('next'), 'textures/ui/arrow_r_default')
for (const warning of WARNINGS) markerDefinitions.set(markerId(`warning_${warning}`), 'textures/ui/WarningGlyph_small')

const controlsDir = path.join(PROJECT_ROOT, 'BP/items/block_processor_controls')
for (const file of await readdir(controlsDir)) {
	if (/^(type|shape)_[\w-]+\.json$/.test(file)) await unlink(path.join(controlsDir, file))
}
for (const key of Object.keys(itemTextures.texture_data)) {
	if (/^dorios_atelier_processor_control_(type|shape)_/.test(key)) delete itemTextures.texture_data[key]
}
for (const [id, texture] of markerDefinitions) {
	const key = `dorios_atelier_${slug(id)}`
	itemTextures.texture_data[key] = { textures: texture }
	await writeJson(path.join(controlsDir, `${id.slice(CONTROL_PREFIX.length)}.json`), {
		format_version: '1.21.100',
		'minecraft:item': {
			description: { identifier: id },
			components: {
				'minecraft:icon': key, 'minecraft:max_stack_size': id === markerId('batch') ? 1 : 64,
				...(id === markerId('batch') && { 'minecraft:durability': { max_durability: BATCHES[BATCHES.length - 1] + 1 } }),
				...(id.startsWith(markerId('warning_')) && {
					'minecraft:display_name': { value: warningKey(id.slice(markerId('warning_').length)) },
				}),
			},
		},
	})
}
await writeJson(path.join(PROJECT_ROOT, 'RP/textures/item_texture.json'), itemTextures)
await writeFile(path.join(PROJECT_ROOT, 'BP/scripts/blockProcessorCatalog.js'), '// Generated by tools/generate-block-processor.mjs.\n'
	+ 'export const CATALOG = ' + JSON.stringify(catalog, null, 1) + '\n')
await writeJson(path.join(PROJECT_ROOT, 'RP/ui/block_processor.json'), processorUi)
await writeJson(path.join(PROJECT_ROOT, 'RP/ui/data_driven_container_screen.json'), blockContainerPatch)
console.log(`Generated ${Object.keys(catalog).length} block variants, ${markerDefinitions.size} control items and the native processor screen.`)
