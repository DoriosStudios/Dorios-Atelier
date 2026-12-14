// Compare ingredient quantities independently of recipe identifiers and unlock hints.
export function recipeBody(document) {
  const type = Object.keys(document).find(key => key.startsWith('minecraft:recipe_'));
  return type ? {type, recipe: document[type]} : undefined;
}

export function recipeItems(document) {
  const body = recipeBody(document);
  if (!body) return undefined;
  const {type, recipe} = body;
  const inputs = [];
  const add = (value, count = 1) => {
    if (typeof value === 'string') inputs.push([value, count]);
    else if (value?.item || value?.tag) inputs.push([value.item ?? `#${value.tag}`, count * (value.count ?? 1)]);
  };
  if (recipe.pattern) {
    for (const row of recipe.pattern) for (const key of row) if (key !== ' ') add(recipe.key[key]);
  } else if (recipe.ingredients) recipe.ingredients.forEach(value => add(value));
  else if (recipe.input) add(recipe.input);
  else if (recipe.base && recipe.addition) {
    add(recipe.base);
    add(recipe.addition);
    if (recipe.template) add(recipe.template);
  }
  else return undefined;
  const totals = new Map();
  for (const [id, count] of inputs) totals.set(id, (totals.get(id) ?? 0) + count);
  const results = recipe.result ?? recipe.output;
  const outputs = (Array.isArray(results) ? results : [results]).filter(Boolean)
    .map(value => typeof value === 'string' ? [value, 1] : [value.item, value.count ?? 1]);
  if (outputs.some(([id]) => !id)) return undefined;
  const station = [...(recipe.tags ?? [])].sort().join(',');
  const sortedInputs = [...totals].sort(([a], [b]) => a.localeCompare(b));
  // Keep different crafting arrangements and recipe types distinct.
  const shape = recipe.pattern ? recipe.pattern.map(row => [...row].map(key => key === ' ' ? ' ' : recipe.key[key].item ?? `#${recipe.key[key].tag}`)) : null;
  return {type, recipe, inputs: sortedInputs, outputs,
    signature: JSON.stringify([type, station, sortedInputs, outputs, shape])};
}
