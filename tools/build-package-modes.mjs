import fs from 'node:fs/promises';
import path from 'node:path';
import {build} from 'esbuild';
import {zipSync, strToU8, strFromU8} from 'fflate';
import {createCatalogSource, ROOT} from './package-builder/catalog.mjs';
import {recipeItems} from './package-builder/recipe-signature.mjs';
import {CATALOG} from '../BP/scripts/blockProcessorCatalog.js';

const args = process.argv.slice(2);
const mode = args[0];
if (!['stonecutter', 'processor'].includes(mode)) throw new Error('Choose stonecutter or processor.');
const outIndex = args.indexOf('--out');
if (outIndex !== -1 && !args[outIndex + 1]) throw new Error('Missing --out path.');
const destination = path.resolve(outIndex === -1 ? path.join(ROOT, '.cache/packages', `Dorios Atelier - ${mode}.mcaddon`) : args[outIndex + 1]);
const {source} = await createCatalogSource();
const result = {...source};
const json = bytes => JSON.parse(strFromU8(bytes));
const put = (file, value) => { result[file] = strToU8(JSON.stringify(value)); };
const removedIds = new Set();
const processorFile = file => file.includes('block_processor') || /scripts\/blockProcessor/.test(file);
const conversionTools = new Set(['chisel', 'glass_cutter', 'furniture_hammer', 'painting']);
for (const [file, bytes] of Object.entries(source)) {
  if (mode === 'stonecutter' && processorFile(file)) delete result[file];
  if (file.startsWith('BP/items/') && mode === 'processor'
    && (conversionTools.has(file.split('/')[2]) || file === 'BP/items/settings.json')) {
    removedIds.add(json(bytes)['minecraft:item'].description.identifier);
    delete result[file];
  }
  if (file === 'BP/blocks/machines/block_processor.json' && mode === 'stonecutter') removedIds.add('dorios_atelier:block_processor');
  if (file.startsWith('BP/items/block_processor_controls/') && mode === 'stonecutter') {
    removedIds.add(json(bytes)['minecraft:item'].description.identifier);
    delete result[file];
  }
}
const recipes = {kept: 0, removedConversions: 0, removedTools: 0, removedDuplicates: 0, removedVanillaDuplicates: 0};
const seen = new Set();
for (const [file, bytes] of Object.entries(source)) {
  if (!file.startsWith('BP/recipes/') || !file.endsWith('.json')) continue;
  const document = json(bytes);
  const entry = recipeItems(document);
  if (!entry) continue;
  const items = [...entry.inputs, ...entry.outputs].map(([id]) => id);
  const families = new Set(items.map(id => CATALOG[id]?.[0]));
  const conversion = (entry.recipe.tags ?? []).includes('stonecutter')
    || (items.length > 1 && !families.has(undefined) && families.size === 1);
  const vanillaDuplicate = entry.recipe.tags?.includes('stonecutter')
    && JSON.stringify(entry.inputs) === JSON.stringify([['minecraft:polished_blackstone', 1]])
    && JSON.stringify(entry.outputs) === JSON.stringify([['minecraft:polished_blackstone_bricks', 1]]);
  const reason = items.some(id => removedIds.has(id)) ? 'removedTools'
    : mode === 'processor' && conversion ? 'removedConversions'
      : vanillaDuplicate ? 'removedVanillaDuplicates'
      : seen.has(entry.signature) ? 'removedDuplicates' : undefined;
  if (reason) { delete result[file]; recipes[reason]++; }
  else { seen.add(entry.signature); recipes.kept++; }
}
// Remove references to tools and the machine omitted by the chosen mode.
const creativeFile = 'BP/item_catalog/crafting_item_catalog.json';
const creative = json(result[creativeFile]);
for (const category of creative['minecraft:crafting_items_catalog'].categories) {
  category.groups = category.groups.flatMap(group => {
    group.items = group.items.filter(id => !removedIds.has(id));
    if (!group.items.length) return [];
    if (removedIds.has(group.group_identifier?.icon)) group.group_identifier.icon = group.items[0];
    return [group];
  });
}
put(creativeFile, creative);
for (const [file, bytes] of Object.entries(result)) {
  if (file.startsWith('RP/attachables/') && removedIds.has(json(bytes)['minecraft:attachable']?.description?.identifier)) delete result[file];
}
if (mode === 'stonecutter') {
  delete result['RP/ui/data_driven_container_screen.json'];
  const defs = json(result['RP/ui/_ui_defs.json']);
  defs.ui_defs = defs.ui_defs.filter(file => !processorFile(file));
  put('RP/ui/_ui_defs.json', defs);
}
const imports = strFromU8(source['BP/scripts/main.js']).split(/\r?\n/).filter(line => {
  if (mode === 'stonecutter') return !line.includes('./blockProcessor.js');
  return !/import ['"]\.\/(toolMemory|chisel|glassCutter|furnitureHammer|painting|variants)\.js/.test(line);
});
const bundle = await build({stdin: {contents: imports.join('\n'), resolveDir: path.join(ROOT, 'BP/scripts'), sourcefile: 'main.js'},
  bundle: true, minify: true, write: false, format: 'esm', target: 'es2020', legalComments: 'none', external: ['@minecraft/*']});
for (const file of Object.keys(result)) if (file.startsWith('BP/scripts/')) delete result[file];
result['BP/scripts/main.js'] = bundle.outputFiles[0].contents;
for (const pack of ['BP', 'RP']) {
  const manifest = json(result[`${pack}/manifest.json`]);
  manifest.header.name += ` · ${mode === 'processor' ? 'Processor' : 'Stonecutter'}`;
  manifest.header.description += ` | ${mode}`;
  put(`${pack}/manifest.json`, manifest);
}
const summary = {mode, recipes, scriptBytes: result['BP/scripts/main.js'].length, files: Object.keys(result).length};
await fs.mkdir(path.dirname(destination), {recursive: true});
await fs.writeFile(destination, zipSync(result, {level: 6}));
await fs.writeFile(destination + '.json', JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({output: destination, ...summary}, null, 2));
