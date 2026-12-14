import { BATCHES, BATCH_COUNT_OFFSET, CONTAINER_NAME, SHAPE_GRID, SLOTS, TYPE_GRID, WARNINGS, warningCount } from '../../BP/scripts/blockProcessorCore.js'

const namespace = 'atelier_processor'
const slotSize = [18, 18]
const actionSize = [2 * slotSize[0], slotSize[1]]
const containerCollection = 'container_items'
const asset = name => `textures/ui/atelier_processor/${name}`
const at = (x, y) => ({ anchor_from: 'top_left', anchor_to: 'top_left', offset: [x, y] })
const ui = (name, template, options = {}) => ({ [`${name}@${namespace}.${template}`]: options })
const image = (texture, options = {}) => ({ type: 'image', texture, ...options })
const label = (text, x, y, width) => ({
	type: 'label', text, ...at(x, y), size: [width, 10], localize: true, color: [0.22, 0.22, 0.22], layer: 5,
})
const read = (name, alias = name) => ({
	binding_type: 'collection', binding_collection_name: containerCollection,
	binding_condition: 'always', binding_name: name, binding_name_override: alias,
})
const view = (source_property_name, options = {}) => ({
	binding_type: 'view', binding_condition: 'always', source_property_name, target_property_name: '#visible', ...options,
})
const occupied = [
	read('#item_id_aux'), read('#item_lock_in_slot'),
	view('(not (#item_id_aux = 0) and not #item_lock_in_slot)'),
]
const quantityBindings = [
	read('#item_durability_current_amount', '#atelier_quantity'),
	view("('' + #atelier_quantity)", { target_property_name: '#text' }),
]
const countIs = (binding, count) => `((${binding} = '${count}') or (${binding} = ${count}))`
const selected = [read('#inventory_stack_count', '#atelier_count'), view(countIs('#atelier_count', 2))]
const pressMappings = buttons => buttons.map(from => ({
	from_button_id: from, to_button_id: 'button.drop_one', mapping_type: 'pressed',
}))
const selectButtons = ['button.menu_select', 'button.menu_ok', 'button.menu_secondary_select', 'button.controller_select']
const hoverMapping = { to_button_id: 'button.container_slot_hovered', mapping_type: 'pressed' }
const input = (index, template) => ui(`slot_${index}`, template, { collection_index: index })
const row = (name, x, y, children, options = {}) => ({
	[name]: {
		type: 'stack_panel', orientation: 'horizontal', collection_name: containerCollection,
		...at(x, y), size: [children.length * slotSize[0], slotSize[1]], controls: children, ...options,
	},
})
const rows = (name, cells, x, y, columns, options) =>
	Array.from({ length: Math.ceil(cells.length / columns) }, (_, index) =>
		row(`${name}_${index}`, x, y + index * slotSize[1], cells.slice(index * columns, (index + 1) * columns), options))
