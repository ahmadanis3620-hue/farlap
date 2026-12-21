const expo = require('eslint-config-expo/flat');

module.exports = [
  ...expo,
  { ignores: ['dist/*', 'dist-*/*', 'android/*', 'ios/*', '.expo/*'] },
  {
    files: ['src/core/**/*.ts', 'src/recording/session.ts'],
    // The core must stay testable without a phone.
    rules: { 'no-restricted-imports': ['error', { patterns: ['react-native', 'react-native-*', 'expo', 'expo-*', '@/db/*', '@/ui/*'] }] },
  },
];
