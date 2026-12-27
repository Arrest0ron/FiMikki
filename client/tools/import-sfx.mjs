/**
 * Renames the Japanese-named SFX pack to ASCII English slugs and copies them
 * into the client's public asset folder.
 *
 * Usage: node import-sfx.mjs <sourceDir> <destDir>
 *
 * The mapping is explicit rather than transliterated so every name is reviewed.
 * Collisions are detected before anything is written, because several source
 * names differ only by an FC_ prefix or a suffix number and would otherwise
 * silently overwrite each other.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [sourceDir, destDir] = process.argv.slice(2);
if (!sourceDir || !destDir) {
  console.error('usage: node import-sfx.mjs <sourceDir> <destDir>');
  process.exit(1);
}

/** Explicit Japanese stem (without extension) -> English slug. */
const MAP = {
  'BGM_006+': 'bgm_006_plus',
  'FCくしゃみ': 'fc_sneeze',
  'FCエフェクトOFF': 'fc_effect_off',
  'FCエフェクトON': 'fc_effect_on',
  'FCカーソル１': 'fc_cursor_1',
  'FCカーソル２': 'fc_cursor_2',
  'FCジャンプ': 'fc_jump',
  'FCダメージ音': 'fc_damage',
  'FCメニュOFF': 'fc_menu_off',
  'FCメニュON': 'fc_menu_on',
  'FC発動１': 'fc_activate_1',
  'FC発動２': 'fc_activate_2',
  'FC移動': 'fc_move',
  'FC雷': 'fc_thunder',
  SUZU: 'bell_suzu',
  Sbend: 's_bend',
  'TVつける': 'tv_turn_on',
  'TV消す': 'tv_turn_off',
  voice: 'voice',
  '【G1】GAME OVER': 'g1_game_over',
  '【G1】失敗音': 'g1_failure',
  '【G】なすGET': 'g_get_vegetable',
  '【G】足音': 'g_footstep',
  かえる: 'frog',
  くしゃみ: 'sneeze',
  'たまご産み': 'egg_lay',
  'ちゅっ': 'kiss',
  'ほうき飛行': 'broom_fly',
  ぼよよん: 'baby_boyon',
  'インフォ音': 'info',
  'エコーベル１': 'echo_bell_1',
  'エコーベル２': 'echo_bell_2',
  'エフェクト使用': 'effect_enable',
  'エフェクト解除': 'effect_disable',
  'オルガン_01': 'organ_01',
  'オルガン_02': 'organ_02',
  'オルガン_03': 'organ_03',
  カラリロロ: 'karariroro',
  カーソル音: 'cursor',
  キャンセル音: 'cancel',
  キャー１: 'scream_1',
  キャー２: 'scream_2',
  キュ１: 'pucker_1',
  キュ２: 'pucker_2',
  ゴゴR: 'gogo_r',
  ジュース: 'juice',
  ダメージ音: 'damage',
  チョンッ: 'chon',
  チーン: 'chime',
  'トイレ流す': 'toilet_flush',
  'ドア閉める': 'door_close',
  'ドア開ける': 'door_open',
  ドスン: 'thud',
  'ハエ１': 'fly_1',
  'ハエ２': 'fly_2',
  ピコッ: 'pico',
  'ブザー１': 'buzzer_1',
  'ブザー２': 'buzzer_2',
  'ベッドに入る': 'bed_enter',
  ペロリ: 'perori',
  ポーン: 'pone',
  'モノ飛行': 'item_fly',
  'ロケット着地': 'rocket_land',
  ワープ: 'warp',
  変化: 'transform',
  変化逆: 'transform_reverse',
  幽霊: 'ghost',
  急降下: 'dive_down',
  扉移動: 'door_passage',
  振る音: 'swing',
  '木ドア閉める': 'wooden_door_close',
  '木ドア開ける': 'wooden_door_open',
  歯ぎしり: 'teeth_grinding',
  決定音: 'confirm',
  浅瀬移動: 'wade_shallow',
  浮く: 'float',
  液体: 'liquid',
  猫: 'cat',
  短いノイズ: 'short_noise',
  笑い声: 'laugh',
  笛１: 'flute_1',
  笛２: 'flute_2',
  笛３: 'flute_3',
  笛４: 'flute_4',
  笛５: 'flute_5',
  腹の虫: 'stomach_growl',
  衝突音: 'clash',
  言葉_01: 'word_01',
  赤: 'red',
  足音_001: 'footstep_001',
  足音_002: 'footstep_002',
  足音_003: 'footstep_003',
  足音_004: 'footstep_004',
  足音_005: 'footstep_005',
  足音_006: 'footstep_006',
  足音_007: 'footstep_007',
  足音_008: 'footstep_008',
  足音_009: 'footstep_009',
  足音_010: 'footstep_010',
  足音_011: 'footstep_011',
  足音_012: 'footstep_012',
  足音_013: 'footstep_013',
  足音_014: 'footstep_014',
  足音_015: 'footstep_015',
  足音_016: 'footstep_016',
  足音_017: 'footstep_017',
  足音_018: 'footstep_018',
  足音_019: 'footstep_019',
  足音_020: 'footstep_020',
  足音_021: 'footstep_021',
  足音_022: 'footstep_022',
  雷鳴: 'thunder_rumble',
  青: 'blue',
  頬をつねる: 'cheek_pinch',
  鳴き声: 'meow',
  黒猫: 'black_cat',
  'ＧＥＴ音１': 'get_1',
  'ＧＥＴ音２': 'get_2',
  '￥１００': 'money_100',
};

