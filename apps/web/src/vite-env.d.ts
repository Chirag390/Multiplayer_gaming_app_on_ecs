/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_USE_MOCK_API?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_SOCKET_PATH?: string;
  readonly VITE_PRACTICE_MATCH_SECONDS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
