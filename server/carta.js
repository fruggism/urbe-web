/* Categorie dei blocchi e tavolozze degli stili «carta» e «rilievo»: tutto qui. */

/** nome -> colore sulla carta. */
const PALETTE = {
  acqua: [163, 205, 250], prato: [206, 232, 184], bosco: [168, 212, 162], sabbia: [247, 233, 190],
  neve: [246, 249, 252], ghiaccio: [214, 237, 250], roccia: [218, 216, 209], terra: [232, 221, 200],
  strada: [255, 255, 255], edificio: [229, 210, 193], coltivazioni: [231, 232, 166], lava: [247, 158, 84],
  nether: [222, 178, 170], anime: [201, 184, 166], cremisi: [226, 150, 156], distorto: [151, 208, 196],
  basalto: [181, 174, 180], end: [238, 234, 193], argilla_rossa: [236, 196, 160],
};
const NAMES = Object.keys(PALETTE);
export const CATS = { id: Object.fromEntries(NAMES.map((n, i) => [n, i + 1])), color: [null, ...Object.values(PALETTE)], edge: [172, 146, 124] };

/* La prima regola che combacia vince; null = cosetta appoggiata (vale il terreno sotto). */
const RULES = [
  [/^(lava|magma_block|fire|soul_fire)$/, 'lava'],
  [/ice$/, 'ghiaccio'],
  [/^(snow|snow_block|powder_snow)$/, 'neve'],
  [/^(crimson_nylium|crimson_(stem|hyphae)|nether_wart_block|weeping_vines.*|crimson_(roots|fungus))$/, 'cremisi'],
  [/^(warped_nylium|warped_(stem|hyphae)|warped_wart_block|twisting_vines.*|warped_(roots|fungus)|nether_sprouts)$/, 'distorto'],
  [/^(farmland|wheat|carrots|potatoes|beetroots|(attached_)?(pumpkin|melon)_stem|pumpkin|melon|nether_wart|hay_block|sugar_cane|sweet_berry_bush|torchflower_crop|pitcher_crop)$/, 'coltivazioni'],
  [/torch|lantern|_button$|^lever$|pressure_plate|flower_pot|^potted_|candle|_sign$|_banner$|_skull$|_head$|end_rod|lightning_rod|tripwire|cobweb|redstone_wire|repeater|comparator|chain$|ladder|scaffolding/, null],
  [/(_leaves|mushroom_block|mushroom_stem|shroomlight|azalea|bamboo|chorus_plant|chorus_flower|mangrove_roots|bee_nest)$/, 'bosco'],
  [/^(?!stripped_).*(_log|_wood)$/, 'bosco'],
  [/^(grass_block|grass|short_grass|tall_grass|fern|large_fern|moss_block|moss_carpet|pale_moss.*|mycelium|podzol|dandelion|poppy|.*_tulip|blue_orchid|allium|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|sunflower|lilac|rose_bush|peony|pink_petals|wildflowers|.*_sapling|dead_bush|bush|firefly_bush|.*dry_grass|vine|glow_lichen|lily_pad|leaf_litter|brown_mushroom|red_mushroom|.*dripleaf)$/, 'prato'],
  [/^(dirt|coarse_dirt|rooted_dirt|mud|muddy_mangrove_roots)$/, 'terra'],
  [/^(dirt_path|gravel|(mossy_)?cobblestone(_slab|_stairs|_wall)?|(mossy_)?stone_brick(s|_slab|_stairs|_wall)|smooth_stone(_slab)?|(powered_|detector_|activator_)?rail|(gray|light_gray|black)_concrete|polished_(andesite|diorite|granite|blackstone|deepslate|tuff)(_slab|_stairs)?|cobbled_deepslate.*|deepslate_(bricks|tiles).*)$/, 'strada'],
  [/^(suspicious_)?sand$|^(red_)?sand(stone)?$/, 'sabbia'],
  [/^(netherrack|nether_.*ore|ancient_debris)$/, 'nether'],
  [/^soul_(sand|soil)$/, 'anime'],
  [/^(basalt|smooth_basalt|blackstone)$/, 'basalto'],
  [/^end_stone$/, 'end'],
  [/^(stone|deepslate|andesite|diorite|granite|tuff|calcite|bedrock|obsidian|dripstone_block|pointed_dripstone|clay|sculk.*|amethyst.*|.*_amethyst.*|glowstone)$|_ore$/, 'roccia'],
];
const known = new Map();
/** Numero di categoria di un blocco; 0 per le cosette che non ne hanno una. */
export function category(block, biome) {
  if (!block) return 0;
  const name = block.replace(/^minecraft:/, '');
  if (/terracotta$/.test(name) && !/glazed/.test(name) && /badlands/.test(biome || '')) return CATS.id.argilla_rossa;
  let c = known.get(name);
  if (c === undefined) { const r = RULES.find(([re]) => re.test(name)), k = r ? r[1] : 'edificio'; c = k ? CATS.id[k] : 0; known.set(name, c); }
  return c;
}

/* Tinte altimetriche: [quota, r, g, b]. */
const RAMPS = {
  overworld: [[-64, 92, 112, 100], [40, 132, 168, 122], [63, 168, 205, 143], [80, 196, 219, 150], [100, 231, 226, 160], [128, 230, 199, 135], [160, 201, 156, 110], [200, 172, 138, 120], [240, 214, 205, 200], [320, 255, 255, 255]],
  the_nether: [[0, 74, 36, 40], [32, 128, 60, 54], [60, 176, 100, 80], [85, 212, 150, 110], [110, 238, 204, 162], [128, 250, 232, 204]],
  the_end: [[0, 110, 104, 126], [45, 158, 154, 150], [60, 212, 208, 164], [75, 238, 232, 186], [120, 252, 248, 222]],
};
const mix = (ramp, v) => {
  let i = 1; while (i < ramp.length - 1 && v > ramp[i][0]) i++;
  const a = ramp[i - 1], b = ramp[i], t = Math.max(0, Math.min(1, (v - a[0]) / (b[0] - a[0])));
  return [1, 2, 3].map((j) => a[j] + (b[j] - a[j]) * t);
};
const heightColors = new Map();
export function reliefColor(y, dim) {
  const k = `${dim}${y}`; let c = heightColors.get(k);
  if (!c) { c = mix(RAMPS[dim] || RAMPS.overworld, y); heightColors.set(k, c); }
  return c;
}
const DEPTH = [[1, 170, 211, 247], [6, 124, 176, 235], [16, 86, 140, 214], [40, 52, 98, 172]];
const waters = Array.from({ length: 256 }, (_, d) => mix(DEPTH, d));
export const waterColor = (depth) => waters[depth];
