/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Exactly "true" exposes the street-type QA control in development only. */
  readonly VITE_STREET_TYPES_DEBUG?: string;
  readonly VITE_FOURSQUARE_API_KEY?: string;
  /** Public Cloudflare Worker origin for immutable NYC shadow browser tiles. */
  readonly VITE_SHADOW_API_BASE?: string;
  /** Debug-only v2 NYC tile transport. Exactly "true" enables it. */
  readonly VITE_SHADOW_V2_DEBUG?: string;
  /** Public origin serving every city's published transit dataset (`transit/<city>/`). Absent = off. */
  readonly VITE_TRANSIT_BASE?: string;
  /** Public origin serving the published NYC navigation dataset. Absent = off. */
  readonly VITE_NAVIGATION_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
