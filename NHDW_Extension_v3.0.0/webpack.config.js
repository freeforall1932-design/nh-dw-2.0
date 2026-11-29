const path = require('path');

module.exports = {
  mode: 'production',
  module: {
    rules: [
      {
        test: /\.ts$/,
        use: 'ts-loader',
        exclude: /node_modules/,
      }
    ]
  },
  entry: {
    background: './src/background/background.ts',
    content: './src/content/content.ts',
    updateContent: './src/content/updateContent.ts',
    listControls: './src/content/listControls.ts',
    titleBookmark: './src/content/titleBookmark.ts',
    universalChapterProbe: './src/content/universalChapterProbe.ts',
    chapters: './src/chapters/chapters.ts',
    library: './src/library/library.ts',
    preview: './src/preview/preview.ts',
    getGalleries: './src/preview/getGalleries.ts',
    options: './src/options/options.ts',
    offscreen: './src/offscreen/offscreen.ts'
  },
  resolve: {
    extensions: ['.ts', '.js', '.json'],
  },
  // The 244 KiB default targets initial web-page loads; the MV3 service
  // worker ships once per install/update and carries JSZip plus the per-site
  // adapters. Keep hints ON for real growth, raise the bar to 512 KiB.
  performance: {
    hints: 'warning',
    maxAssetSize: 512 * 1024,
    maxEntrypointSize: 512 * 1024,
  },
  output: {
    filename: '[name].js',
    path: path.resolve(__dirname, 'js'),
    clean: true
  },
};