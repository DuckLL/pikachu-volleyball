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
      // A first offline export needs the replay soundtrack and codec chunks
      // even if no clip was downloaded while the browser was online.
      exclude: [
        /\.map$/,
        /\.LICENSE\.txt$/,
        /^manifest.*\.js$/,
        /^_redirects$/,
        /^ai-.*\.bundle\.js$/,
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
      ],
      // Let the first replay tab use the installed codecs without a reload.
      clientsClaim: true,
      skipWaiting: false,
    }),
  ],
});
