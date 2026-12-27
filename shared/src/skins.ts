/** IDs are persisted in SQLite and match folders under public/sprites/skins. */
function skin(name: string, directory: string) {
  const root = `skins/${directory}`;
  return {
    name,
    walk: root + '/walk',
    sit_up: root + '/sit_up',
    sit_right: root + '/sit_right',
    sit_down: root + '/sit_down',
    pinch: root + '/pinch',
    sleep: root + '/sleep',
  };
}

export const SKINS = {
  urotsuki: skin('Urotsuki', 'urotsuki'),
} as const;

export type SkinId = keyof typeof SKINS;
export const DEFAULT_SKIN: SkinId = 'urotsuki';
export const SKIN_IDS = Object.keys(SKINS) as SkinId[];

export function isSkinId(value: unknown): value is SkinId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SKINS, value);
}

/** Older profiles stored "default". Removed skins also use the current default. */
export function resolveSkin(value: unknown): SkinId {
  return isSkinId(value) ? value : DEFAULT_SKIN;
}
