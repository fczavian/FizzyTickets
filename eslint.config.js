export default [{
  files: ['src/**/*.js','tests/**/*.js'],
  languageOptions: { globals: Object.fromEntries(
    'globalThis structuredClone console process fetch URL AbortSignal Buffer clearTimeout setTimeout setInterval clearInterval crypto'.split(' ').map(k => [k,'readonly'])
  ) },
  rules: {
    'no-undef':'error', 'no-dupe-keys':'error', 'no-unreachable':'error',
    'no-unused-vars':['error',{args:'none',caughtErrors:'none',ignoreRestSiblings:true}]
  }
}];