const variantGrid = (name, slots, { columns, rows: height }, x, y) => [
	{ [`${name}_well`]: image(asset('grid'), {
		...at(x - 2, y - 2), size: [columns * slotSize[0] + 4, height * slotSize[1] + 4], layer: 2,
	}) },
	...rows(name, Array.from({ length: columns * height }, (_, index) => index < slots.length
		? input(slots[index], 'choice_slot') : ui(`unavailable_${index}`, 'blocked_slot')), x, y, columns, { layer: 3 }),
]
const playerGrid = (name, x, y, height, dimensions, collection, template) => ({
	[name]: {
		type: 'grid', ...at(x, y), size: [162, height], grid_dimensions: dimensions,
		collection_name: collection, grid_item_template: template,
	},
})
const controls = [
	{ 'common_panel@common.common_panel': {} },
	{ title: label('ui.dorios_atelier.block_processor.title', 10, 9, 198) },
	{ type_label: {
		...label('ui.dorios_atelier.block_processor.type', 8, 24, 38), text_alignment: 'right',
	} },
	{ shape_label: label('ui.dorios_atelier.block_processor.shape', 208, 24, 40) },
	...rows('inputs', SLOTS.inputs.map(index => input(index, 'real_slot')), 8, 43, 2),
	...variantGrid('types', SLOTS.types, TYPE_GRID, 51, 26),
	...variantGrid('shapes', SLOTS.shapes, SHAPE_GRID, 150, 26),
	...rows('outputs', SLOTS.outputs.map(index => input(index, 'output_slot')), 212, 43, 2, { layer: 3 }),
	row('batch', 212, 81, [input(SLOTS.batch, 'batch_slot')], { size: actionSize, layer: 3 }),
	row('action', 212, 101, [input(SLOTS.preview, 'produce_slot')], { size: actionSize, layer: 3 }),
	row('preview_amount', 212, 101, [input(SLOTS.previewAmount, 'preview_amount_slot')], { size: actionSize, layer: 17 }),
	row('notice', 212, 101, [input(SLOTS.notice, 'warning_slot')], { size: actionSize, layer: 3 }),
	row('pages', 8, 81, [input(SLOTS.back, 'page_slot'), input(SLOTS.next, 'page_slot')]),
	playerGrid('inventory', 47, 103, 54, [9, 3], 'inventory_items', 'common.grid_item_for_inventory'),
	playerGrid('hotbar', 47, 162, 18, [9, 1], 'hotbar_items', 'common.grid_item_for_hotbar'),
	{ 'inventory_take_progress_icon_button@common.inventory_take_progress_icon_button': {} },
	{ 'flying_item_renderer@common.flying_item_renderer': { layer: 20 } },
]

