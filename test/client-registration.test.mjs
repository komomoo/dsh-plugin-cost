import assert from 'node:assert/strict'
import test from 'node:test'

test('client module registers the localized dock entry and turn anchor', async () => {
  let loaded
  globalThis.window = { __ModuleLoader__: { load(definition) { loaded = definition } } }
  await import('../client.js')
  assert.equal(loaded.id, 'dsh-plugin-cost')

  const React = {
    createElement() { return null },
    Fragment: Symbol('Fragment'),
    useEffect() {},
    useRef() { return { current: null } },
    useState() { return [null, () => {}] },
  }
  const reactDom = { createPortal() { return null } }
  const plugin = loaded.factory(id => {
    if (id === 'react') return React
    if (id === 'react-dom') return reactDom
    throw new Error(`unexpected import: ${id}`)
  })
  assert.deepEqual(plugin.inject, ['slots', 'locale'])

  const dictionaries = []
  const injections = []
  const registrations = []
  const ctx = {
    effect(callback) { callback() },
    locale: { register(...args) { dictionaries.push(args) } },
    slots: {
      inject(name, callback) {
        injections.push(name)
        callback()
      },
      register(options, component) {
        registrations.push({ options, component })
      },
    },
  }
  plugin.apply(ctx)

  assert.deepEqual(dictionaries.map(([ns, messages]) => [ns, Object.keys(messages).sort()]), [
    ['usagePrice', ['en', 'zh']],
  ])
  assert.ok(dictionaries[0][1].zh.turn && dictionaries[0][1].en.turn)
  assert.deepEqual(injections, ['conversation.composer.dock', 'conversation.chat.turnTail'])
  assert.deepEqual(registrations.map(entry => ({
    name: entry.options.name,
    id: entry.options.id,
    order: entry.options.order,
    locale: entry.options.locale,
  })), [
    { name: 'conversation.composer.dock', id: 'dsh-plugin-cost.session', order: 2, locale: 'usagePrice' },
    { name: 'conversation.chat.turnTail', id: 'dsh-plugin-cost.turn', order: 50, locale: 'usagePrice' },
  ])
  assert.equal(typeof registrations[0].component, 'function')
  assert.equal(typeof registrations[1].component, 'function')
  delete globalThis.window
})
