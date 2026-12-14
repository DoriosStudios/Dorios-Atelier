import fs from 'node:fs/promises';
import path from 'node:path';
import {parse} from 'jsonc-parser';
import {ROOT, createCatalogSource} from './package-builder/catalog.mjs';
import {buildVariantMatrix, loadVariantPolicy} from './lib/variant-matrix.mjs';
import {recipeItems} from './package-builder/recipe-signature.mjs';

const {source} = await createCatalogSource();
const vanilla = path.resolve(ROOT, '../Vanilla/behavior_pack/recipes');
const groups = new Map();
function add(file, document, pack) {
  const entry = recipeItems(document);
  if (!entry) return;
  const entries = groups.get(entry.signature) ?? [];
  entries.push({pack, file, id: entry.recipe.description?.identifier, inputs: entry.inputs, outputs: entry.outputs});
  groups.set(entry.signature, entries);
}
for (const [file, bytes] of Object.entries(source)) if (file.startsWith('BP/recipes/') && file.endsWith('.json')) add(file, JSON.parse(Buffer.from(bytes).toString()), 'Atelier');
for (const file of await fs.readdir(vanilla, {recursive: true})) {
  if (file.endsWith('.json')) add(file.replaceAll('\\', '/'), parse(await fs.readFile(path.join(vanilla, file), 'utf8')), 'Vanilla');
}
const {rows} = await buildVariantMatrix(await loadVariantPolicy());
const blocks = rows.flatMap(row => Object.entries(row.variants).filter(([, variant]) => variant.current.present && variant.vanilla.length)
  .map(([shape, variant]) => ({source: row.source, shape, atelier: variant.current.identifier, vanilla: variant.vanilla})));
const recipes = [...groups.values()].filter(entries => entries.length > 1 && entries.some(entry => entry.pack === 'Atelier'));
const report = {blocks, recipes};
const output = path.join(ROOT, '.cache/packages/recipe-duplicates.json');
await fs.mkdir(path.dirname(output), {recursive: true});
await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({output, duplicateBlocks: blocks.length, recipeGroups: recipes.length,
  internalGroups: recipes.filter(entries => entries.filter(entry => entry.pack === 'Atelier').length > 1).length,
  vanillaGroups: recipes.filter(entries => entries.some(entry => entry.pack === 'Vanilla')).length}, null, 2));