export const processorUi = {
	namespace,
	processor_panel: {
		type: 'panel',
		controls: [
			{ 'container_gamepad_helpers@common.container_gamepad_helpers': {} },
			{ 'item_lock_notification_factory@common.item_lock_notification_factory': {} },
			{ 'selected_item_details_factory@common.selected_item_details_factory': {
				control_name: '@data_driven_container.selected_item_details',
			} },
			{ 'root_panel@common.root_panel': { size: [256, 186], layer: 1, controls } },
			{ 'inventory_selected_icon_button@common.inventory_selected_icon_button': {} },
			{ 'gamepad_cursor@common.gamepad_cursor_button': {} },
		],
	},
	'real_slot@common.container_item': { '$item_collection_name': containerCollection },
	'command_slot@common.container_item': {
		'$item_collection_name': containerCollection,
		'$button_ref': `${namespace}.command_button`,
		'$stack_count_required': false,
		'$durability_bar_required': false,
		'$storage_bar_required': false,
		'$background_images': `${namespace}.command_background`,
		'$atelier_slot_texture|default': asset('recipe'),
		bindings: occupied,
	},
	choice_slot: {
		type: 'panel', size: slotSize,
		controls: [
			ui('placeholder', 'blocked_slot'),
			ui('slot', 'command_slot'),
			{ checked: image(asset('checkmark'), {
				size: [7, 7], anchor_from: 'top_right', anchor_to: 'top_right', layer: 9, bindings: selected,
			}) },
		],
	},
	blocked_slot: image(asset('recipe'), { size: slotSize, color: [0.48, 0.46, 0.42] }),
	output_slot: {
		type: 'panel', size: slotSize,
		controls: [
			{ empty: image('textures/ui/cell_image', { size: slotSize }) },
			ui('slot', 'command_slot', {
				'$atelier_slot_texture': 'textures/ui/cell_image', '$stack_count_required': true,
				'$button_ref': `${namespace}.output_button`,
			}),
		],
	},
	produce_slot: {
		type: 'panel', size: actionSize,
		controls: [ui('placeholder', 'blocked_slot', { size: actionSize }), ui('slot', 'preview_slot')],
	},
	warning_slot: {
		type: 'input_panel', size: actionSize, layer: 30,
		bindings: [read('#inventory_stack_count', '#atelier_notice_count'),
			view(`(${WARNINGS.map(reason => countIs('#atelier_notice_count', warningCount(reason))).join(' or ')})`),
		],
		controls: [
			ui('background', 'blocked_slot', { size: actionSize }),
			{ warning_icon: image('textures/ui/WarningGlyph_small', { size: [10, 10] }) },
			ui('notice_button', 'warning_button'),
		],
	},
	'preview_slot@atelier_processor.command_slot': {
		size: actionSize, '$cell_image_size': actionSize, '$item_renderer_panel_size': actionSize,
		'$atelier_slot_texture': 'textures/ui/cell_image',
	},
	preview_amount_slot: {
		type: 'panel', size: actionSize,
		controls: [{ amount: {
			type: 'label', text: '#text', size: [17, 9], font_scale_factor: 0.85,
			anchor_from: 'bottom_right', anchor_to: 'bottom_right', offset: [-1, 0],
			text_alignment: 'right', localize: false, shadow: true, color: [1, 1, 1],
			bindings: [...quantityBindings, view('(#atelier_quantity > 1)')],
		} }],
	},
	'page_slot@atelier_processor.command_slot': { '$atelier_slot_texture': asset('batch') },
	batch_slot: {
		type: 'panel', size: actionSize, bindings: occupied,
		controls: [
			{ background: image('textures/ui/button_borderless_light', { size: actionSize }) },
			ui('quantity_button', 'batch_button'),
			...BATCHES.map((quantity, index) => ui(`batch_amount_${quantity}`, 'batch_amount', {
				text: String(quantity),
				bindings: [read('#inventory_stack_count', '#atelier_batch_count'),
					view(countIs('#atelier_batch_count', BATCH_COUNT_OFFSET + index)),
				],
			})),
			{ arrow: image(asset('quantity_arrow'), { ...at(29, 6), size: [3, 5], layer: 30 }) },
		],
	},
	batch_amount: {
		type: 'label', size: [22, 10], anchor_from: 'center', anchor_to: 'center',
		layer: 30, color: [0.22, 0.22, 0.22],
		text_alignment: 'center', localize: false,
	},
	command_background: image('$atelier_slot_texture', { size: '$cell_image_size' }),
	'batch_button@common.container_slot_button_prototype': {
		size: actionSize, layer: 10, '$item_collection_name': containerCollection,
		hover_enabled: true, '$highlight_control': `${namespace}.batch_highlight`,
		pressed_control: 'pressed',
		controls: [
			{ 'hover@atelier_processor.batch_highlight': {} },
			{ 'pressed@atelier_processor.batch_pressed': {} },
		],
		button_mappings: [...pressMappings(selectButtons), hoverMapping],
	},
	batch_highlight: image('textures/ui/button_borderless_lighthover', { size: actionSize, layer: 0 }),
	batch_pressed: image('textures/ui/button_borderless_lightpressed', { size: actionSize, layer: 0 }),
	'command_button@common.container_slot_button_prototype': {
		button_mappings: [...pressMappings(selectButtons), hoverMapping],
	},
	'output_button@common.container_slot_button_prototype': {
		button_mappings: [...pressMappings([...selectButtons, 'button.menu_auto_place', 'button.controller_secondary_select']), hoverMapping],
	},
	'warning_button@common.container_slot_button_prototype': {
		size: actionSize, '$item_collection_name': containerCollection,
		'$highlight_control': `${namespace}.warning_hover`, button_mappings: [],
	},
	warning_hover: {
		type: 'panel', size: actionSize,
		controls: [{ 'tooltip@common.hover_text': {
			layer: 80, bindings: [read('#hover_text')],
		} }],
	},
}

const screen = {
	'$atelier_block_title|default': '$container_title',
	modifications: [{
		array_name: 'variables', operation: 'insert_back',
		value: [{
			requires: `($atelier_block_title = '${CONTAINER_NAME}')`,
			'$screen_content': `${namespace}.processor_panel`,
			'$screen_bg_content': 'common.screen_background',
		}],
	}],
}
export const blockContainerPatch = { namespace: 'data_driven_container', screen }
