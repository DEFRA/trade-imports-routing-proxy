import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const serviceEntry = fileURLToPath(new URL('../src/index.js', import.meta.url))

const findFreePort = async () => {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.close()
  await once(server, 'close')
  return port
}

const waitUntilStarted = (service) =>
  new Promise((resolve, reject) => {
    let output = ''
    const startTimeout = setTimeout(() => service.kill(), 20_000)
    service.stdout.on('data', (chunk) => {
      output += chunk
      if (output.includes('Server started successfully')) {
        clearTimeout(startTimeout)
        resolve()
      }
    })
    service.once('exit', (code, signal) => {
      clearTimeout(startTimeout)
      reject(
        new Error(
          `Service exited (${code ?? signal}) before it started:\n${output}`
        )
      )
    })
  })

/**
 * Starts the service from its entry point in a new Node process on a free
 * local port, with the given environment variables added to this process's.
 *
 * @param {Record<string, string>} env - variables to set when the process starts
 * @returns {Promise<{ service: import('node:child_process').ChildProcess, url: string }>}
 *   the running process and the URL it listens on
 */
export const startServiceProcess = async (env) => {
  const port = await findFreePort()
  const service = spawn(process.execPath, [serviceEntry], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      LOG_ENABLED: 'true',
      ...env
    },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  await waitUntilStarted(service)
  return { service, url: `http://127.0.0.1:${port}` }
}

/**
 * Stops a process started by startServiceProcess and waits for it to exit.
 *
 * @param {import('node:child_process').ChildProcess} service - the running process
 */
export const stopServiceProcess = async (service) => {
  if (service.exitCode !== null) {
    return
  }
  service.kill()
  await once(service, 'exit')
}
