import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt({
  files: ['scripts/**/*.mjs'],
  rules: { 'no-undef': 'off' }
})
