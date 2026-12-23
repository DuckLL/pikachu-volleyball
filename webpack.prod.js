const WorkboxPlugin = require('workbox-webpack-plugin');
const { merge } = require('webpack-merge');
const common = require('./webpack.common.js');

module.exports = merge(common, {
  mode: 'production',
  devtool: 'source-map',
  plugins: [
    new WorkboxPlugin.GenerateSW({
      swDest: 'sw.js',
      cleanupOutdatedCaches: true,
      exclude: [/\.map$/, /^manifest.*\.js$/, /^_redirects$/],
      skipWaiting: false,
    }),
  ],
});
