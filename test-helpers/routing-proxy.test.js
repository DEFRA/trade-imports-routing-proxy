import { useRoutedProxy } from './routing-proxy.js'

describe('#useRoutedProxy', () => {
  test('Should refuse routing given as both nginx and files, naming both', () => {
    expect(() => useRoutedProxy({ nginx: {}, files: {} })).toThrow(
      'useRoutedProxy takes nginx or files, not both'
    )
  })
})