const entries = fs.readdirSync(sourceDir, { withFileTypes: true }).filter((d) => d.isFile());

// Slug must be safe as a URL path segment as well as on disk.
const SAFE = /^[a-z0-9][a-z0-9_+-]*$/;

const unmapped = [];
const plan = [];
const used = new Map();

for (const entry of entries) {
  const ext = path.extname(entry.name);
  const stem = path.basename(entry.name, ext);
  const slug = MAP[stem];

  if (!slug) {
    unmapped.push(entry.name);
    continue;
  }
  if (!SAFE.test(slug)) {
    console.error(`unsafe slug "${slug}" from ${entry.name}`);
    process.exit(1);
  }

  const target = `${slug}.wav`;
  if (used.has(target)) {
    console.error(`COLLISION: "${entry.name}" and "${used.get(target)}" both -> ${target}`);
    process.exit(1);
  }
  used.set(target, entry.name);
  plan.push({ from: path.join(sourceDir, entry.name), to: target, source: entry.name });
}

const unused = Object.keys(MAP).filter((stem) => !entries.some((e) => path.basename(e.name, path.extname(e.name)) === stem));

if (unmapped.length) {
  console.error(`\n${unmapped.length} file(s) have no mapping:`);
  unmapped.forEach((n) => console.error(`  ${n}`));
  process.exit(1);
}
if (unused.length) {
  console.error(`\n${unused.length} mapping entr(ies) match no file:`);
  unused.forEach((n) => console.error(`  ${n}`));
  process.exit(1);
}

console.log(`${plan.length} files mapped, no collisions`);

if (process.argv.includes('--check')) {
  console.log('dry run, nothing written');
  process.exit(0);
}

fs.mkdirSync(destDir, { recursive: true });

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let bytes = 0;
let mismatched = 0;

for (const item of plan) {
  const dest = path.join(destDir, item.to);
  fs.copyFileSync(item.from, dest);
  bytes += fs.statSync(dest).size;
  if (sha(item.from) !== sha(dest)) {
    console.error(`  HASH MISMATCH: ${item.source}`);
    mismatched++;
  }
}

const written = fs.readdirSync(destDir).filter((f) => f.endsWith('.wav'));
console.log(`copied ${written.length} files (${(bytes / 1048576).toFixed(1)} MB) -> ${destDir}`);
console.log(mismatched === 0 ? 'all copies hash-verified against source' : `${mismatched} FILES FAILED VERIFICATION`);

const nonAscii = written.filter((f) => /[^\x20-\x7e]/.test(f));
console.log(nonAscii.length === 0 ? 'all filenames are pure ASCII' : `non-ascii: ${nonAscii.join(', ')}`);
