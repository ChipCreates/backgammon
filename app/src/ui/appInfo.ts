/**
 * App metadata for the About page.
 *
 * `__APP_VERSION__` is injected at build time from app/package.json via a Vite
 * `define` (see vite.config.ts). The fallback only exists so the UI still
 * renders if the define is absent; it mirrors package.json's current version
 * and must not be used to invent a different version.
 */
declare const __APP_VERSION__: string | undefined;

export const APP_NAME = 'Tavla 3D';

export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim().length > 0 ? __APP_VERSION__.trim() : '0.1.0';
