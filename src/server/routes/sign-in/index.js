import {
  rememberReturnPath,
  signInController,
  signInCallbackController,
  signedInController,
  signOutController
} from './controller.js'
import { callbackPath, signedInPath, signInPath, signOutPath } from './paths.js'

export const signIn = {
  plugin: {
    name: 'sign-in',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: signInPath,
          options: {
            auth: 'defra-id',
            ext: { onPreAuth: { method: rememberReturnPath } }
          },
          ...signInController
        },
        {
          method: 'GET',
          path: callbackPath,
          options: { auth: { strategy: 'defra-id', mode: 'try' } },
          ...signInCallbackController
        },
        {
          method: 'GET',
          path: signedInPath,
          ...signedInController
        },
        {
          method: 'GET',
          path: signOutPath,
          ...signOutController
        }
      ])
    }
  }
}
