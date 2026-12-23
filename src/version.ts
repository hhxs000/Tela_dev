// The one place the version comes from at runtime. esbuild replaces the placeholder while bundling
// (see build.mjs, which also stamps the same number into package.json and the plugin manifest), so
// the server, the panel and the marketplace can never disagree.
declare const __STORYDESK_VERSION__: string;

export const VERSION: string = typeof __STORYDESK_VERSION__ === 'undefined' ? '0.0.0-dev' : __STORYDESK_VERSION__;
