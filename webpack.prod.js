const WorkboxPlugin = require('workbox-webpack-plugin');
const { merge } = require('webpack-merge');
const common = require('./webpack.common.js');

module.exports = merge(common, {
  mode: 'production',
  devtool: 'source-map',
  entry: { service_worker: './src/resources/js/service_worker.js' },
  plugins: [
    new WorkboxPlugin.GenerateSW({
      swDest: 'sw.js',
      cleanupOutdatedCaches: true,
      // The first visit downloads what the current game needs. Released AIs
      // and the music are kept once used, so those work offline after that.
      exclude: [
        /\.map$/,
        /\.LICENSE\.txt$/,
        /^manifest.*\.js$/,
        /^_redirects$/,
        /^ai-.*\.bundle\.js$/,
        /bgm\.mp3$/,
        /images\/(screenshot|controls.*)\.png$/,
      ],
      ignoreURLParametersMatching: [/^utm_/, /^(ai|log|touch)$/],
      runtimeCaching: [
        {
          // Their names do not change with their contents: ask the network
          // first, so that they always match the rest of the build.
          urlPattern: /\/ai-[^/]*\.bundle\.js$/,
          handler: 'NetworkFirst',
          options: { cacheName: 'ai-engines' },
        },
        {
          urlPattern: /\/bgm\.mp3$/,
          handler: 'CacheFirst',
          options: { cacheName: 'bgm' },
        },
      ],
      skipWaiting: false,
    }),
  ],
});
