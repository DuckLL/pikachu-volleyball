const fs = require('fs');
const path = require('path');
const { CleanWebpackPlugin } = require('clean-webpack-plugin');
const CopyPlugin = require('copy-webpack-plugin');
const HtmlWebpackPlugin = require('html-webpack-plugin');

/** [code, name on the start screen]; the pages are at /<code>/ */
const LANGUAGES = [
  ['zh', 'Chinese(中文)'],
  ['en', 'English'],
  ['ko', 'Korean(한국어)'],
];

const languageLinks = (lang) =>
  LANGUAGES.map(([code, name]) =>
    code === lang
      ? `&check; ${name}`
      : `<a href="../${code}/" target="_self">${name}</a>`
  ).join(' | ');

/**
 * Read a file of src/i18n/, rebuilding the pages when it changes.
 */
const readText = (compilation, name) => {
  const file = path.resolve(__dirname, 'src/i18n', name);
  compilation.fileDependencies.add(file);
  return fs.readFileSync(file, 'utf8');
};

/**
 * The game and the replay viewer are the same pages (src/templates/) in every
 * language, filled in from src/i18n/<lang>.json and about.<lang>.html.
 * @param {string} lang
 */
const pagesFor = (lang) => {
  const page = (options) =>
    new HtmlWebpackPlugin({
      chunksSortMode: 'manual',
      minify: { collapseWhitespace: true, removeComments: true },
      ...options,
    });
  const translation = lang === 'ko' ? ['ko'] : []; // Korean message sprites
  return [
    page({
      template: 'src/templates/game.html',
      filename: `${lang}/index.html`,
      chunks: [
        'runtime',
        ...translation,
        'main',
        'dark_color_scheme',
        'is_embedded_in_other_website',
        'service_worker', // production only
      ],
      templateParameters: (compilation) => ({
        lang,
        languageLinks: languageLinks(lang),
        t: JSON.parse(readText(compilation, `${lang}.json`)).game,
        about: readText(compilation, `about.${lang}.html`),
      }),
    }),
    page({
      template: 'src/templates/replay.html',
      filename: `${lang}/replay/index.html`,
      chunks: [
        'runtime',
        ...translation,
        'replay',
        'dark_color_scheme',
        'service_worker',
      ],
      templateParameters: (compilation) => ({
        lang,
        t: JSON.parse(readText(compilation, `${lang}.json`)).replay,
      }),
    }),
    page({
      template: `src/${lang}/update-history/index.html`,
      filename: `${lang}/update-history/index.html`,
      chunks: ['dark_color_scheme'],
    }),
  ];
};

module.exports = {
  entry: {
    main: './src/resources/js/main.js',
    replay: './src/resources/js/replay/main_replay.js',
    ko: './src/ko/ko.js',
    dark_color_scheme: './src/resources/js/utils/dark_color_scheme.js',
    is_embedded_in_other_website:
      './src/resources/js/utils/is_embedded_in_other_website.js',
  },
  output: {
    filename: '[name].bundle.js',
    path: path.resolve(__dirname, 'dist'),
  },
  optimization: {
    runtimeChunk: { name: 'runtime' }, // this is for code-sharing between "main.js" and "ko.js"
    splitChunks: {
      chunks: 'all',
      cacheGroups: {
        clipMuxer: {
          test: /[\\/]node_modules[\\/]mediabunny[\\/]/,
          name: 'clip-muxer',
          enforce: true,
        },
        clipAudio: {
          test: /[\\/]node_modules[\\/]@mediabunny[\\/]aac-encoder[\\/]/,
          name: 'clip-audio',
          enforce: true,
        },
      },
    },
  },
  plugins: [
    new CleanWebpackPlugin(),
    new CopyPlugin({
      patterns: [
        {
          from: 'node_modules/h264-mp4-encoder/embuild/dist/h264-mp4-encoder.web.js',
          to: 'clip-h264.js',
          info: { minimized: true },
        },
        {
          from: 'node_modules/h264-mp4-encoder/LICENSE.md',
          to: 'clip-h264.js.LICENSE.txt',
        },
        {
          from: 'node_modules/@mediabunny/aac-encoder/licenses/ffmpeg/COPYING.LGPLv2.1',
          to: 'clip-ffmpeg.LICENSE.txt',
        },
        {
          from: 'node_modules/@mediabunny/aac-encoder/README.md',
          to: 'clip-aac-build.LICENSE.txt',
        },
        {
          context: 'src/',
          from: 'resources/assets/**/*.+(json|png|mp3|wav)',
        },
        ...LANGUAGES.map(([lang]) => ({
          from: `src/${lang}/manifest.json`,
          to: `${lang}/manifest.json`,
        })),
        { from: 'src/resources/style.css', to: 'resources/style.css' },
        { from: 'src/resources/replay.css', to: 'resources/replay.css' },
        { from: 'src/index.html', to: 'index.html' },
        { from: 'src/_redirects', to: '_redirects', toType: 'file' }, // Cloudflare Pages
      ],
    }),
    ...LANGUAGES.flatMap(([lang]) => pagesFor(lang)),
  ],
};
