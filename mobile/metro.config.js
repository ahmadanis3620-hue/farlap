const fs = require('node:fs');
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// expo-sqlite runs as WebAssembly in the browser preview.
config.resolver.assetExts.push('wasm');
config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  middleware(req, res, next);
};

// The browser map runs its worker from a separate file, which must match the installed version.
fs.mkdirSync(path.join(__dirname, 'public'), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'), path.join(__dirname, 'public/maplibre-worker.js'));

module.exports = config;
